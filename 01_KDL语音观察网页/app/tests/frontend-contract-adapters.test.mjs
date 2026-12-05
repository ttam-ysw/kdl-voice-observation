import { shallowUiComponentsUrl } from './fixtures/shallow-ui-components.mjs';
import { createMemoryCommandJournal } from './fixtures/command-journal.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { useInterviewStore } from '../frontend-pilot/src/stores/interviews.ts';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRenderer } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { parse, compileScript } from '@vue/compiler-sfc';
import { ApiClient } from '../frontend-pilot/src/api.ts';
import { ApiError } from '../frontend-pilot/src/contracts.ts';
import { createRuntime } from '../frontend-pilot/src/runtime.ts';
import { useClassroomStore } from '../frontend-pilot/src/stores/classroom.ts';
import { useMaterialsStore } from '../frontend-pilot/src/stores/materials.ts';
import { useObservationStore } from '../frontend-pilot/src/stores/observation.ts';
import { useLocalPanelStore } from '../frontend-pilot/src/stores/local-panel.ts';
import { validateGuidanceView, guidanceAllowsRetry } from '../frontend/online-guidance.js';

const at = '2026-10-15T01:00:00.000Z', member = {id:'fictional-observer',displayName:'虚构观察员',role:'observer'};
const classroom = id => ({id,title:id,status:'open',visibility:'public',plannedStartAt:at,plannedEndAt:at,students:[],members:[{memberId:member.id,stage:'P4',observation:{state:'observing'}}],assignments:[],handoffs:[],indicatorIds:[],captureLeases:[]});
const workspace = () => ({protocol:'kdl.online.v1',revision:1,member,members:[member],classes:['class-a','class-b'].map(id=>({...classroom(id),joined:true,canJoin:false,studentCount:0,memberCount:1})),rosters:[],invitations:[],indicators:[]});
const response = value => new Response(JSON.stringify(value),{headers:{'content-type':'application/json'}});
const deferred = () => {let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};};
const tick = () => new Promise(done=>setTimeout(done,0));
const fakeBridge = () => ({open:async()=>{},syncSaved:async()=>({known:true,pendingCount:0}),suspend(){this.suspends++;},destroy(){this.destroyed++;},refreshReadiness(){},suspends:0,destroyed:0});
const textHash=text=>createHash('sha256').update(text).digest('hex');
const updatedTurn=(turn,version,text)=>({...turn,version,effectiveText:text,source:{...turn.source,version,text,sha256:textHash(text)}});
const revised = (interview,write) => ({schema:'kdl.interview.v1',interview:{...interview,turns:[updatedTurn(interview.turns[0],write.payload.expectedVersion+1,write.payload.text)]}});
const interviewRead=(route,interview)=>route.includes('interviewId=')?{schema:'kdl.interview.v1',interview}:{schema:'kdl.interview.v1',interviews:[interview],profiles:[],outline:null};
async function runtimeFixture(bridgeFactory=async()=>fakeBridge()) {
  setActivePinia(createPinia());
  const api=new ApiClient(async path=>response(path.endsWith('/session')?{protocol:'kdl.online.v1',member,csrfToken:'fictional-session'}:path.endsWith('/workspace')?workspace():{protocol:'kdl.online.v1',revision:1,classroom:classroom(path.split('/').at(-1))}));
  const runtime=createRuntime({api,bridgeFactory}), classes=useClassroomStore(),materials=useMaterialsStore(),observation=useObservationStore(); const commands=createMemoryCommandJournal();classes.configureJournal(commands);materials.configureJournal(commands);
  runtime.attach({},{});await classes.refresh();await classes.selectClass('class-a');
  return {api,runtime,classes,materials,observation};
}

test('online preparation keeps the previous page until the actual bridge opens, and suppresses duplicate GO',async()=>{
  const pending=deferred();let calls=0;
  const bridge={...fakeBridge(),open:async()=>{calls++;await pending.promise;}};
  const {runtime,classes}=await runtimeFixture(async()=>bridge);
  const entering=runtime.observe(classes.selected,true);await tick();
  assert.equal(runtime.preparing.value,true);assert.equal(runtime.view.value,'home');
  await runtime.observe(classes.selected,true);assert.equal(calls,1);
  pending.resolve();await entering;
  assert.equal(runtime.view.value,'recording');assert.equal(runtime.preparing.value,false);runtime.destroy();
});

