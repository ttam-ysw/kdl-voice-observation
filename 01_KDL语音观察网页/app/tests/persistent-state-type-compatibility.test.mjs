import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import * as members from '../backend/m025-members.mjs';
import { openM014Authorization } from '../backend/m014-authorization.mjs';
import { openM020Authorization } from '../backend/m020-authorization.mjs';
import { openM021UnlimitedAuthorization } from '../backend/m021-unlimited-authorization.mjs';
import { openM024Authorization } from '../backend/m024-authorization.mjs';
import { openM027ServiceAuthorization } from '../backend/m027-service-authorization.mjs';
import * as recovery from '../backend/collection-recovery.mjs';

const directory = process.env.KDL_PERSISTENT_PRE_TYPES_DIRECTORY;
const required = { skip: directory ? false : 'KDL_PERSISTENT_PRE_TYPES_DIRECTORY is required' };
const hashes = {
  'm025-members': 'af962e513c99e952428776002b69455474accdae4b1f16889bae9745241a295a',
  'm014-authorization': '389fbc320025891663f5a27c10233cb066c06839a73936f891c9bf4a473c2ade',
  'm020-authorization': '6997c43c61de381a609edcd873394eb80cac785484a439217ba08e4d2589a7f5',
  'm021-unlimited-authorization': 'e5a16119434988a84c03ba292d240a1e900d5bd6cf1070e71865606c54dc837a',
  'm024-authorization': 'ffd3991f09a7b2c019744c6f8e6c5b0648cc83acec1749c45e854b43d4aee1ab',
  'm027-service-authorization': 'a454b5f4701c2878a4ffb782cb8213798c92888ee8f4bd1da3a9c6afcd0e2814',
  'collection-recovery': '618aa3af87e4902f7ef73ab5ec3b07bdc50ba50102b4b95acbb85cab43620650',
};
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
async function oldModule(name) {
  const bytes = readFileSync(join(directory, hashes[name] + '.bin'));
  assert.equal(digest(bytes), hashes[name]);
  const base = pathToFileURL(resolve('backend/' + name + '.mjs'));
  const source = bytes.toString('utf8').replace(/from '([.][^']+)'/g,
    (_all, ref) => `from '${new URL(ref, base).href}'`).replaceAll('import.meta.url', JSON.stringify(base.href));
  return import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
}
const temp = () => mkdtempSync(join(tmpdir(), 'kdl-state-types-fictional-'));
function fork(source) { const target = temp(); cpSync(source, target, { recursive: true }); return target; }
function journal(path) {
  return readdirSync(path, { withFileTypes: true }).flatMap(e => e.isDirectory()
    ? journal(join(path,e.name)).map(([p,h])=>[e.name+'/'+p,h]) : [[e.name,digest(readFileSync(join(path,e.name)))]]).sort();
}
function outcome(fn) { try { return {value:fn()}; } catch(error) { return {code:error.code??null,message:error.message}; } }
const metadata = n => ({ version:'kdl.asr.v1',instanceId:'fictional',sessionId:'fictional-class',
  draftId:'draft-'+n,sourceAttemptId:'attempt-'+n,asrJobId:'job-'+n,retryNumber:0,expectedAsrGeneration:0,
  sourceSha256: String(n).repeat(64).slice(0,64),mimeType:'audio/webm',durationMs:1200,byteLength:16,captureState:'saved-valid',stopReason:'user-release' });
const ticket = n => '00000000-0000-4000-8000-'+String(n).padStart(12,'0');

