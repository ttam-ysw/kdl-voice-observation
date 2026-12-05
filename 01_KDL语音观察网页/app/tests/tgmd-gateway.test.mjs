import test,{before} from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { gunzipSync } from 'node:zlib';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createTeamServer } from '../backend/m025-server.mjs';
import { openMembers,changeMember } from '../backend/m025-members.mjs';
import { openOnlineClassroomStore } from '../backend/m028-online-store.mjs';
import { loadClassroomNitro } from '../backend/nitro/load-classroom-nitro.mjs';
import { asrConfiguration } from '../config/asr.mjs';
import { rehearsalCertificate } from '../scripts/m023-certificate.mjs';
import { appRoot } from '../scripts/files.mjs';

let artifact,certificate;
before(async()=>{
  artifact=await loadClassroomNitro();assert.ok(artifact.capabilities.includes('tgmd'));
  if(process.env.KDL_M023_CERT_CONFIG)certificate=await rehearsalCertificate();
  else {
    assert.equal(process.platform,'win32','Use an isolated KDL_M023_CERT_CONFIG outside Windows.');
    const output=execFileSync(process.env.KDL_TEST_POWERSHELL||'pwsh.exe',['-NoProfile','-File',resolve(appRoot,'scripts/prepare-m023-certificate.ps1')],
      {encoding:'utf8',windowsHide:true,timeout:30000});
    certificate=await rehearsalCertificate(JSON.parse(output.trim()).configPath);
  }
});
function request(runtime,target,{method='GET',body,raw,cookie,csrf,headers={},loseResponse=false}={}) {
  const data=raw??(body===undefined?undefined:Buffer.from(JSON.stringify(body)));
  return new Promise((done,reject)=>{
    const call=https.request(runtime.origin+target,{method,ca:certificate.ca,servername:'localhost',agent:false,
      headers:{origin:runtime.origin,'sec-fetch-site':'same-origin','x-kdl-request':'1',...(cookie?{cookie}:{}),...(csrf?{'x-csrf-token':csrf}:{}),
        ...(data?{'content-type':'application/json','content-length':data.length}:{}),...headers}},response=>{
      if(loseResponse){call.destroy(Error('FICTIONAL_TGMD_RESPONSE_LOST'));return;}
      const chunks=[];response.on('data',chunk=>chunks.push(chunk));response.on('error',reject);
      response.on('end',()=>{
        try {
          const bytes=Buffer.concat(chunks),decoded=response.headers['content-encoding']==='gzip'?gunzipSync(bytes):bytes;
          let value;try{value=JSON.parse(decoded.toString('utf8'));}catch{}
          done({status:response.statusCode,headers:response.headers,bytes,decoded,value});
        }catch(error){reject(error);}
      });
    });
    call.on('error',reject);call.setTimeout(7000,()=>call.destroy(Error('FICTIONAL_TGMD_HTTPS_TIMEOUT')));call.end(data);
  });
}
async function fixture(t,{nitro=true,available=true}={}) {
  const directory=await mkdtemp(join(tmpdir(),'kdl-tgmd-gateway-fictional-'));
  const credentials=Object.fromEntries(['admin','alice','bob'].map(actor=>[actor,changeMember(directory,'create',actor)]));
  const members=openMembers(directory),clock={value:Date.parse('2026-10-19T01:00:00Z')};
  let store=openOnlineClassroomStore({directory,members,now:()=>clock.value});store.initializeAdmin('admin');
  const calls=[],stacks=[],feeCalls=[],hooks=[];
  const tgmd={};
  for(const name of ['workspace','execute','reconcile','collaborationWorkspace','executeCollaboration','reconcileCollaboration'])tgmd[name]=(...args)=>{stacks.push({name,stack:new Error().stack});return store.tgmd[name](...args);};
  const online=new Proxy({}, {get(_target,name){if(name==='tgmd')return available?tgmd:undefined;const value=store[name];return typeof value==='function'?value.bind(store):value;}});
  const nitroRuntime=nitro?{...artifact,listener(req,res){calls.push(req.url);return artifact.listener(req,res);}}:undefined;
  const start=port=>createTeamServer({certificate,port,now:()=>clock.value,
    assets:new Map([['/local-transcription.html',{bytes:Buffer.from('fictional TGMD gateway compatibility'),type:'text/html; charset=utf-8'}]]),
    manifest:{sha256:'fictional-tgmd-gateway'},configuration:asrConfiguration({}),
    authorization:{enabled:false,expiresAt:new Date(clock.value-60000).toISOString(),remaining:()=>0,allow(){feeCalls.push('authorize');throw Error('FICTIONAL_FEES_DISABLED');}},
    members,onlineClassrooms:online,...(nitroRuntime?{classroomNitro:nitroRuntime}:{}),
    onlineInterviews:{refreshContext(classId){hooks.push(['interview',classId]);}},
    onlineGuidance:{schedule(actor,classId){hooks.push(['guidance',actor,classId]);}},
    dependencies:{transcribe(){feeCalls.push('transcribe');throw Error('FICTIONAL_FEES_DISABLED');}},
  });
  let runtime=await start(0);
  t.after(async()=>{try{await runtime.stop();}finally{store.close();}assert.deepEqual(feeCalls,[],'TGMD and legacy compatibility never authorize or invoke a supplier.');});
  return {directory,credentials,members,clock,calls,stacks,feeCalls,hooks,get runtime(){return runtime;},get store(){return store;},
    async pair(actor){
      const paired=await request(runtime,'/m025-connect',{method:'POST',body:{token:credentials[actor].token}});assert.equal(paired.status,200);
      const cookie=paired.headers['set-cookie'][0].split(';')[0];
      const session=await request(runtime,'/api/online/session',{cookie});assert.equal(session.status,200);return {cookie,csrf:session.value.csrfToken};
    },
    command(actor,command,payload,extra={}){return {operationId:randomUUID(),expectedRevision:store.tgmd.workspace(actor).revision,command,payload,...extra};},
    roster(actor='alice',size=2){return {id:'tgmd-roster-'+randomUUID(),ownerId:actor,version:0,schoolName:'虚构学校',className:'虚构TGMD班级',archived:false,
      students:Array.from({length:size},(_,index)=>({id:'tgmd-student-'+randomUUID(),name:'虚构学生'+index,number:String(index+1).padStart(3,'0'),sex:'unknown',birthDate:''}))};},
    async submit(auth,body,options={}){return request(runtime,'/api/tgmd/commands',{method:'POST',...auth,body,...options});},
    async reconcile(auth,body){return request(runtime,'/api/tgmd/commands/reconcile',{method:'POST',...auth,body});},
    async restart(){const port=runtime.server.address().port;await runtime.stop();store.close();store=openOnlineClassroomStore({directory,members,now:()=>clock.value});runtime=await start(port);},
  };
}

