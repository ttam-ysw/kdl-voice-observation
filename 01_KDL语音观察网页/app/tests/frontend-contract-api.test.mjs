import test from 'node:test';
import assert from 'node:assert/strict';
import {ApiClient} from '../frontend-pilot/src/api.ts';
import {ApiError,materialList,interviews} from '../frontend-pilot/src/contracts.ts';
import {collectionFixture} from './helpers/collection-fixture.mjs';
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}});

for(const [path,field,protocol]of [
  ['/api/online/commands','protocol','kdl.online.v1'],
  ['/api/online/materials/fictional/revisions','protocol','kdl.shared.v1'],
  ['/api/online/materials/fictional/evidence-revisions','protocol','kdl.evidence.v1'],
  ['/api/online/materials/fictional/classification','protocol','kdl.evidence.v1'],
  ['/api/online/classes/fictional/evidence','protocol','kdl.evidence.v1'],
  ['/api/online/interviews?classId=fictional','schema','kdl.interview.v1'],
  ['/api/online/guidance?classId=fictional','schema','kdl.guidance.v1'],
])test('recognizes exact success envelope without ok: '+path,async()=>{
  const response={[field]:protocol,classId:'fictional',memberId:'observer',state:{status:'inactive'}};
  const api=new ApiClient(async()=>json(response));assert.deepEqual(await api.request(path),response);
  const invalid=new ApiClient(async()=>json({[field==='schema'?'protocol':'schema']:protocol}));await assert.rejects(invalid.request(path),e=>e.code==='INVALID_PROTOCOL');
});

test('GET and binary reads never manufacture JSON write headers',async()=>{
  const calls=[],api=new ApiClient(async(path,init)=>{calls.push(init);return path.endsWith('audio')?new Response(new Uint8Array([1,2]),{headers:{'content-type':'audio/webm'}}):json({protocol:'kdl.online.v1'});});api.csrf='fictional-csrf';
  await api.request('/api/online/workspace');assert.deepEqual(calls[0].headers,{'x-kdl-request':'1'});
  assert.deepEqual(new Uint8Array(await api.request('/api/online/materials/a/audio',{binary:true})),new Uint8Array([1,2]));
  await api.request('/api/online/commands',{body:{command:'fixture'}});assert.equal(calls[2].headers['x-csrf-token'],'fictional-csrf');assert.equal(calls[2].headers['content-type'],'application/json');
});
test('empty binary 416 is a known range failure and JSON cannot masquerade as audio',async()=>{
  const range=new ApiClient(async()=>new Response(null,{status:416,headers:{'content-range':'bytes */8'}}));await assert.rejects(range.request('/api/online/materials/a/audio',{binary:true}),e=>e.status===416&&e.code==='RANGE_NOT_SATISFIABLE'&&!e.uncertain);
  const invalid=new ApiClient(async()=>json({ok:false}));await assert.rejects(invalid.request('/api/online/materials/a/audio',{binary:true}),e=>e.code==='INVALID_BINARY');
});
for(const status of [401,403,404])test('non-JSON denial still clears protected state: '+status,async()=>{
  const api=new ApiClient(async()=>new Response('fictional gateway page',{status,headers:{'content-type':'text/html'}}));let notified=0;api.onDenied=actual=>{assert.equal(actual,status);notified++;};
  await assert.rejects(api.request('/api/online/materials/a'),e=>e.status===status&&!e.uncertain);assert.equal(notified,1);
});
test('late denied response does not clear the newly selected scope',async()=>{
  let deliver;const pending=new Promise(r=>deliver=r);let current=true,denied=0;
  const api=new ApiClient(async()=>pending);api.onDenied=()=>denied++;
  const read=api.request('/api/online/classes/old',{isCurrent:()=>current});current=false;deliver(json({error:{code:'ONLINE_NOT_FOUND'}},404));
  await assert.rejects(read,{name:'AbortError'});assert.equal(denied,0);
});
test('old login response cannot erase a replacement session',async()=>{
  let deliver;const api=new ApiClient(()=>new Promise(r=>deliver=r));let denied=0;api.csrf='old';api.onDenied=()=>denied++;
  const read=api.request('/api/online/workspace');api.csrf='new';deliver(json({error:{code:'UNAUTHORIZED'}},401));await assert.rejects(read,{name:'AbortError'});assert.equal(denied,0);
});
test('errors preserve codes and unknown write outcome without a required message',async()=>{
  let calls=0;const api=new ApiClient(async()=>{calls++;return json({ok:false,error:{code:'ONLINE_INTERVIEW_UNKNOWN',outcome:'outcome_unknown',automaticRetry:false}},409);});
  await assert.rejects(api.request('/api/online/interviews',{body:{schema:'kdl.interview.v1'}}),e=>e instanceof ApiError&&e.status===409&&e.code==='ONLINE_INTERVIEW_UNKNOWN'&&e.uncertain&&e.outcome==='outcome_unknown');assert.equal(calls,1);
});
test('local misuse never JSON-encodes Blob audio or submits a GET body',async()=>{
  let calls=0;const api=new ApiClient(async()=>{calls++;return json({});});
  await assert.rejects(api.request('/api/online/materials/a/audio',{method:'PUT',body:new Blob(['original'])}),e=>e.code==='INVALID_JSON_BODY');
  await assert.rejects(api.request('/api/online/workspace',{method:'GET',body:{}}),e=>e.code==='INVALID_REQUEST');assert.equal(calls,0);
});
test('missing completeness remains unknown and nullable member reports are retained',()=>{
  const state={classStatus:'closing',asOf:'2026-10-15T01:00:00Z',incomplete:true,missingAudio:1,missingTranscript:0,unknownMemberIds:['observer'],unfinishedMemberIds:['observer'],members:[{memberId:'observer',observationState:'paused',reportedAt:null,recording:null,pendingUploads:null,pendingProcessing:null}]};
  assert.equal(materialList({protocol:'kdl.shared.v1',classId:'c',materials:[]},'c').state,null);
  assert.deepEqual(materialList({protocol:'kdl.shared.v1',classId:'c',materials:[],state},'c').state,state);
  assert.throws(()=>materialList({protocol:'kdl.shared.v1',classId:'c',materials:[],state:{...state,missingAudio:-1}},'c'));
});
test('interview parsing preserves a completed interview with missing original chunks and rejects nested garbage',()=>{
  const interview={id:'interview',classId:'c',authorId:'observer',createdAt:'2026-10-15T01:00:00Z',state:'completed',completeAudio:false,missingSequenceCount:3,missingSequenceRanges:[{start:2,end:4}],pendingAudioChunkIds:['chunk'],segments:[{studentIds:['student']}],turns:[{id:'turn',version:1,effectiveText:'人工首录',firstFinal:null,manualOriginal:{text:'人工首录'},identity:null,history:[]}]};
  const read=value=>interviews({schema:'kdl.interview.v1',interviews:[value]},'c');assert.deepEqual(read(interview),[interview]);
  for(const invalid of [{...interview,classId:'other'},{...interview,turns:[{id:'turn',effectiveText:{}}]},{...interview,missingSequenceRanges:[{start:5,end:1}]},{...interview,segments:[{studentIds:4}]}])assert.throws(()=>read(invalid));
});