test('member store reads pre-types accounts and preserves revocation, authentication, rate limits and original bytes', required, async () => {
  const old=await oldModule('m025-members'), source=temp();
  const alice=old.changeMember(source,'create','fictional-alice'),bob=old.changeMember(source,'create','fictional-bob');
  old.changeMember(source,'revoke','fictional-bob');const original=journal(source),a=fork(source),b=fork(source);
  let clock=0;const left=old.openMembers(a,{now:()=>clock}),right=members.openMembers(b,{now:()=>clock});
  assert.deepEqual(right.list(),left.list());assert.equal(right.check(),left.check());
  for(const token of [alice.token,bob.token,'bad',null]) assert.deepEqual(outcome(()=>right.authenticate(token)),outcome(()=>left.authenticate(token)));
  for(const id of ['fictional-alice','fictional-bob',undefined]) assert.deepEqual(outcome(()=>right.active(id)),outcome(()=>left.active(id)));
  for(let i=0;i<62;i++) assert.deepEqual(outcome(()=>right.rate('fictional-alice')),outcome(()=>left.rate('fictional-alice')));
  clock=1000;assert.deepEqual(outcome(()=>right.rate('fictional-alice')),outcome(()=>left.rate('fictional-alice')));
  old.changeMember(a,'revoke','fictional-alice');members.changeMember(b,'revoke','fictional-alice');
  assert.deepEqual(journal(a),journal(b));assert.deepEqual(journal(source),original);
  const created=members.changeMember(b,'create','fictional-new');assert.equal(members.openMembers(b).authenticate(created.token),'fictional-new');
});

test('M014 existing numbered reservations survive resume, preserve consumed slots and reject old-ticket replay', required, async () => {
  const old=await oldModule('m014-authorization'),source=temp();let clock=Date.parse('2026-10-15T00:00:00Z');
  const spec=join(source,'authorization.json');writeFileSync(spec,JSON.stringify({version:'kdl.m014.authorization.v1',authorized:true,
    scope:'new-fictional-session-only',maxCalls:3,maxDurationMs:25000,maxCostCny:0.1,totalBudgetCny:20,expiresAt:new Date(clock+1800000).toISOString()}));
  old.openM014Authorization(spec,{now:()=>clock}).allow(ticket(1),metadata(1));
  const original=journal(source),a=fork(source),b=fork(source);
  const left=old.openM014Authorization(join(a,'authorization.json'),{now:()=>clock,resumeRemaining:true});
  const right=openM014Authorization(join(b,'authorization.json'),{now:()=>clock,resumeRemaining:true});
  for(const n of [1,2,2,3,4]) assert.deepEqual(outcome(()=>right.allow(ticket(n),metadata(n))),outcome(()=>left.allow(ticket(n),metadata(n))));
  assert.equal(right.remaining(),left.remaining());assert.deepEqual(journal(a),journal(b));assert.deepEqual(journal(source),original);
});

for(const [name,current,setup] of [
  ['m020-authorization',openM020Authorization,()=>{}],
  ['m021-unlimited-authorization',openM021UnlimitedAuthorization,(p)=>writeFileSync(join(p,'authorization.json'),JSON.stringify({version:'m021-unlimited-v1',authorized:true,maxCalls:null,maxCostCny:null,maxDurationMs:25000,scope:'new-fictional-session-only',userAuthorization:'两百条用完了，我直接开启不限量测试。允许授权'}))],
  ['m024-authorization',openM024Authorization,(p,clock)=>writeFileSync(join(p,'authorization.json'),JSON.stringify({version:'kdl.m024.authorization.v1',authorized:true,scope:'kdl-team-classroom-trial',batchId:ticket(99),issuedAt:new Date(clock-1000).toISOString(),expiresAt:new Date(clock+1800000).toISOString(),maxCalls:3,maxDurationMs:25000}))],
]) test(name+' preserves existing audit and deduplication across restart without resetting quota',required,async()=>{
  const old=await oldModule(name),factory=old[Object.keys(old).find(k=>k.startsWith('open'))],source=temp();let clock=Date.parse('2026-10-15T00:00:00Z');setup(source,clock);
  factory(source,{now:()=>clock,allowTeam:true}).allow(ticket(1),metadata(1));const original=journal(source),a=fork(source),b=fork(source);
  const left=factory(a,{now:()=>clock,allowTeam:true}),right=current(b,{now:()=>clock,allowTeam:true});
  for(const n of [1,2,2,3,4]) assert.deepEqual(outcome(()=>right.allow(ticket(n),metadata(n))),outcome(()=>left.allow(ticket(n),metadata(n))));
  assert.equal(right.remaining(),left.remaining());
  assert.deepEqual(outcome(()=>right.allow(ticket(2),metadata(8))),outcome(()=>left.allow(ticket(2),metadata(8))));
  clock+=3600000;assert.equal(right.remaining(),left.remaining());assert.deepEqual(journal(a),journal(b));assert.deepEqual(journal(source),original);
});