for(const nitro of [false,true])test(`TGMD real ${nitro?'Nitro':'compatible'} HTTPS authenticates accounts, preserves old classroom state and runs no hooks`,async t=>{
  const f=await fixture(t,{nitro}),auth=await f.pair('alice'),bob=await f.pair('bob');
  const before=await request(f.runtime,'/api/online/workspace',auth),hooks=f.hooks.length;
  const denied=await request(f.runtime,'/api/tgmd/workspace');assert.equal(denied.status,401);assert.equal(denied.value.ok,false);
  const workspace=await request(f.runtime,'/api/tgmd/workspace',auth);assert.equal(workspace.status,200);assert.equal(workspace.value.protocol,'kdl.tgmd.v1');
  const command=f.command('alice','saveRoster',{roster:f.roster()});const accepted=await f.submit(auth,command);
  assert.equal(accepted.status,200);assert.equal(accepted.value.ok,true);assert.equal(accepted.value.operationId,command.operationId);
  assert.equal(accepted.value.workspace.rosters[0].ownerId,'alice');assert.equal(accepted.value.workspace.rosters[0].students[0].number,'001');
  assert.deepEqual((await request(f.runtime,'/api/tgmd/workspace',bob)).value.rosters,[]);
  assert.deepEqual((await request(f.runtime,'/api/online/workspace',auth)).value,before.value);
  assert.equal(f.hooks.length,hooks);assert.deepEqual(f.feeCalls,[]);
  const old=f.calls.filter(path=>path.startsWith('/api/tgmd/'));
  assert.equal(old.length,nitro?3:0);
  if(nitro)assert.ok(f.stacks.some(row=>row.name==='execute'&&/dist-classroom-nitro/.test(row.stack)),'the real built Nitro handler invoked the existing host TGMD port');
});

