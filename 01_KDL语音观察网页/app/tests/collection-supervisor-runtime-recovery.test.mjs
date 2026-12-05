import test from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import https from 'node:https';
import { DatabaseSync } from 'node:sqlite';
import { recoverCollectionSupervisorLease } from '../backend/core/supervisor-lease.mjs';
import { freezeRecoveredCollectionSupervisor, assertCollectionAdmission } from '../backend/core/writer-maintenance.mjs';
import { openWriterInventory } from '../backend/core/writer-inventory.mjs';
import { resumeVerifiedCollectionRuntime } from '../backend/core/runtime-handoff.mjs';
import { denyFictionalExternalRequests } from './fixtures/runtime-handoff.mjs';

async function childFixture(t) {
  const child = fork(resolve('tests/fixtures/supervisor-runtime-child.mjs'), [], { windowsHide: true, stdio: ['ignore','pipe','pipe','ipc'],
    env: Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^KDL_|API_KEY|TOKEN|SECRET|PASSWORD/i.test(name))) });
  t.after(async () => { if (child.exitCode === null && !child.signalCode) { child.kill(); await once(child, 'exit'); } });
  let output = ''; child.stdout.on('data', part => { output += part; }); child.stderr.on('data', part => { output += part; });
  let timer;
  const first = await Promise.race([once(child, 'message').then(([value]) => value),
    new Promise((_, reject) => { timer = setTimeout(() => { child.kill(); reject(Error('FICTIONAL_SUPERVISOR_START_TIMEOUT:' + output)); }, 180000); timer.unref(); })]).finally(() => clearTimeout(timer));
  assert.equal(first.status, 'ACTIVE', JSON.stringify(first) + output); assert.equal(first.providerCalls.total, 0);
  return { child, ...first };
}
async function request(f, path, { method = 'GET', value, csrf } = {}) {
  const ca = await readFile(f.env.KDL_DEPLOYMENT_CA_FILE), data = value ? Buffer.from(JSON.stringify(value)) : undefined;
  return new Promise((resolve, reject) => {
    const url = new URL(f.origin), req = https.request({ hostname: '127.0.0.1', port: Number(url.port), servername: 'localhost', ca, agent: false, path, method,
      headers: { host: url.host, origin: f.origin, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1', cookie: 'kdl_team=' + f.memberToken,
        ...(data ? { 'content-type':'application/json','content-length':data.length,'x-csrf-token':csrf } : {}) } }, res => {
      const parts=[]; res.on('data', part=>parts.push(part));res.on('error',reject);res.on('end',()=>{const text=Buffer.concat(parts).toString();let value;try{value=JSON.parse(text)}catch{}resolve({status:res.statusCode,text,value})});
    });req.on('error',reject);req.setTimeout(10000,()=>req.destroy(Error('FICTIONAL_RUNTIME_REQUEST_TIMEOUT')));req.end(data);
  });
}

test('PID text and copied recovery proof cannot retire any owned runtime rows', async () => {
  for (const supervisorProof of [{ pid: process.pid }, { schema:'kdl.collection.supervisor-proof.v1' }, {}]) {
    await assert.rejects(freezeRecoveredCollectionSupervisor({ supervisorProof, operationId:'explicit-new-round' }), { code:'SUPERVISOR_LEASE_PROOF_INVALID' });
  }
});