test('actual HTTPS responses keep null reports, immutable sources, revision replay and original bytes',async t=>{
  const fixture=await collectionFixture(t),classroom=await fixture.seed(),api=fixture.clients.get('alice').api;
  const source=await fixture.source(classroom),base='/api/online/materials/'+source.captureId;
  const initial=materialList(await api.request('/api/online/classes/'+classroom.id+'/materials'),classroom.id);
  assert.equal(initial.materials[0].firstTranscript,null);assert.equal(initial.materials[0].audioReady,false);assert.ok(initial.state.incomplete);assert.equal(initial.state.members.find(m=>m.memberId==='bob').pendingUploads,null);
  await fixture.raw('alice',base+'/audio',{method:'PUT',bytes:source.audio,contentType:source.type});
  const first=(await api.request(base+'/transcript',{method:'PUT',body:{text:'首次人工文字',textSource:'manual'}})).material;
  const input={operationId:'fictional-preserved-revision',expectedVersion:first.version,text:'人工修订文字'};
  const one=await api.request(base+'/revisions',{body:input}),two=await api.request(base+'/revisions',{body:input});
  assert.equal(one.material.version,first.version+1);assert.equal(two.material.version,one.material.version);assert.equal(two.material.firstTranscript.text,'首次人工文字');
  assert.deepEqual(Buffer.from(await api.request(base+'/audio',{binary:true})),source.audio);
  const interview=await fixture.interview(classroom);await interview.send('setState',{state:'completed',at:'2026-10-14T01:02:00Z',lastSequence:3});
  const list=interviews(await api.request('/api/online/interviews?classId='+classroom.id),classroom.id);
  assert.equal(list[0].completeAudio,false);assert.equal(list[0].missingSequenceCount,2);assert.equal(list[0].pendingAudioChunkIds.length,1);
});