for(const nitro of [false,true])test(`TGMD collaboration real ${nitro?'Nitro':'compatible'} HTTPS isolates invitations, saves different students and reconciles lost replies across restart`,async t=>{
  const f=await fixture(t,{nitro}),alice=await f.pair('alice'),bob=await f.pair('bob');
  const command=(name,payload)=>({operationId:randomUUID(),command:name,payload});
  const submit=(auth,body,options={})=>request(f.runtime,'/api/tgmd/collaboration/commands',{method:'POST',...auth,body,...options});
  const workspace=auth=>request(f.runtime,'/api/tgmd/collaboration',auth);
  const reconcile=(auth,body)=>request(f.runtime,'/api/tgmd/collaboration/commands/reconcile',{method:'POST',...auth,body});
  const raw=f.roster(),saved=await f.submit(alice,f.command('alice','saveRoster',{roster:raw}));assert.equal(saved.status,200);
  const personalBefore=saved.value.workspace,onlineBefore=(await request(f.runtime,'/api/online/workspace',alice)).value;
  const create=command('createAssessment',{assessmentId:'tgmd-assessment-'+randomUUID(),rosterId:raw.id,studentIds:raw.students.map(student=>student.id),name:'虚构HTTPS多人测评',date:'2026-10-19'});
  for(const options of [{csrf:undefined},{headers:{origin:'https://example.invalid'}},{headers:{'sec-fetch-site':'cross-site'}}]) {
    const denied=await submit(alice,create,options);assert.equal(denied.status,403);assert.equal(denied.value.ok,false);
  }
  const unauthenticated=await workspace();assert.equal(unauthenticated.status,401);
  const created=await submit(alice,create);assert.equal(created.status,200);assert.equal(created.value.workspace.memberId,'alice');
  const assessment=created.value.workspace.assessments[0],[one,two]=assessment.students.map(student=>student.id);
  assert.equal(assessment.ownerId,'alice');assert.ok(assessment.students.every(student=>student.scores.length===100&&student.scores.every(score=>score===null)));
  const invited=await submit(alice,command('invite',{assessmentId:assessment.id,toMemberId:'bob'}));assert.equal(invited.status,200);
  const pending=(await workspace(bob)).value;assert.equal(pending.memberId,'bob');assert.deepEqual(pending.assessments,[]);assert.equal(pending.invitations.length,1);
  assert.doesNotMatch(JSON.stringify(pending),/虚构学生/,'an unaccepted invitation exposes no student identities or scores');
  const forgedSave=command('saveStudent',{assessmentId:assessment.id,studentId:one,expectedVersion:0,assignmentEpoch:0,student:{scores:Array(100).fill(1),attendance:'present',note:'越权评分',cursor:{skill:0,trial:0}}});
  const forbidden=await submit(bob,forgedSave);assert.equal(forbidden.status,403);assert.equal(forbidden.value.code,'TGMD_FORBIDDEN');
  const accepted=await submit(bob,command('respondInvitation',{invitationId:pending.invitations[0].id,action:'accept'}));assert.equal(accepted.status,200);
  assert.ok(accepted.value.workspace.assessments.every(item=>item.members.some(member=>member.id==='bob')));
  assert.equal((await submit(alice,command('claimStudent',{assessmentId:assessment.id,studentId:one,expectedAssignmentEpoch:0}))).status,200);
  const claimed=await submit(bob,command('claimStudent',{assessmentId:assessment.id,studentId:two,expectedAssignmentEpoch:0}));assert.equal(claimed.status,200);
  const base=claimed.value.workspace.assessments[0];
  const score=(studentId,value)=>command('saveStudent',{assessmentId:assessment.id,studentId,expectedVersion:base.studentVersions[studentId],assignmentEpoch:base.assignments[studentId].epoch,
    student:{scores:base.students.find(student=>student.id===studentId).scores.map((score,index)=>index===0?value:score),attendance:'present',note:'虚构人工评分',cursor:{skill:0,trial:0}}});
  const aliceSave=score(one,1),bobSave=score(two,0);
  await assert.rejects(submit(alice,aliceSave,{loseResponse:true}),/FICTIONAL_TGMD_RESPONSE_LOST/);
  const bobSaved=await submit(bob,bobSave);assert.equal(bobSaved.status,200);
  const both=bobSaved.value.workspace.assessments[0];assert.equal(both.students.find(student=>student.id===one).scores[0],1);assert.equal(both.students.find(student=>student.id===two).scores[0],0);
  assert.equal(both.studentVersions[one],1);assert.equal(both.studentVersions[two],1);
  assert.deepEqual(both.studentAuthors[one],['alice']);assert.deepEqual(both.studentAuthors[two],['bob']);
  const persistence=()=>{const db=new DatabaseSync(f.store.path,{readOnly:true});try{return {history:db.prepare('SELECT count(*) AS n FROM tgmd_collab_history WHERE assessment_id=?').get(assessment.id).n,
    receipts:db.prepare('SELECT count(*) AS n FROM tgmd_collab_receipts WHERE assessment_id=?').get(assessment.id).n};}finally{db.close();}};
  const persisted=persistence(),revision=bobSaved.value.workspace.revision;
  const confirmed=await reconcile(alice,aliceSave);assert.equal(confirmed.status,200);assert.equal(confirmed.value.status,'confirmed');
  assert.equal(confirmed.value.workspace.revision,revision);assert.equal(confirmed.value.workspace.assessments[0].students.find(student=>student.id===two).scores[0],0,'reconciliation returns the current merged state');
  const replay=await submit(alice,aliceSave);assert.equal(replay.status,200);assert.equal(replay.value.workspace.assessments[0].studentVersions[one],1);
  assert.deepEqual(persistence(),persisted,'original operation replay and reconciliation do not create extra student versions, history or receipts');
  const changed=structuredClone(aliceSave);changed.payload.student.scores[0]=0;
  const conflict=await reconcile(alice,changed);assert.equal(conflict.status,409);assert.equal(conflict.value.code,'TGMD_CONFLICT');
  await f.restart();const restored=await f.pair('alice');
  const afterRestart=await reconcile(restored,aliceSave);assert.equal(afterRestart.status,200);assert.equal(afterRestart.value.status,'confirmed');
  const restoredAssessment=afterRestart.value.workspace.assessments[0];assert.equal(restoredAssessment.studentVersions[one],1);assert.equal(restoredAssessment.studentVersions[two],1);
  assert.equal(restoredAssessment.students.find(student=>student.id===one).scores[0],1);assert.equal(restoredAssessment.students.find(student=>student.id===two).scores[0],0);
  assert.deepEqual(persistence(),persisted);assert.deepEqual((await request(f.runtime,'/api/tgmd/workspace',restored)).value,personalBefore);
  assert.deepEqual((await request(f.runtime,'/api/online/workspace',restored)).value,onlineBefore);assert.deepEqual(f.hooks,[]);assert.deepEqual(f.feeCalls,[]);
  const paths=f.calls.filter(path=>path.startsWith('/api/tgmd/collaboration'));
  assert.equal(paths.length>0,nitro);
  if(nitro)for(const name of ['collaborationWorkspace','executeCollaboration','reconcileCollaboration'])assert.ok(f.stacks.some(row=>row.name===name&&/dist-classroom-nitro/.test(row.stack)),`the real built Nitro handler called the bound host ${name} port`);
});

