import test from 'node:test';
import assert from 'node:assert/strict';
import { createOnlineObservationBridge } from '../frontend-pilot/src/services/online-observation-controller.ts';
const copy = value => structuredClone(value), turn = () => new Promise(resolve => setTimeout(resolve, 0));
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
async function until(check) { for (let i = 0; i < 200; i++) { if (check()) return; await turn(); } throw Error('fictional lifecycle did not settle'); }
function environment() {
  const original = new Map(['window','document','localStorage','AudioContext'].map(key => [key,Object.getOwnPropertyDescriptor(globalThis,key)]));
  const values = new Map(), listeners = new Map(), target = new EventTarget();
  const window = { addEventListener(type, fn) { target.addEventListener(type,fn); const set=listeners.get(type)??new Set();set.add(fn);listeners.set(type,set); },removeEventListener(type,fn) {target.removeEventListener(type,fn);listeners.get(type)?.delete(fn);} };
  Object.defineProperties(globalThis,{window:{configurable:true,value:window},document:{configurable:true,value:{hidden:false}},localStorage:{configurable:true,value:{getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,String(value)),removeItem:key=>values.delete(key)}}});
  return {values,listeners,restore(){for(const [key,descriptor]of original){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];}}};
}
function fixture() {
  const env=environment(),events=[],commands=[],views=[],gates=new Map(),id=crypto.randomUUID();
  let actor={id:'actor-'+id,displayName:'虚构观察员',role:'observer'},csrf='original-memory-token',current=true,sourceExists=true,failFinish=null;
  const classroom={id:'class-'+id,title:'虚构课堂',status:'open',visibility:'private',plannedStartAt:'2026-10-17',plannedEndAt:'2026-10-17',students:[{id:'student-a',name:'虚构蓝3',number:'03'}],members:[{memberId:actor.id,stage:'P2',observation:{state:'observing',startedAt:'2026-10-17'}}],assignments:[{memberId:actor.id,studentId:'student-a'}],indicatorIds:['T01'],handoffs:[],captureLeases:[]};
  const saved={},state={captureOwned:true,sourceRecoveryNeeded:false,preparationBlocked:false,recoveryNeeded:false,recordingBlocked:false,pending:[],message:''};
  let portals=0,runtimeCount=0,storeCount=0,derivedCount=0,rawBeginCount=0;
  async function checkpoint(name) {events.push(name);const gate=gates.get(name);if(gate){gate.entered.resolve();await gate.work.promise;}}
  const rawCapture={prepare:async()=>checkpoint('raw-prepare'),begin:async()=>{rawBeginCount++;await checkpoint('raw-begin');return{draftId:'original-draft',attemptId:'original-attempt'};},finish:async()=>checkpoint('raw-finish'),cancel:async()=>checkpoint('raw-cancel'),interrupt:async()=>checkpoint('raw-interrupt')};
  const controller={snapshot:()=>({ended:false,records:[],sourceRecords:[],subjects:[],guidanceState:{},coverage:{},guidanceAvailable:false,role:'observer'}),subscribe(fn){fn(this.snapshot());return()=>events.push('controller-unsubscribe');},observation:{snapshot:()=>copy(state),capture:rawCapture,subscribe(fn){fn(copy(state));return()=>events.push('observation-unsubscribe');}},exportController:{idle:async()=>checkpoint('export-idle'),drain:async()=>checkpoint('export-drain'),recover:async()=>checkpoint('export-recover')},destroy(){events.push('controller-destroy');}};
  const sharing={scope:'local_saved_materials',known:true,busy:false,stopped:false,totalCount:0,pendingCount:0,syncedCount:0,waitingTranscriptCount:0,awaitingLocalCount:0,error:'',issues:[],lastSyncedAt:null};
  const services={
    async openPortalStore(){const n=++portals;await checkpoint('portal-open-'+n);return{read:async()=>{await checkpoint('portal-read-'+n);return copy(saved);},save:async value=>{await checkpoint('portal-save-'+n);Object.assign(saved,copy(value));},close(){events.push('portal-close-'+n);}};},
    async openRuntime(){const n=++runtimeCount;await checkpoint('runtime-open-'+n);return{data:{readMetadata:async()=>{await checkpoint('source-read');if(!sourceExists)throw Object.assign(Error('missing'),{code:'SESSION_NOT_FOUND'});return{session:{sessionStatus:'observing',activeCapture:{draftId:'original-draft',attemptId:'original-attempt'}}};},create:async()=>{sourceExists=true;await checkpoint('source-create');},execute:async()=>checkpoint('source-command')},tasks:{},ledgerExports:{},close:async()=>checkpoint('runtime-close-'+n),idle:async()=>{}};},
    async openStore(){const n=++storeCount;await checkpoint('store-open-'+n);return{close(){events.push('store-close-'+n);}};},
    async openDerivedStore(){const n=++derivedCount;await checkpoint('derived-open-'+n);return{close(){events.push('derived-close-'+n);}};},
    createMicrophone(){events.push('microphone-create');return{release(){events.push('microphone-release');},refreshReadiness(){events.push('microphone-readiness');}};},
    async createClassroomController(){await checkpoint('controller-create');return controller;},
    createAudioExportService:()=>({}),createExportConfirmationService:()=>({}),createAudioCleanupService:()=>({}),
    createOnlineMaterialSync(options){events.push('material-sync-create');return{snapshot:()=>copy(sharing),async flush(){await checkpoint('material-sync-flush');return copy(sharing);},stop(){events.push('material-sync-stop');},options};},
    createOnlineInterviewSync(){events.push('interview-sync-create');return{stop(){events.push('interview-sync-stop');},getOutline:()=>[],beforeRecord:async()=>checkpoint('interview-before'),afterRecord:async()=>checkpoint('interview-after'),flush:async()=>{},readDerived:async()=>{},derive:async()=>{},followup:async()=>{}};},
    async openInterviewStore(){await checkpoint('inventory-open');return{list:async()=>{await checkpoint('inventory-list');return[];},close(){events.push('inventory-close');}};},interviewSyncPending:()=>false,
    acquireSound:async()=>{await checkpoint('sound-acquire');return{release:async()=>checkpoint('sound-release')};},
  };
  const controls={getMember:()=>actor,getCsrfToken:()=>csrf,isCurrent:()=>current,memberName:()=> '虚构观察员',async getClass(){await checkpoint('class-read');return copy(classroom);},async refresh(){},async onReturn(){events.push('returned');},onBeforeReturn(){events.push('before-return');},
    async command(name,body,options){commands.push({name,body:copy(body),options:copy(options)});await checkpoint('command-'+name);
      if(name==='beginCapture')classroom.captureLeases.push({memberId:actor.id,captureId:body.captureId,deviceId:body.deviceId,active:true});
      if(name==='finishCapture'){if(failFinish){const error=failFinish;failFinish=null;throw error;}const lease=classroom.captureLeases.find(row=>row.captureId===body.captureId);if(lease)lease.active=false;}
      return{};
    }};
  const bridge=createOnlineObservationBridge({services,onView:value=>{views.push(value);events.push(value?'view-open':'view-close');},onState:()=>events.push('state')});
  return{env,events,commands,views,bridge,services,controls,classroom,state,controller,get model(){return views.findLast(Boolean);},get rawBeginCount(){return rawBeginCount;},set current(value){current=value;},set csrf(value){csrf=value;},set actor(value){actor=value;},set failFinish(value){failFinish=value;},
    pause(name){const gate={entered:deferred(),work:deferred()};gates.set(name,gate);return{entered:gate.entered.promise,resolve:gate.work.resolve,reject:gate.work.reject};},
    async open(){await bridge.open(classroom,controls);return this.model;},async cleanup(){bridge.destroy();for(const gate of gates.values())gate.work.resolve();await turn();await turn();env.restore();}};
}
test('admission uses the exact known assignment revision without an extra classroom request; recording waits for the server', async () => {
  const f=fixture();
  f.controls.captureClass=()=>({classroom:copy(f.classroom), revision:42});
  try {
    const model=await f.open(), priorReads=f.events.filter(e=>e==='class-read').length;
    const gate=f.pause('command-beginCapture'), start=model.controller.observation.capture.begin(); await gate.entered;
    assert.equal(f.rawBeginCount,0);
    assert.equal(f.events.filter(e=>e==='class-read').length,priorReads);
    assert.equal(f.commands.find(row=>row.name==='beginCapture').options.captureRevision,42);
    gate.resolve(); await start;
    assert.equal(f.rawBeginCount,1); await model.controller.observation.capture.cancel();
  } finally { await f.cleanup(); }
});

