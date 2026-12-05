import test from 'node:test';
import assert from 'node:assert/strict';
import { createFusionApi } from '../frontend-pilot/src/services/fusion-client.ts';
import { createFusionApi as original } from '../fusion/api-client.mjs';
import { FUSION_PROTOCOL, FUSION_EVENT_KEYS } from '../fusion/source-event.mjs';
const hash='a'.repeat(64),classId='class-fictional',localSessionId='local-fictional',memberId='observer-fictional';
const source={recordId:'record-fictional',eventId:'event-fictional',localSessionId,sourceRevision:1,historyComplete:true};
const event=Object.fromEntries(FUSION_EVENT_KEYS.map(key=>[key,({protocol:FUSION_PROTOCOL,class_id:classId,local_session_id:localSessionId,record_id:source.recordId,event_id:source.eventId,source_revision:1,revision_ids:[],capture_order:1,effective_text:'  =1+1 中文😀\n',text_sha256:hash,original_text_sha256:hash,revoked:false,rule_hash:hash,data_class:'fictional'})[key]??'fictional-value']));
const payload={protocol:FUSION_PROTOCOL,ruleHash:hash,dataClass:'fictional',supportedIndicators:['U001'],csrfToken:hash,memberId,enabled:true,localSessionId,classId,contextVersion:'context-fictional',role:'observer',closed:true,observerCount:1,sources:[source],changes:[],next_cursor:1,has_more:false,class_id:classId,record_id:source.recordId,judgments:[],event_id:source.eventId,source_revision:1,history_complete:true,analysis_state:'awaiting_model_route',judgment_id:'judgment-fictional',review:{source_event_id:source.eventId},review_version:1,recordCount:1,analysisPending:0};
function fixture(factory){const calls=[];const api=factory({csrfToken:()=>hash,fetcher:async(path,init)=>{const{signal,...request}=init;calls.push({path,request});return new Response(JSON.stringify(payload));}});return{api,calls};}
async function all(api){return Promise.all([
 api.config(),api.session(),api.createClass({localSessionId,context:{subject_ids:['student-fictional'],boundary_status:'clear'},ruleHash:hash}),
 api.postRecordEvents({classId,events:[event],preparations:[{id:'preparation-fictional'}]}),api.grantObserver({classId,memberId}),
 api.joinClass({classId,localSessionId,subjectId:'student-fictional'}),api.classDetails({classId}),api.currentSources({classId}),api.changes({classId,after:1,limit:3}),
 api.record({classId,recordId:source.recordId}),api.split({classId,recordId:source.recordId,expectedEventId:source.eventId,kind:'parallel_subjects',subjectIds:['student-fictional']}),
 api.review({classId,judgmentId:'judgment-fictional',expectedEventId:source.eventId,expectedReviewVersion:0,decision:'accept',teacherDirection:'support',teacherSubjectId:'student-fictional'}),
 api.close({classId,expectedSources:[source]})]);}

test('TS fusion preserves all thirteen original public requests, exact JSON bodies and validated results',async()=>{
 const previous=fixture(original),next=fixture(createFusionApi);assert.deepEqual(await all(next.api),await all(previous.api));const sorted=calls=>[...calls].sort((a,b)=>a.path.localeCompare(b.path));assert.deepEqual(sorted(next.calls),sorted(previous.calls));assert.equal(next.calls.length,13);
 assert.equal(JSON.parse(next.calls.find(call=>call.path.endsWith('/record-events')).request.body).events[0].effective_text,'  =1+1 中文😀\n');
});

test('TS fusion retains input guards before HTTP and has no fallback or implicit real-data mode',async()=>{
 const f=fixture(createFusionApi);
 for(const run of [()=>f.api.changes({classId,after:-1}),()=>f.api.createClass({localSessionId,context:{subject_ids:[],boundary_status:'clear'},ruleHash:hash}),()=>f.api.postRecordEvents({classId,events:[{...event,data_class:'real'}]}),()=>f.api.review({classId,judgmentId:'judgment',expectedEventId:'event',expectedReviewVersion:-1,decision:'accept',teacherDirection:'support'}),()=>f.api.close({classId,expectedSources:[{...source,sourceRevision:0}]})])await assert.rejects(run());assert.equal(f.calls.length,0);
});