test('TGMD HTTPS rejects missing CSRF, cross origin, actor forgery and malformed JSON before committing',async t=>{
  const f=await fixture(t),auth=await f.pair('alice'),command=f.command('alice','saveRoster',{roster:f.roster()});
  for(const options of [{csrf:undefined},{csrf:'fictional-wrong-csrf'},{headers:{origin:'https://example.invalid'}},{headers:{'sec-fetch-site':'cross-site'}},
    {headers:{'content-type':'text/plain'}}]) {
    const denied=await f.submit(auth,command,options);assert.equal(denied.status,403);assert.equal(denied.value.ok,false);
  }
  const forgedHeader=await f.submit(auth,command,{headers:{'x-kdl-member':'admin'}});assert.equal(forgedHeader.status,400);
  for(const raw of ['{"operationId":"a","operationId":"b"}','{"payload":{"__proto__":{}}}','{"unfinished":']) {
    const response=await f.submit(auth,undefined,{raw:Buffer.from(raw)});assert.equal(response.status,400);assert.equal(response.value.code,'TGMD_INVALID');assert.equal(typeof response.value.error,'string');
  }
  const injected=await f.submit(auth,{...command,actor:'admin'});assert.equal(injected.status,400);assert.equal(injected.value.code,'TGMD_INVALID');
  const ownership=await f.submit(auth,{...command,payload:{roster:{...command.payload.roster,ownerId:'admin'}}});assert.equal(ownership.status,400);assert.equal(ownership.value.code,'TGMD_INVALID');
  assert.equal(f.store.tgmd.workspace('alice').revision,0);assert.deepEqual(f.feeCalls,[]);
});

