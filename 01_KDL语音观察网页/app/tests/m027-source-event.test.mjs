import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { harness } from './m010/scenarios.mjs';
import { sourceEvents, sourceEventHistory, resultMatches } from '../fusion/source-event.mjs';

// Only a test store; not browser persistence evidence.
function memoryStore() {
  const envelopes = new Map(), bytes = new Map();
  return {
    async read(id) { return {envelope:structuredClone(envelopes.get(id) ?? null),blobs:new Map([...bytes].filter(([,v])=>v.sessionId===id).map(([k,v])=>[k,structuredClone(v)]))}; },
    async commit(id, version, next, additions=[]) {
      if((envelopes.get(id)?.version ?? 0)!==version)return false;
      envelopes.set(id,structuredClone(next));for(const row of additions)bytes.set(row.key,structuredClone(row));return true;
    },
  };
}
const sha=s=>createHash('sha256').update(s).digest('hex');
const binding=id=>({enabled:true,classId:'fictional-class',localSessionId:id,contextVersion:'context-1',ruleHash:'a'.repeat(64),dataClass:'fictional'});
async function setup(text='  虚构蓝07⚽😀比赛中按教师要求休息。\n') {
  const h=harness(memoryStore(),'m027-source-test');await h.start();
  const ref=await h.capture();await h.command('asrResult',{...ref,text});
  return {...h,binding:binding(h.sid),events:()=>h.service.read(h.sid).then(s=>sourceEvents(s,binding(h.sid)))};
}