test('a failed online preparation retains its page and clears the pending state',async()=>{
  const bridge={...fakeBridge(),open:async()=>{throw Error('虚构恢复尚未完成');}};
  const {runtime,classes}=await runtimeFixture(async()=>bridge);
  await runtime.observe(classes.selected,true);
  assert.equal(runtime.view.value,'home');assert.equal(runtime.preparing.value,false);assert.match(runtime.fault.value,/虚构恢复/);runtime.destroy();
});

test('denied unrelated class does not clear the current reader or class',async()=>{
  const {api,runtime,classes,materials}=await runtimeFixture();
  materials.snapshot={classroom:classroom('class-a'),materials:[],interviews:[],bundles:[],state:null,serviceNotice:''};runtime.read();
  api.onDenied(403,'/api/online/classes/class-b/materials');
  assert.equal(runtime.selection.value.classroom.id,'class-a');assert.equal(materials.snapshot.classroom.id,'class-a');assert.equal(classes.selected.id,'class-a');runtime.destroy();
});
test('material denial closes protected reader while preserving class-management access',async()=>{
  const {api,runtime,classes,materials}=await runtimeFixture();
  materials.snapshot={classroom:classroom('class-a'),materials:[],interviews:[],bundles:[],state:null,serviceNotice:''};runtime.read();
  api.onDenied(403,'/api/online/classes/class-a/materials');
  assert.equal(runtime.selection.value,null);assert.equal(materials.snapshot,null);assert.equal(runtime.reading.value,false);assert.equal(classes.selected.id,'class-a');runtime.destroy();
});
test('logout clears recorder state and local-panel selection synchronously',async()=>{
  const bridge=fakeBridge(),{api,runtime,classes,observation}=await runtimeFixture(async()=>bridge);let closed=0;
  await runtime.observe(classes.selected,true);observation.update({classId:'class-a',recording:true,sharing:{known:true,pendingCount:2}});
  runtime.openLocalPanel({onClose(){closed++;}});api.onDenied(401,'/api/online/workspace');
  assert.equal(observation.activeClassId,'');assert.equal(observation.recording,false);assert.equal(observation.sharing.known,false);assert.equal(useLocalPanelStore().selection,null);assert.equal(closed,1);assert.equal(bridge.destroyed,1);assert.equal(runtime.view.value,'home');runtime.destroy();
});
test('late recorder initialization after logout cannot replace the next session bridge',async()=>{
  const gate=deferred(),old=fakeBridge(),fresh=fakeBridge(),callbacks=[];let calls=0;
  const {api,runtime,classes,observation}=await runtimeFixture(async(_,onState)=>{callbacks.push(onState);return ++calls===1?gate.promise:fresh;});
  const first=runtime.observe(classes.selected,true);await tick();api.onDenied(401,'/api/online/session');
  await classes.refresh();await classes.selectClass('class-a');await runtime.observe(classes.selected,true);
  callbacks[1]({classId:'class-a',recording:true,sharing:{known:true,pendingCount:1}});
  gate.resolve(old);await first;callbacks[0]({classId:'class-b',recording:false,sharing:{known:true,pendingCount:99}});
  assert.equal(old.destroyed,1);assert.equal(fresh.destroyed,0);assert.equal(runtime.view.value,'recording');assert.equal(observation.activeClassId,'class-a');assert.equal(observation.recording,true);assert.equal(observation.sharing.pendingCount,1);runtime.destroy();
});
test('old sync result cannot update sharing after selecting another class',async()=>{
  const gate=deferred(),bridge=fakeBridge();bridge.syncSaved=()=>gate.promise;
  const {runtime,classes,observation}=await runtimeFixture(async()=>bridge);
  const pending=runtime.sync(),reject=assert.rejects(pending,{name:'AbortError'});await tick();await classes.selectClass('class-b');
  observation.update({classId:'class-b',recording:false,sharing:{known:true,pendingCount:3}});gate.resolve({known:true,pendingCount:99,error:'old-error'});await reject;
  assert.equal(observation.activeClassId,'class-b');assert.equal(observation.sharing.pendingCount,3);assert.equal(runtime.fault.value,'');runtime.destroy();
});

