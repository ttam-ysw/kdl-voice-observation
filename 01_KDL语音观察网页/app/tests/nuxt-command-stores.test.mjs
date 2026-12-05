import { shallowUiComponentsUrl } from './fixtures/shallow-ui-components.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryCommandJournal } from './fixtures/command-journal.mjs';
import { ApiClient } from '../frontend-pilot/src/api.ts';
import { ApiError } from '../frontend-pilot/src/contracts.ts';
import { useClassroomStore } from '../frontend-pilot/src/stores/classroom.ts';
import { useMaterialsStore } from '../frontend-pilot/src/stores/materials.ts';
import { useEvidenceStore } from '../frontend-pilot/src/stores/evidence.ts';
import { useInterviewStore } from '../frontend-pilot/src/stores/interviews.ts';
import { canonicalInterview } from '../frontend-pilot/src/interview-types.ts';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { createRenderer } from 'vue';
import { parse, compileScript } from '@vue/compiler-sfc';

const at='2026-10-16T12:00:00.000Z',actor={id:'fictional-actor',role:'observer',displayName:'虚构观察员'};
const hash=text=>createHash('sha256').update(text).digest('hex');
const response=value=>new Response(JSON.stringify(value),{headers:{'content-type':'application/json'}});
const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return{promise,resolve};};
const uncertain=()=>new ApiError('虚构响应丢失',0,'NETWORK_UNCERTAIN',true);
const classroom={id:'class-fictional',title:'虚构课堂',status:'open',visibility:'public',plannedStartAt:at,plannedEndAt:at,students:[],members:[{memberId:actor.id,stage:'P4',observation:{state:'joined'}}],assignments:[],handoffs:[],indicatorIds:[],captureLeases:[]};
const workspace=()=>({protocol:'kdl.online.v1',revision:1,member:structuredClone(actor),members:[actor],classes:[{...classroom,joined:true,canJoin:false,studentCount:0,memberCount:1}],rosters:[],invitations:[],indicators:[]});
const material=()=>({id:'material-fictional',classId:classroom.id,authorId:actor.id,studentIds:[],version:2,audioReady:true,firstTranscript:{text:'原话',textSource:'manual'},effectiveText:'原话',revisions:[],source:{sequence:1,capturedAt:at,durationMs:1000,audio:{sha256:'a'.repeat(64),byteLength:1,mimeType:'audio/webm'}}});
const bundle=()=>({protocol:'kdl.evidence.v1',materialId:'material-fictional',revision:0,status:'idle',available:true,current:null,history:[],jobs:[]});
const units=()=>[{id:'unit-fictional',subjectIds:[],indicatorIds:[],sourceType:'unknown',source_refs:[{record_id:'material-fictional',raw_revision:2,text_sha256:hash('原话'),offset_unit:'unicode_code_points',start:0,end:2,quote:'原话'}],audio:null,status:'human_modified'}];
function savedEvidence(body){const batch={id:'batch-fictional',revision:body.expectedRevision+1,source:{materialId:'material-fictional',version:2,text:'原话',sha256:hash('原话')},origin:'human',actorId:actor.id,createdAt:at,units:structuredClone(body.units)};return{...bundle(),revision:batch.revision,status:'complete',current:batch,history:[batch]};}
async function classSetup(journal,handler=()=>null){const pinia=createPinia();setActivePinia(pinia);const api=new ApiClient(async(path,init)=>{const supplied=await handler(path,init);if(supplied)return supplied;if(path.endsWith('/session'))return response({protocol:'kdl.online.v1',csrfToken:'fictional-session'});if(path.endsWith('/workspace'))return response(workspace());if(path.startsWith('/api/online/classes/'))return response({protocol:'kdl.online.v1',revision:1,classroom});if(path.endsWith('/commands/reconcile')){const body=JSON.parse(init.body);return response({protocol:'kdl.online.command-resolution.v1',actor:actor.id,operationId:body.operationId,command:body.command,payload:body.payload,outcome:'unknown'});}throw Error('unexpected '+path);});const store=useClassroomStore();store.configure(api,journal);await store.refresh();return{store,api,pinia};}
function readerSetup(journal){setActivePinia(createPinia());const classes=useClassroomStore(),materials=useMaterialsStore();classes.workspace=workspace();materials.snapshot={classroom,materials:[],bundles:[],interviews:[],state:null,serviceNotice:''};materials.configureJournal(journal);return{classes,materials};}
function materialPort(store,handler){const api=new ApiClient(async(path,init)=>response({protocol:'kdl.shared.v1',...await handler(classroom.id,path,{method:init.method,...(init.body?{body:JSON.parse(init.body)}:{})})}));api.csrf='fictional-session';store.configure(api);}
let recoveryComponent;
async function recoveryView(pinia){
 if(!recoveryComponent){const url=new URL('../frontend-pilot/src/components/CommandRecovery.vue',import.meta.url),{descriptor}=parse(await readFile(url,'utf8'));let source=compileScript(descriptor,{id:'command-recovery-behavior'}).content.replace('__expose();','').replace('return __returned__','__expose(__returned__);return __returned__');source=source.replace(/from (['"])([^'"]+)\1/g,(_,quote,path)=>'from '+quote+(path.endsWith('/ui/index.ts')?shallowUiComponentsUrl:path.startsWith('.')?new URL(path,url).href:import.meta.resolve(path))+quote);recoveryComponent=(await import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(source,{mode:'transform'})).toString('base64'))).default;}
 const renderer=createRenderer({insert(){},remove(){},createElement:()=>({}),createText:()=>({}),createComment:()=>({}),setText(){},setElementText(){},parentNode:()=>null,nextSibling:()=>null,patchProp(){}}),app=renderer.createApp({...recoveryComponent,render:()=>null});app.use(pinia);return{view:app.mount({}),close:()=>app.unmount()};
}
async function until(predicate){for(let index=0;index<100;index++){if(predicate())return;await new Promise(done=>setTimeout(done,0));}throw Error('fictional condition did not settle');}
function interview(){const text='原访谈文字',source={materialId:'turn-fictional',version:2,text,sha256:hash(text)},binding=canonicalInterview({textVersion:2,identityVersion:0,contextTurns:[],sourceSha256:source.sha256});return{id:'interview-fictional',classId:classroom.id,authorId:actor.id,createdAt:at,state:'completed',revision:1,outlineRevision:0,outline:[],segments:[],chunks:[],completeAudio:false,turns:[{id:source.materialId,version:2,source,effectiveText:text,speakerLabel:'speaker-fictional',identity:null,identityVersion:0,chunkIds:[],audio:null,history:[],firstFinal:null,manualOriginal:{text},classificationStatus:'failed',evidence:{revision:0,current:null,history:[]}}],classifierAvailable:true,advisorAvailable:true,classificationJobs:[{id:'failed-fictional',classId:classroom.id,interviewId:'interview-fictional',turnId:source.materialId,binding,status:'failed'}],followup:{status:'failed',binding:'follow-fictional',current:null,jobs:[{id:'follow-failed-fictional',classId:classroom.id,interviewId:'interview-fictional',binding:'follow-fictional',status:'failed'}],history:[]}};}
function interviewSetup(journal,remote,handler){const{classes,materials}=readerSetup(journal),store=useInterviewStore();store.configureJournal(journal);store.enter(classroom.id);materials.detailRequest=async(_id,path,options={})=>{if(options.method==='POST')return handler(options.body);return path.includes('interviewId=')?{schema:'kdl.interview.v1',interview:structuredClone(remote)}:{schema:'kdl.interview.v1',interviews:[structuredClone(remote)]};};return{classes,materials,store};}

test('classroom write survives a complete Pinia rebuild and explicitly replays the original version/body/id',async()=>{
 const journal=createMemoryCommandJournal(),writes=[];
 const first=await classSetup(journal,(path,init)=>{if(path.endsWith('/commands')){writes.push(JSON.parse(init.body));throw uncertain();}});
 await assert.rejects(first.store.command('joinClass',{classId:classroom.id}));
 const second=await classSetup(journal,(path,init)=>{if(path.endsWith('/commands')){writes.push(JSON.parse(init.body));return response({protocol:'kdl.online.v1',revision:1,result:{ok:true}});}});
 assert.equal((await second.store.pendingCommands()).length,1);assert.equal(writes.length,1);
 await second.store.command('joinClass',{classId:classroom.id});assert.deepEqual(writes[1],writes[0]);assert.equal((await second.store.pendingCommands()).length,0);
});
test('journal failure before preparation dispatches zero writes and preserves the input',async()=>{
 const journal=createMemoryCommandJournal();journal.state.failPrepare=true;let writes=0;const{store}=await classSetup(journal,(path)=>{if(path.endsWith('/commands'))writes++;});
 const payload={classId:classroom.id,studentIds:['student-fictional']};await assert.rejects(store.command('claimStudents',payload),error=>error.dispatched===false&&error.uncertain===false);assert.equal(writes,0);assert.deepEqual(payload.studentIds,['student-fictional']);
});
test('changing a new classroom title after reload cannot bypass its unresolved command slot',async()=>{
 const journal=createMemoryCommandJournal();let writes=0;let f=await classSetup(journal,path=>{if(path.endsWith('/commands')){writes++;throw uncertain();}});
 const payload={title:'原课堂名',rosterId:'roster-fictional',studentIds:[],plannedStartAt:at,plannedEndAt:at,indicatorIds:[],visibility:'private'};
 await assert.rejects(f.store.command('createClass',payload));f=await classSetup(journal,path=>{if(path.endsWith('/commands'))writes++;});await assert.rejects(f.store.command('createClass',{...payload,title:'改后的名字'}),{code:'OPERATION_ID_REUSED'});assert.equal(writes,1);assert.equal([...journal.state.rows.values()][0].body.payload.title,'原课堂名');
});
test('attempted commit failure is provably undispatched while a lost HTTP receipt is dispatched and uncertain',async()=>{
 const journal=createMemoryCommandJournal();let writes=0;const f=await classSetup(journal,path=>{if(path.endsWith('/commands')){writes++;throw uncertain();}});
 journal.state.failCommit=status=>status==='attempted';await assert.rejects(f.store.command('joinClass',{classId:classroom.id}),error=>error.dispatched===false&&error.uncertain===false);assert.equal(writes,0);
 journal.state.failCommit=null;await assert.rejects(f.store.command('joinClass',{classId:classroom.id}),error=>error.dispatched===true&&error.uncertain===true);assert.equal(writes,1);
});
test('cross-instance classroom delivery reconciles one original slot after a lost response',async()=>{
 const journal=createMemoryCommandJournal(),gate=deferred(),writes=[];
 const first=await classSetup(journal,async(path,init)=>{if(path.endsWith('/commands')){writes.push(JSON.parse(init.body));await gate.promise;throw uncertain();}});
 const pending=first.store.command('joinClass',{classId:classroom.id}),rejection=assert.rejects(pending);while(!writes.length)await new Promise(done=>setTimeout(done,0));
 const second=await classSetup(createMemoryCommandJournal(journal.state),(path,init)=>{if(path.endsWith('/commands')){writes.push(JSON.parse(init.body));return response({protocol:'kdl.online.v1',revision:1,result:{ok:true}});}});
 const queued=second.store.command('joinClass',{classId:classroom.id});gate.resolve();await rejection;await queued;assert.equal(writes.length,2);assert.deepEqual(writes[0],writes[1]);assert.equal(journal.state.rows.size,1);
});
test('unknown capture admission remains query-only after reload and never reopens the microphone',async()=>{
 const journal=createMemoryCommandJournal(),writes=[];const{store}=await classSetup(journal,(path,init)=>{if(path.endsWith('/commands')){writes.push(JSON.parse(init.body));throw uncertain();}});
 const payload={classId:classroom.id,deviceId:'device-fictional',captureId:'capture-fictional',studentIds:[]};await assert.rejects(store.command('beginCapture',payload));
 const second=await classSetup(journal,(path)=>{if(path.endsWith('/commands'))throw Error('must not dispatch');});
 await assert.rejects(second.store.command('beginCapture',payload));assert.equal(writes.length,1);await assert.rejects(second.store.recoverCommand((await second.store.pendingCommands())[0]),{code:'COMMAND_QUERY_ONLY'});
});
test('an explicit rejected admission is dispatched but certain, and does not retain a requesting lease intent',async()=>{
 const journal=createMemoryCommandJournal();let writes=0;const f=await classSetup(journal,path=>{if(path.endsWith('/commands')){writes++;return new Response(JSON.stringify({error:{code:'ONLINE_CONFLICT',message:'虚构占用冲突'}}),{status:409,headers:{'content-type':'application/json'}});}});
 await assert.rejects(f.store.command('beginCapture',{classId:classroom.id,deviceId:'fictional-device',captureId:'fictional-capture',studentIds:[]}),error=>error.status===409&&error.dispatched===true&&error.uncertain===false);
 assert.equal(writes,1);assert.equal((await f.store.pendingCommands()).length,0);assert.equal([...journal.state.rows.values()][0].status,'rejected');
});
test('an unknown finishCapture can explicitly close only its original lease with the same operation after reload',async()=>{
 const journal=createMemoryCommandJournal(),writes=[],payload={classId:classroom.id,deviceId:'fictional-device',captureId:'fictional-capture'};
 let f=await classSetup(journal,(path,init)=>{if(path.endsWith('/commands')){writes.push(JSON.parse(init.body));throw uncertain();}});await assert.rejects(f.store.command('finishCapture',payload));
 f=await classSetup(journal,(path,init)=>{if(path.endsWith('/commands')){writes.push(JSON.parse(init.body));return response({protocol:'kdl.online.v1',revision:1,result:{captureId:payload.captureId,active:false}});}});
 const entry=(await f.store.pendingCommands())[0];assert.equal(entry.policy,'replay');await f.store.recoverCommand(entry);assert.deepEqual(writes[1],writes[0]);assert.equal(writes[1].command,'finishCapture');assert.equal((await f.store.pendingCommands()).length,0);
});
test('a failed read after a definitive 409 cannot relabel the original dispatched rejection as an unknown or unsent request',async()=>{
 const journal=createMemoryCommandJournal();let writes=0;const f=await classSetup(journal,path=>{if(path.endsWith('/commands')){writes++;return new Response(JSON.stringify({error:{code:'ONLINE_CONFLICT',message:'虚构版本冲突'}}),{status:409,headers:{'content-type':'application/json'}});}if(writes&&path.endsWith('/workspace'))throw uncertain();});
 await assert.rejects(f.store.command('beginCapture',{classId:classroom.id,deviceId:'fictional-device',captureId:'fictional-capture',studentIds:[]}),error=>error.status===409&&error.code==='ONLINE_CONFLICT'&&error.dispatched===true&&error.uncertain===false&&/刷新未完成/.test(error.message));
 assert.equal(writes,1);assert.equal((await f.store.pendingCommands()).length,0);assert.equal([...journal.state.rows.values()][0].status,'rejected');
});
test('a rejected fixed finish ID cannot change versions, while a separately authorized new ID may close the same original lease',async()=>{
 const journal=createMemoryCommandJournal(),writes=[],payload={classId:classroom.id,deviceId:'fictional-device',captureId:'fictional-capture'};let revision=1;
 const f=await classSetup(journal,(path,init)=>{
   if(path.endsWith('/workspace'))return response({...workspace(),revision});
   if(path.startsWith('/api/online/classes/'))return response({protocol:'kdl.online.v1',revision,classroom});
   if(path.endsWith('/commands')){const body=JSON.parse(init.body);writes.push(body);if(writes.length===1){revision=2;return new Response(JSON.stringify({error:{code:'ONLINE_CONFLICT',message:'虚构版本已变化'}}),{status:409,headers:{'content-type':'application/json'}});}return response({protocol:'kdl.online.v1',revision:3,result:{captureId:payload.captureId,active:false}});}
 });
 await assert.rejects(f.store.command('finishCapture',payload,{operationId:'fictional-finish-rejected'}),error=>error.status===409&&error.dispatched===true&&error.uncertain===false);
 await assert.rejects(f.store.command('finishCapture',payload,{operationId:'fictional-finish-rejected'}),error=>error.code==='COMMAND_OPERATION_REUSED'&&error.dispatched===false);
 assert.equal(writes.length,1);assert.equal([...journal.state.rows.values()][0].status,'rejected');
 await f.store.command('finishCapture',payload,{operationId:'fictional-finish-explicit-new'});
 assert.equal(writes.length,2);assert.equal(writes[0].expectedRevision,1);assert.equal(writes[1].expectedRevision,2);assert.deepEqual(writes[0].payload,writes[1].payload);assert.notEqual(writes[0].operationId,writes[1].operationId);
 assert.deepEqual([...journal.state.rows.values()].map(row=>row.status),['rejected','confirmed']);
});
test('ordinary material revision survives rebuilding its reader and uses the original source revision',async()=>{
 const journal=createMemoryCommandJournal(),item=material(),writes=[];
 let f=readerSetup(journal);materialPort(f.materials,async(_id,_path,options={})=>{if(options.method==='POST'){writes.push(structuredClone(options.body));throw uncertain();}return{material:item};});
 await assert.rejects(f.materials.reviseMaterial(item,2,'修订原话'));
 f=readerSetup(journal);materialPort(f.materials,async(_id,_path,options={})=>{if(options.method==='POST'){writes.push(structuredClone(options.body));return{material:{...item,version:3,effectiveText:options.body.text}};}return{material:item};});
 assert.equal((await f.materials.pendingRevision(item)).text,'修订原话');await f.materials.reviseMaterial(item,2,'修订原话');assert.deepEqual(writes[1],writes[0]);
});
test('confirmed material receipt whose journal commit fails cannot mint an operation for a changed draft',async()=>{
 const journal=createMemoryCommandJournal();journal.state.failCommit=status=>status==='confirmed';const item=material(),writes=[];let remote=item;
 let f=readerSetup(journal);materialPort(f.materials,async(_id,_path,options={})=>{if(options.method==='POST'){writes.push(structuredClone(options.body));remote={...item,version:3,effectiveText:options.body.text};return{material:remote};}return{material:remote};});
 await assert.rejects(f.materials.reviseMaterial(item,2,'原修订'),error=>error.dispatched===true&&error.uncertain===true);journal.state.failCommit=null;
 f=readerSetup(journal);materialPort(f.materials,async()=>({material:remote}));const result=await f.materials.reviseMaterial(item,2,'新草稿');assert.equal(result.matchesInput,false);assert.equal(writes.length,1);assert.equal(journal.state.rows.size,1);
});
test('unknown human evidence is restored from committed storage before another save',async()=>{
 const journal=createMemoryCommandJournal(),item=material(),writes=[];setActivePinia(createPinia());let store=useEvidenceStore();store.configure(actor,classroom.id,async(_path,options)=>{writes.push(structuredClone(options.body));throw uncertain();},journal);store.receive([bundle()]);await assert.rejects(store.save(item,0,units()));
 setActivePinia(createPinia());store=useEvidenceStore();store.configure(actor,classroom.id,async(_path,options)=>{if(!options)return bundle();writes.push(structuredClone(options.body));return savedEvidence(options.body);},journal);store.receive([bundle()]);await store.restorePending();assert.equal(store.savePending(item),true);await store.save(item,0,units());assert.deepEqual(writes[0],writes[1]);
});
test('unknown paid evidence classification remains zero-new-dispatch after a source change and Pinia rebuild',async()=>{
 const journal=createMemoryCommandJournal(),item=material();let writes=0,reads=0;setActivePinia(createPinia());let store=useEvidenceStore();store.configure(actor,classroom.id,async()=>{writes++;throw uncertain();},journal);store.receive([bundle()]);await assert.rejects(store.classify(item));
 setActivePinia(createPinia());store=useEvidenceStore();store.configure(actor,classroom.id,async(_path,options)=>{if(options)writes++;else reads++;return bundle();},journal);store.receive([bundle()]);await store.classify({...item,version:3,effectiveText:'新文字'});assert.equal(writes,1);assert.equal(reads,1);assert.equal(journal.state.rows.size,1);
});
test('restored interview edits cannot replace an unknown request with a newer draft',async()=>{
 const journal=createMemoryCommandJournal(),remote=interview(),writes=[],p={classId:classroom.id,interviewId:remote.id,turnId:remote.turns[0].id,expectedVersion:2,text:'原修订'};
 let f=interviewSetup(journal,remote,async body=>{writes.push(structuredClone(body));throw uncertain();});assert.equal(await f.store.perform('reviseTurn',p),false);
 f=interviewSetup(journal,remote,async body=>{writes.push(structuredClone(body));throw uncertain();});await f.store.restorePending();assert.equal(f.store.pendingPayload('reviseTurn',p).text,'原修订');assert.equal(await f.store.perform('reviseTurn',{...p,text:'新草稿'}),false);assert.equal(writes.length,1);assert.equal(f.store.pendingPayload('reviseTurn',p).expectedVersion,2);
});
test('paid interview intent survives reload and changed binding without any fresh paid request',async()=>{
 const journal=createMemoryCommandJournal(),remote=interview();let writes=0;
 let f=interviewSetup(journal,remote,async()=>{writes++;throw uncertain();});await f.store.retry('followup',remote.id);assert.equal(writes,1);
 remote.followup.binding='other-binding';remote.followup.jobs=[{id:'new-context-failed',classId:classroom.id,interviewId:remote.id,binding:'other-binding',status:'failed'}];
 f=interviewSetup(journal,remote,async()=>{writes++;throw Error('must not dispatch');});await f.store.retry('followup',remote.id);await f.store.retry('followup',remote.id);assert.equal(writes,1);assert.equal(f.store.pendingCount,1);
});
test('role A to B to A invalidates a pending edit permanently and leaves the original journal row',async()=>{
 const journal=createMemoryCommandJournal(),remote=interview(),gate=deferred();let sent=false;const f=interviewSetup(journal,remote,async()=>{sent=true;await gate.promise;return{schema:'kdl.interview.v1',interview:remote};});
 const pending=f.store.perform('reviseTurn',{classId:classroom.id,interviewId:remote.id,turnId:remote.turns[0].id,expectedVersion:2,text:'原修订'});while(!sent)await new Promise(done=>setTimeout(done,0));f.classes.workspace.member.role='admin';f.classes.workspace.member.role='observer';gate.resolve();assert.equal(await pending,false);assert.equal(f.store.records.length,0);assert.equal([...journal.state.rows.values()][0].status,'attempted');
});
test('another account cannot restore or send the first account protected pending payload',async()=>{
 const journal=createMemoryCommandJournal(),item=material();setActivePinia(createPinia());let store=useEvidenceStore();store.configure(actor,classroom.id,async()=>{throw uncertain();},journal);store.receive([bundle()]);await assert.rejects(store.save(item,0,units()));
 setActivePinia(createPinia());store=useEvidenceStore();store.configure({...actor,id:'other-fictional'},classroom.id,async()=>{throw Error('must not dispatch');},journal);await store.restorePending();assert.deepEqual(store.pendingSaves,{});assert.equal((await journal.list(actor.id)).length,1);
});
test('the actual recovery component lists restored work without sending, then explicitly replays its original operation',async()=>{
 const journal=createMemoryCommandJournal(),writes=[];let allow=false;
 const f=await classSetup(journal,(path,init)=>{if(path.endsWith('/commands')){writes.push(JSON.parse(init.body));if(!allow)throw uncertain();return response({protocol:'kdl.online.v1',revision:1,result:{ok:true}});}});
 await assert.rejects(f.store.command('joinClass',{classId:classroom.id}));const{view,close}=await recoveryView(f.pinia);await until(()=>view.rows.length===1);assert.equal(writes.length,1);allow=true;await view.recover(view.rows[0]);assert.equal(writes.length,2);assert.deepEqual(writes[1],writes[0]);assert.equal(view.rows.length,0);close();
});
test('the actual recovery component only reads an uncertain capture admission and retains its original journal',async()=>{
 const journal=createMemoryCommandJournal();let writes=0,reads=0;
 const f=await classSetup(journal,(path)=>{if(path.endsWith('/commands')){writes++;throw uncertain();}if(path.endsWith('/workspace'))reads++;});await assert.rejects(f.store.command('beginCapture',{classId:classroom.id,deviceId:'fictional-device',captureId:'fictional-capture',studentIds:[]}));
 const{view,close}=await recoveryView(f.pinia);await until(()=>view.rows.length===1);const before=reads;await view.recover(view.rows[0]);assert.equal(writes,1);assert(reads>before);assert.equal(view.rows.length,1);assert.match(view.notice,/没有重新开始采集/);assert.equal([...journal.state.rows.values()][0].status,'unknown');close();
});