test('only committed transcription becomes an analysis event',async()=>{
  const h=harness(memoryStore(),'m027-pending');await h.start();const ref=await h.capture();
  assert.deepEqual(await sourceEvents(await h.service.read(h.sid),binding(h.sid)),[]);
  await h.command('asrResult',{...ref,text:'虚构蓝07比赛继续参与'});
  assert.equal((await sourceEvents(await h.service.read(h.sid),binding(h.sid))).length,1);
});
test('events preserve exact raw whitespace, Unicode and audio bytes',async()=>{
  const h=await setup(),before=await h.service.read(h.sid),audio=await h.service.readAudio(h.sid,before.records[0].audioId);
  const [event]=await h.events();
  assert.equal(event.effective_text,before.records[0].rawText);
  assert.equal(event.text_sha256,sha(before.records[0].rawText));
  assert.deepEqual(await h.service.read(h.sid),before);
  assert.deepEqual(await h.service.readAudio(h.sid,before.records[0].audioId),audio);
  for(const field of ['audio','audioId','observer','subject_id','direction','api_key'])assert.equal(field in event,false);
});
test('repeated scans are idempotent and another recording does not change first revision',async()=>{
  const h=await setup(),[first]=await h.events();
  assert.deepEqual(await h.events(),[first]);
  const next=await h.capture();await h.command('asrResult',{...next,text:'虚构第二条'});
  assert.deepEqual((await h.events())[0],first);
});
test('edit revoke restore create distinct source versions and keep original hash',async()=>{
  const h=await setup(),[original]=await h.events(),id=original.record_id;
  const versions=[original];
  for(const [i,type]of ['edit','revoke','restore'].entries()){
    await h.command(type,{recordId:id,expectedRevisionCount:i,...(type==='edit'?{text:'虚构修订后原文'}:{})});
    versions.push((await h.events())[0]);
  }
  assert.deepEqual(versions.map(e=>e.source_revision),[1,2,3,4]);
  assert.equal(new Set(versions.map(e=>e.event_id)).size,4);
  assert.equal(new Set(versions.map(e=>e.original_text_sha256)).size,1);
  assert.deepEqual(versions.map(e=>e.revoked),[false,false,true,false]);
  for(const e of versions.slice(1))assert.equal(resultMatches(e,original),false);
  assert.deepEqual(await sourceEventHistory(await h.service.read(h.sid),h.binding),versions);
});
test('a damaged revision chain cannot be replayed as valid source evidence',async()=>{
  const h=await setup(),[original]=await h.events();
  await h.command('edit',{recordId:original.record_id,expectedRevisionCount:0,text:'虚构修订'});
  const snapshot=await h.service.read(h.sid);
  snapshot.records[0].revisionHistory[0].beforeText='伪造的旧正文';
  await assert.rejects(sourceEventHistory(snapshot,h.binding),{code:'INVALID_REVISION_HISTORY'});
});
test('a result must match the complete source identity and be unrevoked',async()=>{
  const [event]=await (await setup()).events();assert.equal(resultMatches(event,event),true);
  for(const field of ['protocol','event_id','class_id','record_id','source_revision','text_sha256','context_version','rule_hash'])
    assert.equal(resultMatches(event,{...event,[field]:'wrong'}),false,field);
  assert.equal(resultMatches({...event,revoked:true},event),false);
});
test('explicit class binding is required and cannot scan another classroom',async()=>{
  const h=await setup(),snapshot=await h.service.read(h.sid);
  await assert.rejects(sourceEvents(snapshot,{...h.binding,enabled:false}),{code:'FUSION_NOT_ENABLED'});
  await assert.rejects(sourceEvents(snapshot,{...h.binding,localSessionId:'other'}),{code:'CLASS_BINDING_MISMATCH'});
  await assert.rejects(sourceEvents(snapshot,{...h.binding,ruleHash:'unversioned'}),{code:'RULE_HASH_REQUIRED'});
});
test('manual source keeps its type and lacks an invented audio reference',async()=>{
  const h=harness(memoryStore(),'m027-manual');await h.start();const ref=await h.begin();
  await h.command('captureUnavailable',{...ref,endReason:'start_failed'});
  await h.command('manualText',{...ref,text:'虚构蓝07经指令休息',confirmed:true});
  const [event]=await sourceEvents(await h.service.read(h.sid),binding(h.sid));
  assert.equal(event.source_kind,'manual');assert.equal('audio_id' in event,false);
});
test('uncommitted data is rejected and context change creates a new event',async()=>{
  const h=await setup(),snapshot=await h.service.read(h.sid),[original]=await h.events();
  const changed=await sourceEvents(snapshot,{...h.binding,contextVersion:'context-2'});
  assert.notEqual(changed[0].event_id,original.event_id);
  snapshot.records[0].recordStorageStatus='saving';
  await assert.rejects(sourceEvents(snapshot,h.binding),{code:'SOURCE_NOT_COMMITTED'});
});
test('the independent Python backend accepts Node-produced versions and Unicode hashes',async()=>{
  const h=await setup(),events=await h.events(),id=events[0].record_id;
  for(const [i,type]of ['edit','revoke','restore'].entries()){
    await h.command(type,{recordId:id,expectedRevisionCount:i,...(type==='edit'?{text:'虚构😀新版本'}:{})});events.push(...await h.events());
  }
  const python=process.env.M027_PYTHON || (process.platform==='win32'
    ? 'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe' : 'python3');
  const analysisRoot=process.env.M027_ANALYSIS_ROOT || (process.platform==='win32'
    ? 'D:/codexproject/KDL_Postclass_Analysis' : '/mnt/d/codexproject/KDL_Postclass_Analysis');
  const result=spawnSync(python,['-m','tools.check_fusion_events'],{
    cwd:analysisRoot,
    env:{...process.env,PYTHONDONTWRITEBYTECODE:'1',PYTHONIOENCODING:'utf-8'},input:JSON.stringify(events),encoding:'utf8'
  });
  assert.equal(result.status,0,result.stderr || result.error?.message);
  const report=JSON.parse(result.stdout);assert.equal(report.passed,true);assert.equal(report.events,4);
  assert.deepEqual(report.event_ids,events.map(e=>e.event_id));
});