test('guidance protocol and classroom/member guards reject foreign snapshots',()=>{
  const value={schema:'kdl.guidance.v1',classId:'class-a',memberId:member.id,state:{status:'completed'}};
  assert.equal(validateGuidanceView(value,'class-a',member.id),value);
  for(const change of [{schema:'kdl.online.v1'},{classId:'class-b'},{memberId:'other'},{state:[]}]) assert.throws(()=>validateGuidanceView({...value,...change},'class-a',member.id),{code:'GUIDANCE_INVALID_RESPONSE'});
});
test('guidance retry requires both explicit failed-state and job permission',()=>{
  const value={state:{status:'failed',retryAllowed:true},job:{status:'failed',retryAllowed:true}};assert.equal(guidanceAllowsRetry(value),true);
  for(const change of [{available:false},{state:{status:'failed',retryAllowed:false}},{state:{status:'outcome_unknown',retryAllowed:true}},{job:{status:'failed',retryAllowed:false}},{job:{status:'running',retryAllowed:true}}])assert.equal(guidanceAllowsRetry({...value,...change}),false);
});

let interviewComponent;
async function editorFixture() {
  setActivePinia(createPinia());
  if(!interviewComponent){
    const url=new URL('../frontend-pilot/src/components/InterviewDetail.vue',import.meta.url),{descriptor}=parse(await readFile(url,'utf8'));
    let source=compileScript(descriptor,{id:'contract-editor-check'}).content.replace('__expose();','').replace('return __returned__','__expose(__returned__); return __returned__');
    source=source.replace(/from (['"])([^'"]+)\1/g,(_,quote,path)=>'from '+quote+(path.endsWith('/ui/index.ts')?shallowUiComponentsUrl:path.startsWith('.')?new URL(path,url).href:import.meta.resolve(path))+quote);
    source=stripTypeScriptTypes(source,{mode:'transform'});interviewComponent=(await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))).default;
  }
  const renderer=createRenderer({insert(){},remove(){},createElement:()=>({}),createText:()=>({}),createComment:()=>({}),setText(){},setElementText(){},parentNode:()=>null,nextSibling:()=>null,patchProp(){}});
  const interview={revision:1,outlineRevision:0,outline:[],chunks:[],id:'fictional-interview',classId:'class-a',authorId:member.id,createdAt:at,state:'completed',turns:[{id:'turn-a',version:1,effectiveText:'首次原话',firstFinal:{text:'首次原话'},manualOriginal:null,identity:null,identityVersion:0,speakerLabel:'speaker-a',chunkIds:[],audio:null,history:[],evidence:{revision:0,current:null,history:[]},source:{materialId:'turn-a',version:1,text:'首次原话',sha256:textHash('首次原话')}}],segments:[],completeAudio:false,missingSequenceCount:2,pendingAudioChunkIds:['audio-a']};
  const app=renderer.createApp({...interviewComponent,render:()=>null},{interview,classroom:classroom('class-a'),member});app.use(createPinia());
  const exposed=app.mount({}),store=useMaterialsStore(),classes=useClassroomStore(),commands=useInterviewStore();classes.workspace=workspace();store.snapshot={classroom:classroom('class-a'),materials:[],interviews:[interview],bundles:[],state:null,serviceNotice:''};const journal=createMemoryCommandJournal();store.configureJournal(journal);commands.configureJournal(journal);store.load=async()=>({});return {editor:exposed,store,interview,close:()=>app.unmount()};
}
test('completed interview reports incomplete audio independently from its ended state',async()=>{
  const {editor,close}=await editorFixture();assert.equal(editor.audioState,'原音尚未齐全');assert.match(editor.missingAudio,/缺少2块原音/);assert.match(editor.missingAudio,/1块原音待补传/);close();
});
test('unknown text write is read first and explicitly replays the exact same operation and payload',async()=>{
  const {editor,store,interview,close}=await editorFixture(),writes=[];
  store.detailRequest=async(path,route,options)=>{if(options?.method==='POST'){writes.push(structuredClone(options.body));if(writes.length===1)throw new ApiError('lost',0,'NETWORK_UNCERTAIN',true);return revised(interview,options.body);}return interviewRead(route,interview);};
  await editor.edit(interview.turns[0]);editor.draft='修订一';await editor.save();assert.equal(writes.length,1);assert.equal(editor.needsCheck,true);
  editor.cancelEdit();await editor.edit(interview.turns[0]);await editor.save();assert.equal(writes.length,2);assert.deepEqual(writes[1],writes[0]);assert.equal(editor.editing,'');close();
});
test('readback confirms an earlier write without losing a newer draft or posting it automatically',async()=>{
  const {editor,store,interview,close}=await editorFixture(),writes=[];
  store.detailRequest=async(_,route,options)=>{if(options?.method==='POST'){writes.push(structuredClone(options.body));if(writes.length===1)throw new ApiError('lost',0,'NETWORK_UNCERTAIN',true);return revised(interview,options.body);}return interviewRead(route,{...interview,turns:[updatedTurn(interview.turns[0],2,'修订一')]});};
  await editor.edit(interview.turns[0]);editor.draft='修订一';await editor.save();editor.draft='修订二';editor.cancelEdit();await editor.edit(interview.turns[0]);assert.equal(editor.draft,'修订二');await editor.save();
  assert.equal(writes.length,1);assert.equal(editor.draft,'修订二');assert.equal(editor.editing,'turn-a');assert.equal(editor.needsCheck,false);assert.match(editor.notice,/当前输入保留/);
  await editor.save();assert.equal(writes.length,2);assert.notEqual(writes[1].operationId,writes[0].operationId);assert.equal(writes[1].payload.expectedVersion,2);assert.equal(writes[1].payload.text,'修订二');close();
});
test('confirmed write followed by refresh failure remains confirmed and cannot be reposted',async()=>{
  const {editor,store,interview,close}=await editorFixture();let writes=0;
  store.detailRequest=async(_,route,options)=>{if(options?.method==='POST'){writes++;return revised(interview,options.body);}return interviewRead(route,interview);};store.load=async()=>{throw Error('refresh lost');};
  await editor.edit(interview.turns[0]);editor.draft='修订一';await editor.save();assert.equal(editor.writeConfirmed,true);assert.match(editor.fault,/修订已确认/);
  await editor.save();assert.equal(writes,1);assert.match(editor.fault,/不会重复提交/);close();
});
test('conflicting readback preserves the draft and never changes the original intent',async()=>{
  const {editor,store,interview,close}=await editorFixture();let writes=0;
  store.detailRequest=async(_,route,options)=>{if(options?.method==='POST'){writes++;throw new ApiError('lost',0,'NETWORK_UNCERTAIN',true);}return interviewRead(route,{...interview,turns:[updatedTurn(interview.turns[0],2,'别人修订')]});};
  await editor.edit(interview.turns[0]);editor.draft='自己的修订';await editor.save();await editor.save();assert.equal(writes,1);assert.equal(editor.draft,'自己的修订');assert.match(editor.fault,/其他人修订/);close();
});
test('a malformed or foreign successful receipt stays unconfirmed and never creates a new operation',async()=>{
  for(const change of [{},{schema:'kdl.interview.v1',interview:{id:'foreign',classId:'class-a',turns:[]}}]){
    const {editor,store,interview,close}=await editorFixture(),writes=[];
    store.detailRequest=async(_,route,options)=>{if(options?.method==='POST'){writes.push(structuredClone(options.body));return change;}return interviewRead(route,interview);};
    await editor.edit(interview.turns[0]);editor.draft='修订一';await editor.save();assert.equal(editor.needsCheck,true);assert.equal(editor.writeConfirmed,false);assert.match(editor.fault,/来源无法核对/);
    await editor.save();assert.equal(writes.length,2);assert.deepEqual(writes[1],writes[0]);close();
  }
});

test('real guidance DOM adapter preserves errors, reads uncertain work, and hides prohibited retry', {timeout:30000},async t=>{
  const appRoot=resolve(dirname(fileURLToPath(import.meta.url)),'..'),server=createServer(async(req,res)=>{
    try {const path=decodeURIComponent(new URL(req.url,'http://localhost').pathname),target=resolve(appRoot,'.'+path);
      if(!target.startsWith(appRoot+sep)||!/^\/(frontend|fusion|data|storage)\//.test(path)||!/(?:\.m?js)$/.test(path)){res.writeHead(404).end();return;}
      res.writeHead(200,{'content-type':'text/javascript'}).end(await readFile(target));
    }catch{res.writeHead(404).end();}
  });
  await new Promise(done=>server.listen(0,'127.0.0.1',done));t.after(()=>new Promise(done=>server.close(done)));
  const require=createRequire(import.meta.url),{chromium}=require('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
  const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--no-proxy-server']});t.after(()=>browser.close());
  const page=await browser.newPage({reducedMotion:'reduce'}),origin='http://127.0.0.1:'+server.address().port;
  await page.route('**/*',route=>route.request().url().startsWith(origin)?route.continue():route.abort());await page.goto(origin+'/frontend/online-guidance.js');
  const result=await page.evaluate(async origin=>{
    document.body.replaceChildren();const {createOnlineGuidance}=await import(origin+'/frontend/online-guidance.js'),checks={};
    const value=(status='completed',retryAllowed=false,question='虚构有效提醒')=>({schema:'kdl.guidance.v1',classId:'class-a',memberId:'fictional-observer',state:{status,retryAllowed,automaticRetry:false,current:{question,subjectIds:[],indicatorIds:[],source_refs:[]}},job:{id:'fictional-job',status,retryAllowed,automaticRetry:false}});
    const reply=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json'}}),calls=[];
    let stage='P4',handler=async(_,init)=>{calls.push({method:init.method,body:init.body});if(init.method==='POST')throw Error('lost response');return reply(value('outcome_unknown'));};
    const make=()=>{const component=createOnlineGuidance({classId:'class-a',getCsrfToken:()=> 'fictional-csrf',getMemberId:()=> 'fictional-observer',getClassroom:()=>({members:[{memberId:'fictional-observer',stage,observation:{state:'observing'}}]}),setPhase:async()=>{},isBusy:()=>false,host:document.body,fetcher:(...args)=>handler(...args)});document.body.append(component.element);return component;};
    let component=make();await component.refresh();checks.unknownError=component.lastError?.code==='NETWORK_UNCERTAIN'&&component.lastError?.outcome==='unknown'&&component.lastError?.automaticRetry===false;
    await component.refresh();await component.refresh();checks.noPaidReplay=calls.map(row=>row.method).join(',')==='POST,GET,GET';stage='P5';await component.refresh();checks.scopeChangeStillReads=calls.map(row=>row.method).join(',')==='POST,GET,GET,GET';checks.originalIntentOnly=calls.filter(row=>row.body).length===1;const original=JSON.parse(calls[0].body);checks.exactGuidanceRequest=original.schema==='kdl.guidance.v1'&&original.classId==='class-a'&&original.action==='refresh'&&typeof original.operationId==='string';
    component.element.querySelector('button').click();checks.unknownDisablesNext=document.querySelector('[data-testid="online-guidance-next"]').disabled;component.destroy();
    handler=async()=>reply(value('failed',false));component=make();await component.read();component.element.querySelector('button').click();checks.failedWithoutPermissionNoRetry=!document.querySelector('[data-testid="online-guidance-retry"]');component.destroy();
    handler=async()=>reply(value('failed',true));component=make();await component.read();component.element.querySelector('button').click();checks.explicitRetryAvailable=!!document.querySelector('[data-testid="online-guidance-retry"]');component.destroy();
    handler=async()=>reply(value());component=make();await component.read();checks.authorizedCue=component.element.textContent.includes('虚构有效提醒');handler=async()=>reply({error:{code:'ONLINE_GUIDANCE_FORBIDDEN',outcome:'known_failure'}},403);await component.read();checks.deniedRemovesPrivateText=!component.element.textContent.includes('虚构有效提醒')&&component.element.querySelector('button').disabled;checks.errorMetadata=component.lastError?.status===403&&component.lastError?.code==='ONLINE_GUIDANCE_FORBIDDEN'&&component.lastError?.outcome==='known_failure';component.destroy();
    return checks;
  },origin);
  for(const [name,pass]of Object.entries(result))assert.equal(pass,true,name);t.diagnostic(JSON.stringify(result));
  const legacy = await page.evaluate(async origin=>{
    const {createOnlineEvidence}=await import(origin+'/frontend/online-evidence.js'),{createOnlineInterviews}=await import(origin+'/frontend/online-interviews.js'),{canonical,digest}=await import(origin+'/data/value.mjs');
    const checks={},pause=()=>new Promise(done=>setTimeout(done,20)),member={id:'fictional-observer',role:'observer'},classroom={id:'class-a',title:'虚构课堂',students:[],members:[{memberId:member.id}],indicatorIds:[]};
    const text='虚构原话',sha=(await digest(new TextEncoder().encode(text))).value,material={id:'material-a',classId:'class-a',authorId:member.id,version:2,effectiveText:text,firstTranscript:{text},audioReady:true,source:{sequence:1,capturedAt:'2026-10-15T00:00:00Z'}};
    const oldJob={id:'old-job',materialId:material.id,sourceVersion:2,sourceHash:sha,status:'failed',retryOf:null};
    const bundle=()=>({protocol:'kdl.evidence.v1',materialId:material.id,revision:1,status:'failed',available:true,current:null,history:[],jobs:[structuredClone(oldJob)]});
    const scroller=document.createElement('div');document.body.append(scroller);
    function evidenceFixture(initial=bundle()){
      let current=initial,mode='lost',failRefresh=false,posts=0,gets=0,writes=[];
      const component=createOnlineEvidence({member,scroller,fetchAudio:async()=>new Uint8Array(),request:async(path,options)=>{
        if(options?.method==='POST'){posts++;writes.push(structuredClone(options.body));if(mode==='lost')throw Object.assign(Error('lost'),{uncertain:true});current={...current,status:'queued',jobs:[...current.jobs,{...oldJob,id:'new-job',status:'queued',retryOf:'old-job'}]};return structuredClone(current);}
        gets++;return structuredClone(current);
      },onChanged:async()=>{if(failRefresh)throw Error('refresh failed');component.update({classroom,materials:[material],bundles:[structuredClone(current)]});}});
      document.body.append(component.element);const update=()=>component.update({classroom,materials:[material],bundles:[structuredClone(current)]});update();
      return {component,button:()=>component.element.querySelector('[data-testid="online-evidence-classify-material-a"]'),update,get posts(){return posts;},get gets(){return gets;},get writes(){return writes;},set current(value){current=value;},set mode(value){mode=value;},set failRefresh(value){failRefresh=value;}};
    }
    let e=evidenceFixture();checks.evidenceLegacyFailedAllowed=!e.button().disabled;e.button().click();e.button().click();await pause();checks.evidenceRepeatedClickOnePost=e.posts===1;
    checks.evidenceExactRequest=e.writes[0]?.expectedSourceVersion===2&&e.writes[0]?.expectedRevision===1&&e.writes[0]?.retry===true&&typeof e.writes[0]?.operationId==='string';
    e.button().click();await pause();e.button().click();await pause();checks.evidenceOldFailedReadsOnly=e.posts===1&&e.gets===2;
    e.current={...bundle(),jobs:[oldJob,{...oldJob,id:'foreign-job',sourceVersion:3}]};e.button().click();await pause();checks.evidenceForeignVersionCannotResolve=e.posts===1&&e.button().textContent==='核对分类状态';
    e.current={...bundle(),status:'queued',jobs:[oldJob,{...oldJob,id:'new-job',status:'queued',retryOf:'old-job'}]};e.button().click();await pause();checks.evidenceNewJobResolvedWithoutPost=e.posts===1&&e.button().disabled;e.component.destroy();
    for(const [key,initial]of [['evidenceBundleFalse',{...bundle(),retryAllowed:false}],['evidenceJobFalse',{...bundle(),jobs:[{...oldJob,retryAllowed:false}]}],['evidenceStaleJob',{...bundle(),jobs:[{...oldJob,sourceVersion:1}]}]]){e=evidenceFixture(initial);checks[key]=e.button().disabled;e.button().click();await pause();checks[key]=checks[key]&&e.posts===0;e.component.destroy();}
    e=evidenceFixture();e.mode='accepted';e.failRefresh=true;e.button().click();await pause();checks.evidenceConfirmedRefreshFailure=e.posts===1&&e.button().textContent==='核对分类状态';e.failRefresh=false;e.button().click();await pause();checks.evidenceConfirmedThenReadOnly=e.posts===1&&e.gets===1&&e.button().disabled;e.component.destroy();
    e=evidenceFixture({...bundle(),status:'unknown',jobs:[{...oldJob,status:'outcome_unknown'}]});e.button().click();await pause();checks.evidenceUnknownReadOnly=e.posts===0&&e.gets===1;e.component.destroy();
    const makeInterview=()=>{
      const turn={id:'turn-a',version:2,identityVersion:1,identity:null,effectiveText:text,source:{materialId:'turn-a',version:2,text,sha256:sha},firstFinal:{text},manualOriginal:null,chunkIds:[],history:[],classificationStatus:'failed',evidence:{revision:0,current:null,history:[]}};
      const binding=canonical({textVersion:2,identityVersion:1,contextTurns:[],sourceSha256:sha});
      return {id:'interview-a',classId:'class-a',authorId:member.id,createdAt:'2026-10-15T00:00:00Z',state:'completed',durationMs:0,completeAudio:false,segments:[],chunks:[],outline:[],turns:[turn],classifierAvailable:true,advisorAvailable:true,
        classificationJobs:[{id:'classify-old',classId:'class-a',interviewId:'interview-a',turnId:'turn-a',binding,status:'failed'}],followup:{status:'failed',binding:'follow-binding',current:null,history:[],jobs:[{id:'follow-old',classId:'class-a',interviewId:'interview-a',binding:'follow-binding',status:'failed'}]}};
    };
    async function interviewFixture(initial=makeInterview()){
      let current=initial,mode='lost',failList=false,posts=0,gets=0,writes=[];
      const component=createOnlineInterviews({member,scroller,request:async(path,options)=>{
        if(options?.method==='POST'){
          posts++;writes.push(structuredClone(options.body));if(mode==='lost')throw Object.assign(Error('lost'),{uncertain:true});
          const follow=options.body.action==='followup',jobs=follow?current.followup.jobs:current.classificationJobs,job={...jobs.at(-1),id:follow?'follow-new':'classify-new',status:'queued'};jobs.push(job);if(follow)current.followup.status='queued';else current.turns[0].classificationStatus='queued';return {schema:'kdl.interview.v1',interview:structuredClone(current)};
        }
        gets++;if(!path.includes('interviewId=')&&failList)throw Error('list failed');return path.includes('interviewId=')?{schema:'kdl.interview.v1',interview:structuredClone(current)}:{schema:'kdl.interview.v1',interviews:[structuredClone(current)],profiles:[],outline:{version:0,questions:[]}};
      }});document.body.append(component.element);await component.activate(classroom);component.open(current.id);await pause();
      const by=id=>component.element.querySelector('[data-testid="'+id+'"]');return {component,by,get posts(){return posts;},get gets(){return gets;},get writes(){return writes;},get current(){return current;},set mode(value){mode=value;},set failList(value){failList=value;},close(){component.destroy();component.element.remove();}};
    }
    for(const action of ['followup','classify']){
      const retry=action==='followup'?'online-interview-followup-retry':'online-interview-derived-retry-turn-a',refresh=action==='followup'?'online-interview-followup-refresh':'online-interview-derived-refresh-turn-a';
      let i=await interviewFixture();checks[action+'LegacyAllowed']=!!i.by(retry);const oldButton=i.by(retry);oldButton.click();oldButton.click();await pause();checks[action+'OneExplicitPost']=i.posts===1&&i.writes[0]?.schema==='kdl.interview.v1'&&i.writes[0]?.action===action&&i.writes[0]?.payload.retry===true;
      oldButton.click();await pause();i.by(refresh).click();await pause();checks[action+'UnknownOldFailedReadOnly']=i.posts===1&&!i.by(retry);
      const jobs=action==='followup'?i.current.followup.jobs:i.current.classificationJobs;jobs.push({...jobs[0],id:'wrong-binding',binding:'foreign-binding'});i.by(refresh).click();await pause();checks[action+'WrongBindingCannotResolve']=i.posts===1&&!i.by(retry);
      jobs.push({...jobs[0],id:action+'-new',status:'queued'});if(action==='followup')i.current.followup.status='queued';else i.current.turns[0].classificationStatus='queued';i.by(refresh).click();await pause();checks[action+'QueuedNewJobReadOnly']=i.posts===1&&!i.by(retry);i.close();
      for(const field of ['view','job']){const value=makeInterview();if(field==='view'){if(action==='followup')value.followup.retryAllowed=false;else value.turns[0].retryAllowed=false;}else(action==='followup'?value.followup.jobs:value.classificationJobs)[0].retryAllowed=false;i=await interviewFixture(value);checks[action+'False_'+field]=!i.by(retry)&&i.posts===0;i.close();}
      i=await interviewFixture();i.mode='accepted';i.failList=true;i.by(retry).click();await pause();checks[action+'ConfirmedRefreshFailure']=i.posts===1&&!i.by(retry);i.failList=false;i.by(refresh).click();await pause();checks[action+'ConfirmedThenReadOnly']=i.posts===1&&!i.by(retry);i.close();
    }
    scroller.remove();return checks;
  },origin);
  for(const [name,pass]of Object.entries(legacy))assert.equal(pass,true,name);t.diagnostic('Legacy paid-task UI: '+JSON.stringify(legacy));
});