for(const boundary of ['portal-open-1','runtime-open-1','store-open-1','derived-open-1','controller-create','portal-open-2']) {
  test('destroy while '+boundary+' awaits closes late resources and never publishes a Vue workspace',async()=>{
    const f=fixture(),gate=f.pause(boundary);try{const work=f.bridge.open(f.classroom,f.controls);await gate.entered;f.bridge.destroy();gate.resolve();await assert.rejects(work,{name:'AbortError'});
      assert.equal(f.views.some(Boolean),false);assert.equal(f.env.listeners.get('online')?.size??0,0);
      for(const [prefix,close]of [['portal-open-','portal-close-'],['runtime-open-','runtime-close-'],['store-open-','store-close-'],['derived-open-','derived-close-']])for(const name of f.events.filter(value=>value.startsWith(prefix))){const n=name.slice(prefix.length);assert.equal(f.events.filter(value=>value===close+n).length,1,'late '+name+' closes exactly once');}
      if(f.events.includes('controller-destroy'))assert.ok(f.events.indexOf('export-drain')<f.events.indexOf('store-close-1'));
    }finally{await f.cleanup();}
  });
}
test('a recovered presence report clears its notice without hiding a separate capture failure', async () => {
  const f = fixture(); const original = f.controls.command; let offline = true;
  f.controls.command = async (...args) => { if (args[0] === 'reportPresence' && offline) throw Error('fictional presence lost'); return original(...args); };
  try {
    const model = await f.open(); assert.equal(model.snapshot().notice, 'fictional presence lost');
    offline = false; await model.sync(); assert.equal(model.snapshot().showNotice, false);
    const gate = f.pause('raw-begin'); const recording = model.controller.observation.capture.begin(), rejected = assert.rejects(recording, /fictional microphone failure/);
    await gate.entered; gate.reject(Error('fictional microphone failure')); await rejected;
    await model.sync(); assert.equal(model.snapshot().notice, 'fictional microphone failure');
  } finally { await f.cleanup(); }
});
test('same bridge rejects concurrent opening and rejects reopening after permanent destroy',async()=>{
  const f=fixture(),gate=f.pause('runtime-open-1');try{const first=f.bridge.open(f.classroom,f.controls);await gate.entered;await assert.rejects(f.bridge.open(f.classroom,f.controls),/正在进入/);f.bridge.destroy();gate.resolve();await assert.rejects(first);await assert.rejects(f.bridge.open(f.classroom,f.controls),{name:'AbortError'});assert.equal(f.events.filter(value=>value==='runtime-open-1').length,1);}finally{await f.cleanup();}
});
test('scope invalidated during final report disposes the handed-over owner and allows explicit entry again',async()=>{
  const f=fixture(),gate=f.pause('command-reportPresence');try{const opening=f.bridge.open(f.classroom,f.controls);await gate.entered;f.csrf='replacement-memory-token';gate.resolve();await assert.rejects(opening,{name:'AbortError'});await until(()=>f.events.includes('runtime-close-1'));
    assert.equal(f.views.at(-1),null);assert.equal(f.env.listeners.get('online')?.size??0,0);
    await f.bridge.open(f.classroom,f.controls);assert.equal(f.views.filter(Boolean).length,2);
  }finally{await f.cleanup();}
});
test('destroy drains captured tail before destroying controller or closing owned repositories',async()=>{
  const f=fixture();try{await f.open();const tail=f.pause('raw-interrupt'),drain=f.pause('export-drain');f.bridge.destroy();await tail.entered;assert.equal(f.events.includes('controller-destroy'),false);assert.equal(f.events.includes('runtime-close-1'),false);
    tail.resolve();await drain.entered;assert.equal(f.events.includes('runtime-close-1'),false);drain.resolve();await until(()=>f.events.includes('runtime-close-1'));
    assert.ok(f.events.indexOf('controller-destroy')>f.events.indexOf('export-drain'));assert.ok(f.events.indexOf('runtime-close-1')>f.events.indexOf('material-sync-stop'));
    assert.equal(f.env.listeners.get('online')?.size??0,0);
  }finally{await f.cleanup();}
});
test('failed entry still drains recovered work when interrupt rejects before controller teardown',async()=>{
  const f=fixture(),lateOpen=f.pause('portal-open-2'),interrupt=f.pause('raw-interrupt'),drain=f.pause('export-drain');
  try{
    const outcome=f.bridge.open(f.classroom,f.controls).then(()=>null,error=>error);await lateOpen.entered;
    assert.equal(f.events.includes('controller-create'),true);lateOpen.reject(Error('fictional open failed after controller creation'));
    await interrupt.entered;interrupt.reject(Error('fictional storage failure during interruption'));
    await until(()=>f.events.includes('export-drain')||f.events.includes('controller-destroy'));
    assert.equal(f.events.includes('export-drain'),true,'an interruption error must not bypass the admitted task drain');
    assert.equal(f.events.includes('controller-destroy'),false);assert.equal(f.events.includes('runtime-close-1'),false);
    drain.resolve();const failure=await outcome;assert.match(failure.message,/open failed after controller/);
    assert.ok(f.events.indexOf('controller-destroy')>f.events.indexOf('export-drain'));
    assert.ok(f.events.indexOf('runtime-close-1')>f.events.indexOf('controller-destroy'));
    assert.equal(f.views.some(Boolean),false);
  }finally{await f.cleanup();}
});
test('a second bridge for the same local session waits for original drain before opening another runtime',async()=>{
  const f=fixture();let second;try{await f.open();const tail=f.pause('raw-interrupt');f.bridge.destroy();await tail.entered;
    second=createOnlineObservationBridge({services:f.services});const next=second.open(f.classroom,f.controls);await turn();assert.equal(f.events.includes('runtime-open-2'),false);tail.resolve();await next;assert.ok(f.events.indexOf('runtime-open-2')>f.events.indexOf('runtime-close-1'));
  }finally{second?.destroy();await f.cleanup();}
});
test('interview admission returns while the presence inventory is still pending',async()=>{
  const f=fixture();
  try {
    const model=await f.open(),inventory=f.pause('inventory-list'),priorReads=f.events.filter(e=>e==='class-read').length;
    let admitted=false;
    const start=model.interview.beforeRecord({id:'interview-fixture'},'segment-fixture',{}).then(()=>{admitted=true;});
    await inventory.entered;
    await turn();
    assert.equal(admitted,true,'slow inventory must not delay admitted audio capture');
    assert.equal(f.events.filter(e=>e==='class-read').length,priorReads+1,'unversioned hosts still refresh the classroom');
    assert.equal(f.commands.filter(command=>command.name==='beginCapture').length,1);
    inventory.resolve();
    await start;
    await until(()=>f.commands.some(command=>command.name==='reportPresence'&&command.body.recording));
  } finally { await f.cleanup(); }
});
test('stale interview assignment revision is rejected before session admission and microphone access', async () => {
  const f = fixture();
  f.controls.captureClass = () => ({ classroom: copy(f.classroom), revision: 23 });
  try {
    const model = await f.open(), priorReads = f.events.filter(e => e === 'class-read').length;
    const gate = f.pause('command-beginCapture'), source = { id: 'interview-fixture' };
    let microphone = false;
    const start = model.interview.beforeRecord(source, 'segment-fixture', { get: async () => source })
      .then(() => { microphone = true; });
    await gate.entered;
    assert.equal(f.events.filter(e => e === 'class-read').length, priorReads);
    assert.equal(f.commands.find(command => command.name === 'beginCapture').options.captureRevision, 23);
    gate.reject(Object.assign(Error('fictional stale revision'), { status:409, dispatched:true, uncertain:false }));
    await assert.rejects(start, /stale revision/);
    assert.equal(f.events.includes('interview-before'), false);
    assert.equal(microphone, false);
    assert.equal(f.commands.filter(command => command.name === 'beginCapture').length, 1);
    assert.equal(f.commands.some(command => command.name === 'finishCapture'), false);
  } finally { await f.cleanup(); }
});
test('cancel during admission never opens the microphone and finishes only the originally reserved lease',async()=>{
  const f=fixture();try{const model=await f.open(),admission=f.pause('command-beginCapture');const start=model.controller.observation.capture.begin();await admission.entered;const cancel=model.controller.observation.capture.cancel();admission.resolve();await assert.rejects(start,/取消/);await cancel;
    assert.equal(f.rawBeginCount,0);const begin=f.commands.filter(row=>row.name==='beginCapture'),finish=f.commands.filter(row=>row.name==='finishCapture');assert.equal(begin.length,1);assert.equal(finish.length,1);assert.equal(begin[0].body.captureId,finish[0].body.captureId);assert.equal(model.snapshot().recovery,false);
  }finally{await f.cleanup();}
});
test('known finish rejection preserves original lease; only explicit recovery replaces the rejected operation ID',async()=>{
  const f=fixture();try{const model=await f.open();await model.controller.observation.capture.begin();f.failFinish=Object.assign(Error('fictional finish refused'),{status:409,dispatched:true,uncertain:false});await assert.rejects(model.controller.observation.capture.finish(),/refused/);
    const original=f.commands.find(row=>row.name==='finishCapture');assert.equal(model.snapshot().recovery,true);await assert.rejects(model.controller.observation.capture.interrupt(),{code:'CAPTURE_FINISH_REFUSED'});
    assert.equal(f.commands.filter(row=>row.name==='finishCapture').length,1);await model.recover();const finishes=f.commands.filter(row=>row.name==='finishCapture');assert.equal(finishes.length,2);assert.notEqual(finishes[1].options.operationId,original.options.operationId);assert.deepEqual(finishes[1].body,original.body);assert.equal(model.snapshot().recovery,false);
  }finally{await f.cleanup();}
});
test('unknown finish result keeps the same operation identity on explicit recovery',async()=>{
  const f=fixture();try{const model=await f.open();await model.controller.observation.capture.begin();f.failFinish=Object.assign(Error('fictional receipt unknown'),{status:0,dispatched:true,uncertain:true});await assert.rejects(model.controller.observation.capture.finish());const original=f.commands.find(row=>row.name==='finishCapture');await model.recover();const finishes=f.commands.filter(row=>row.name==='finishCapture');assert.equal(finishes.length,2);assert.deepEqual(finishes[1],original);assert.equal(model.snapshot().recovery,false);
  }finally{await f.cleanup();}
});
test('permissions invalidated while sound acquisition awaits release the late device lease without an AudioContext',async()=>{
  const f=fixture();let contexts=0;Object.defineProperty(globalThis,'AudioContext',{configurable:true,value:class{constructor(){contexts++;}}});try{const model=await f.open(),gate=f.pause('sound-acquire');model.notify();await gate.entered;f.bridge.destroy();gate.resolve();await until(()=>f.events.includes('sound-release'));assert.equal(contexts,0);}finally{await f.cleanup();}
});