test('TGMD route, body size and response error bounds preserve the existing gateway rejection contract',async t=>{
  const f=await fixture(t),auth=await f.pair('alice');
  for(const [path,options] of [['/api/tgmd/workspace/',{}],['/api/tgmd/workspace',{method:'HEAD'}],['/api/tgmd/commands',{}],['/api/tgmd/commands/reconcile',{}]]) {
    const response=await request(f.runtime,path,{...auth,...options});assert.equal(response.status,404,path);assert.notEqual(response.headers.location,'/');
  }
  const query=await request(f.runtime,'/api/tgmd/workspace?actor=admin',auth);assert.equal(query.status,400);
  const large=await f.submit(auth,undefined,{headers:{'content-type':'application/json','content-length':String(2*1024*1024+1)}});
  assert.equal(large.status,413);assert.equal(large.value.ok,false);
  const invalid=await f.submit(auth,{operationId:'fictional-invalid',expectedRevision:0,command:'dropTable',payload:{}});
  assert.equal(invalid.status,400);assert.equal(invalid.value.code,'TGMD_INVALID');assert.equal(typeof invalid.value.error,'string');
  assert.doesNotMatch(invalid.decoded.toString(),/stack|online-classrooms|sqlite|node:/i);
  assert.equal(invalid.headers['cache-control'],'no-store');assert.equal(invalid.headers['x-content-type-options'],'nosniff');
});

test('complete original request reconciliation recovers a lost HTTPS response across restart and detects changed payload',async t=>{
  const f=await fixture(t),auth=await f.pair('alice'),raw=f.roster(),command=f.command('alice','saveRoster',{roster:raw});
  await assert.rejects(f.submit(auth,command,{loseResponse:true}),/FICTIONAL_TGMD_RESPONSE_LOST/);
  const committed=f.store.tgmd.workspace('alice');assert.equal(committed.revision,1);
  const confirmed=await f.reconcile(auth,command);assert.equal(confirmed.status,200);assert.equal(confirmed.value.status,'confirmed');assert.deepEqual(confirmed.value.workspace,committed);
  const changed=await f.reconcile(auth,{...command,payload:{roster:{...raw,className:'异载荷班级'}}});assert.equal(changed.status,409);assert.equal(changed.value.code,'TGMD_CONFLICT');
  const incomplete=await f.reconcile(auth,{operationId:command.operationId});assert.equal(incomplete.status,400);
  const unknown=f.command('alice','saveRoster',{roster:{...raw,id:'tgmd-roster-'+randomUUID(),className:'待核对班级'}});
  const unresolved=await f.reconcile(auth,unknown);assert.equal(unresolved.value.status,'unknown');assert.equal(f.store.tgmd.workspace('alice').revision,1);
  const edited={...committed.rosters[0],className:'更正班级'};await f.submit(auth,f.command('alice','saveRoster',{roster:edited}));
  await f.restart();const restoredAuth=await f.pair('alice');
  const replay=await f.reconcile(restoredAuth,command);assert.deepEqual(replay.value.workspace,committed,'confirmed response is the immutable original snapshot');
  assert.equal(f.store.tgmd.workspace('alice').revision,2);assert.deepEqual(f.feeCalls,[]);
});