test('a killed real owned supervisor resumes its original generation with current data, original unknown budget and zero provider requests', { timeout: 360000 }, async t => {
  let lease, frozen, registry, runtime;
  t.after(async () => { if(runtime)await runtime.stop(); frozen?.maintenance.close(); registry?.close(); lease?.release(); });
  const calls = denyFictionalExternalRequests(t), f = await childFixture(t);
  const recover = () => recoverCollectionSupervisorLease({ directory:f.controlDirectory,operationId:f.operationId,generation:1,pointerSha256:f.selection.pointerSha256 });
  assert.throws(recover, { code:'SUPERVISOR_LEASE_BUSY' });
  const session = await request(f,'/api/online/session'), workspace = await request(f,'/api/online/workspace'); assert.equal(session.status,200); assert.equal(workspace.status,200);
  const saved = await request(f,'/api/online/commands',{method:'POST',csrf:session.value.csrfToken,value:{operationId:'original-new-roster-operation',expectedRevision:workspace.value.revision,command:'saveRoster',payload:{schoolName:'虚构恢复学校',className:'切换后新增班级',students:[{name:'虚构新学生',number:1}]}}}); assert.equal(saved.status,200,saved.text);
  f.child.send({action:'counts'});const [counts] = await once(f.child,'message');assert.equal(counts.providerCalls.total,0);
  f.child.kill();await once(f.child,'exit');
  lease = recover();
  const round = 'maintenance-reconcile-' + randomUUID(); frozen = await freezeRecoveredCollectionSupervisor({supervisorProof:lease.proof,operationId:round,timeoutMs:2000});
  registry = openWriterInventory({directory:join(f.home,'inventory'),stateDirectory:f.stateDirectory,dataNamespace:f.dataNamespace,origin:f.origin});
  const review=registry.beginReview({operationId:round}), stop={review,inventory:frozen.inventory,backendProof:frozen.proof};
  const selection={...f.selectionRequest,operationId:round,expectedGeneration:0};
  runtime=await resumeVerifiedCollectionRuntime({supervisorLease:lease,stop,selection,env:f.env,backupDirectory:join(f.home,'resume-backup'),recoveryDirectory:join(f.home,'resume-recovery')});
  assert.throws(()=>lease.release(),{code:'SUPERVISOR_LEASE_READ_IN_PROGRESS'});
  assert.equal(runtime.selection.generation,1);assert.equal(runtime.deploymentOperationId,f.operationId);assert.equal(runtime.maintenanceOperationId,round);
  const after=await request(f,'/api/online/workspace');assert.equal(after.status,200);assert.match(after.text,/切换后新增班级/);
  const ledger=new DatabaseSync(f.budgetPath,{readOnly:true});try{assert.equal(JSON.stringify(ledger.prepare('SELECT * FROM fusion_live_calls ORDER BY event_id').all()),JSON.stringify(f.ledger))}finally{ledger.close()}
  const pointer=JSON.parse(await readFile(join(f.controlDirectory,'active.json'),'utf8'));assert.equal(pointer.generation,1);assert.equal(pointer.operationId,f.operationId);
  assert.equal(calls.providerSubmit,0);assert.equal(calls.providerQuery,0);assert.throws(()=>assertCollectionAdmission(f.stateDirectory),{code:'COLLECTION_MAINTENANCE_BUSY'});
  await runtime.stop(); assert.equal(calls.total,0);
});

test('an additional unresolved active row is retained after real supervisor death and blocks owned-row retirement', { timeout: 240000 }, async t => {
  const f=await childFixture(t);f.child.kill();await once(f.child,'exit');
  const lease=recoverCollectionSupervisorLease({directory:f.controlDirectory,operationId:f.operationId,generation:1,pointerSha256:f.selection.pointerSha256});t.after(()=>lease.release());
  const path=join(f.stateDirectory,'.collection-write-control.sqlite'),db=new DatabaseSync(path);db.prepare("INSERT INTO participants VALUES('unknown-original-writer','legacy-unproven','active')").run();db.close();
  await assert.rejects(freezeRecoveredCollectionSupervisor({supervisorProof:lease.proof,operationId:'new-round-unknown'}),{code:'SUPERVISOR_RECOVERY_UNKNOWN_WRITER'});
  const check=new DatabaseSync(path,{readOnly:true});try{const rows=check.prepare('SELECT id,status FROM participants').all();assert.equal(rows.find(row=>row.id==='unknown-original-writer').status,'active');assert.equal(rows.filter(row=>row.status==='active').length,3)}finally{check.close()}
});