test('TS fusion retains authorization/conflict/expiry status and uncertain network outcome without retries',async()=>{
 for(const [status,code]of [[401,'FUSION_AUTH_REQUIRED'],[403,'FUSION_AUTH_REQUIRED'],[409,'FUSION_CONFLICT'],[410,'FUSION_EXPIRED'],[503,'FUSION_SERVER_UNAVAILABLE']]){
  let calls=0;const api=createFusionApi({csrfToken:()=>hash,fetcher:async()=>{calls++;return new Response(JSON.stringify({error:{code:'SERVER_CODE'}}),{status});}});
  await assert.rejects(api.close({classId,expectedSources:[source]}),e=>e.code===code&&e.status===status&&e.uncertain===(status>=500));assert.equal(calls,1);
 }
 let calls=0;const api=createFusionApi({csrfToken:()=>hash,fetcher:async()=>{calls++;throw new DOMException('fictional network abort','AbortError');}});
 await assert.rejects(api.close({classId,expectedSources:[source]}),e=>e.code==='FUSION_NETWORK_UNAVAILABLE'&&e.uncertain&&e.dispatched);assert.equal(calls,1);
});

test('TS fusion checks delayed scopes and prevents missing CSRF before dispatch',async()=>{
 let calls=0;const noAuth=createFusionApi({csrfToken:()=>'',fetcher:async()=>{calls++;return new Response('{}');}});await assert.rejects(noAuth.close({classId,expectedSources:[source]}),{code:'FUSION_API_AUTH_REQUIRED'});assert.equal(calls,0);
 let current=true,deliver;const api=createFusionApi({csrfToken:()=>hash,isCurrent:()=>current,fetcher:()=>new Promise(resolve=>{deliver=resolve;})});
 const work=api.config();current=false;deliver(new Response(JSON.stringify(payload)));await assert.rejects(work,{name:'AbortError'});
});

test('TS fusion validates every field consumed by the current controller and keeps nested extensions',async()=>{
 const create=value=>createFusionApi({csrfToken:()=>hash,fetcher:async()=>new Response(JSON.stringify(value))});
 for(const value of [{...payload,supportedIndicators:[{}]},{...payload,features:{recordSplit:'yes'}}])await assert.rejects(create(value).config(),{code:'FUSION_RESPONSE_INVALID'});
 await assert.rejects(create({...payload,role:{}}).classDetails({classId}),{code:'FUSION_RESPONSE_INVALID'});
 for(const value of [{...payload,next_cursor:-1},{...payload,changes:[{record_id:3}]}])await assert.rejects(create(value).changes({classId}),{code:'FUSION_RESPONSE_INVALID'});
 for(const value of [{...payload,judgments:[{}]},{...payload,history_complete:'yes'},{...payload,source:{effective_text:'incomplete source'}},{...payload,children:[{}]},{...payload,derived_from:{parent_id:'parent',ordinal:0,subject_id:null}}])await assert.rejects(create(value).record({classId,recordId:source.recordId}),{code:'FUSION_RESPONSE_INVALID'});
 const packet={...payload,source:event,judgments:[{judgment_id:'judgment',indicator_id:'U001',review_version:0,custom:'preserved',review:{decision:'defer',customReview:'retained'}}],custom:'extension'};
 const saved=await create(packet).record({classId,recordId:source.recordId});assert.equal(saved.judgments[0].subject_id,null);assert.equal(saved.judgments[0].custom,'preserved');assert.equal(saved.judgments[0].review.customReview,'retained');assert.equal(saved.custom,'extension');assert.deepEqual(saved.source,event);
 const mismatch={...payload,record_id:'wrong-record'};await assert.rejects(create(mismatch).split({classId,recordId:source.recordId}),{code:'FUSION_RESPONSE_INVALID'});
});