test('M027 bounded and unlimited stored authorization keep unknown prior dispatches consumed',required,async()=>{
  const old=await oldModule('m027-service-authorization');
  for(const unlimited of [false,true]) {
    const source=temp();let clock=Date.parse('2026-10-15T00:00:00Z');
    const spec={schema:'kdl.m027.asr-authorization.v1',authorized:true,dataClass:'fictional',unlimited,maxCalls:unlimited?null:3,
      notBefore:new Date(clock-1000).toISOString(),expiresAt:new Date(clock+1800000).toISOString()};
    writeFileSync(join(source,'authorization.json'),JSON.stringify(spec));
    old.openM027ServiceAuthorization(join(source,'authorization.json'),()=>clock).allow(ticket(1),metadata(1));
    const original=journal(source),a=fork(source),b=fork(source);
    const left=old.openM027ServiceAuthorization(join(a,'authorization.json'),()=>clock),right=openM027ServiceAuthorization(join(b,'authorization.json'),()=>clock);
    for(const n of [1,2,2,3,4]) assert.deepEqual(outcome(()=>right.allow(ticket(n),metadata(n))),outcome(()=>left.allow(ticket(n),metadata(n))));
    assert.equal(right.remaining(),left.remaining());clock+=3600000;assert.equal(right.remaining(),left.remaining());
    assert.deepEqual(journal(a),journal(b));assert.deepEqual(journal(source),original);
  }
});

test('offline recovery verifies old manifests, restores only selected files and preserves path refusal outcomes',required,async()=>{
  const old=await oldModule('collection-recovery'),source=temp();members.changeMember(source,'create','fictional-account');
  for(const file of recovery.COLLECTION_RECOVERY_FILES.filter(x=>x.endsWith('.sqlite'))) {
    const db=new DatabaseSync(join(source,file));db.exec('CREATE TABLE fictional_state(id TEXT PRIMARY KEY,data BLOB)');
    db.prepare('INSERT INTO fictional_state VALUES(?,?)').run('fictional',Buffer.from([1,2,3,4]));db.close();
  }
  const original=journal(source),parent=temp(),snapshot=join(parent,'snapshot');
  const saved=old.createCollectionSnapshot({stateDirectory:source,targetDirectory:snapshot,closed:true});
  assert.deepEqual(recovery.verifyCollectionSnapshot(snapshot),saved);
  const a=join(parent,'old-restored'),b=join(parent,'new-restored');
  old.restoreCollectionSnapshot({snapshotDirectory:snapshot,targetDirectory:a});recovery.restoreCollectionSnapshot({snapshotDirectory:snapshot,targetDirectory:b});
  for(const file of recovery.COLLECTION_RECOVERY_FILES) assert.equal(digest(readFileSync(join(a,file))),digest(readFileSync(join(b,file))));
  assert.deepEqual(outcome(()=>recovery.restoreCollectionSnapshot({snapshotDirectory:snapshot,targetDirectory:b})),outcome(()=>old.restoreCollectionSnapshot({snapshotDirectory:snapshot,targetDirectory:b})));
  assert.deepEqual(outcome(()=>recovery.createCollectionSnapshot({stateDirectory:source,targetDirectory:join(parent,'no-confirmation')})),outcome(()=>old.createCollectionSnapshot({stateDirectory:source,targetDirectory:join(parent,'no-confirmation')})));
  assert.deepEqual(journal(source),original);
});