test('TGMD gzip negotiates a real compressed JSON response while plain clients receive unchanged JSON',async t=>{
  const f=await fixture(t),auth=await f.pair('alice'),command=f.command('alice','saveRoster',{roster:f.roster('alice',40)});
  const accepted=await f.submit(auth,command,{headers:{'accept-encoding':'br, gzip, deflate'}});
  assert.equal(accepted.status,200);assert.equal(accepted.headers['content-encoding'],'gzip');assert.equal(accepted.headers.vary,'Accept-Encoding');
  assert.equal(accepted.bytes.readUInt16BE(0),0x1f8b);assert.ok(accepted.bytes.length<accepted.decoded.length/2);
  assert.equal(accepted.value.workspace.rosters[0].students.length,40);
  const plain=await request(f.runtime,'/api/tgmd/workspace',auth);assert.equal(plain.headers['content-encoding'],undefined);assert.deepEqual(plain.value,accepted.value.workspace);
  const compressed=await request(f.runtime,'/api/tgmd/workspace',{...auth,headers:{'accept-encoding':'gzip'}});
  assert.equal(compressed.headers['content-encoding'],'gzip');assert.deepEqual(compressed.value,plain.value);assert.equal(compressed.bytes.length,Number(compressed.headers['content-length']));
  const identity=await request(f.runtime,'/api/tgmd/workspace',{...auth,headers:{'accept-encoding':'identity'}});assert.equal(identity.headers['content-encoding'],undefined);assert.deepEqual(identity.value,plain.value);
  const excluded=await request(f.runtime,'/api/tgmd/workspace',{...auth,headers:{'accept-encoding':'gzip;q=0'}});assert.equal(excluded.headers['content-encoding'],undefined);
});

test('revoked HTTPS session cannot read or reconcile its TGMD data and missing TGMD port stays unavailable',async t=>{
  const f=await fixture(t),auth=await f.pair('alice'),command=f.command('alice','saveRoster',{roster:f.roster()});await f.submit(auth,command);
  changeMember(f.directory,'revoke','alice');
  for(const [path,options] of [['/api/tgmd/workspace',{}],['/api/tgmd/commands/reconcile',{method:'POST',body:command}],['/api/tgmd/commands',{method:'POST',body:command}]]) {
    const denied=await request(f.runtime,path,{...auth,...options});assert.equal(denied.status,401);assert.equal(denied.value.ok,false);assert.doesNotMatch(denied.decoded.toString(),/虚构学生/);
  }
  const missing=await fixture(t,{available:false});const unavailable=await request(missing.runtime,'/api/tgmd/workspace');assert.equal(unavailable.status,503);assert.equal(unavailable.value.code,'TGMD_UNAVAILABLE');
});

test('direct real Nitro TGMD listener rejects invented identity headers without a bound host capability',async t=>{
  const server=https.createServer({key:certificate.key,cert:certificate.cert},(req,res)=>artifact.listener(req,res));
  await new Promise((done,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',done);});
  t.after(()=>new Promise(done=>{server.close(done);server.closeAllConnections();}));
  const runtime={origin:'https://127.0.0.1:'+server.address().port};
  for(const [path,options] of [['/api/tgmd/workspace',{}],['/api/tgmd/commands',{method:'POST',body:{actor:'admin',operationId:'fictional-fake',expectedRevision:0,command:'saveRoster',payload:{}}}]]) {
    const denied=await request(runtime,path,{...options,headers:{'x-kdl-member':'admin','x-kdl-bridge':'fictional','x-kdl-tgmd-context':'fictional'}});
    assert.equal(denied.status,500);assert.equal(denied.value.error.code,'INTERNAL_ERROR');assert.equal(denied.headers.location,undefined);
    assert.doesNotMatch(denied.decoded.toString(),/stack|SQLite|fictional/);
  }
});
