import { openPortalRepository as openFusionPortalStore } from './services/portal-repository.ts';
import { createFusionLiveController } from './services/classroom-controller.ts';
import { collectionRecordingServices } from './services/collection-runtime.ts';
import { createAudioExportService } from './services/audio-export.ts';
import { createExportConfirmationService } from './services/export-confirmation.ts';
import { createAudioCleanupService } from './services/audio-cleanup.ts';
import { createDurableFusionApi } from './services/fusion-commands.ts';
import { closeCollectionClass } from './services/close-classroom.ts';
import { openDerivedRepository as openFusionStore } from './services/derived-repository.ts';
import { openGuidanceRepository as openGuidanceStore } from './services/guidance-repository.ts';
import { createFusionSync } from './services/fusion-sync.ts';
import { digest } from '../../data/value.mjs';
import { localMetadata } from './local-contracts.ts';
import type { LocalClass, LocalController, LocalMetadata } from './local-contracts.ts';
export type LocalClassStatus = 'draft' | 'ongoing' | 'ended';
export interface LocalClassroomEngine {
  metadata:LocalMetadata;statuses:Record<string,LocalClassStatus>;notice:string;
  openController(c:LocalClass):Promise<LocalController>;createController(c:LocalClass):Promise<LocalController>;
  persist(value:LocalMetadata):Promise<void>;prepareMicrophone():Promise<unknown>;suspend():void;refreshReadiness():void;destroy():void;
}
/** Service adapter only. Vue owns preparation, observation, review and navigation. */
export async function openLocalClassroomEngine(options:{memberId:string;memberRole?:string;classId:string;valid():boolean;onSaved():void}):Promise<LocalClassroomEngine> {
  let csrf='',disposed=false;
  const api=createDurableFusionApi({actorId:options.memberId,role:options.memberRole??'member',csrfToken:()=>csrf,isCurrent:()=>!disposed&&options.valid()}),microphone=collectionRecordingServices.createMicrophone(),metadata=await openFusionPortalStore(options.memberId);
  const controls=new Map<string,Promise<LocalController>>(),live=new Set<Awaited<ReturnType<typeof createFusionLiveController>>>(),connections:{close():void}[]=[];
  let closeRuntime:()=>Promise<void>=async()=>{};
  async function settleControl(control:Awaited<ReturnType<typeof createFusionLiveController>>) {
    try { await Promise.resolve(control.observation.capture.interrupt()).catch(()=>{}); await control.exportController.drain(); } finally { control.destroy(); }
  }
  function settleOwned() { const pending=[...controls.values()]; for(const control of live)void Promise.resolve(control.observation.capture.interrupt()).catch(()=>{});
    return Promise.allSettled(pending).then(()=>Promise.allSettled([...live].map(settleControl))).finally(async()=>{live.clear();controls.clear();microphone.release();for(const connection of connections)connection.close();await closeRuntime();});
  }
  const valid=()=>{if(disposed||!options.valid())throw Error('当前账号或课堂已变化，请返回重新进入。');};
  try {
    const saved=localMetadata(await metadata.read(),options.memberId);valid();
    if(!saved.classes.some(c=>c.id===options.classId))throw Error('本地课堂已变化，请刷新工作台。');
    const runtime=await collectionRecordingServices.openRuntime();closeRuntime=()=>runtime.close();
    const derived=await openFusionStore();
    connections.push(derived);
    const guidanceStore=await openGuidanceStore(options.memberId).catch(()=>null);if(guidanceStore)connections.push(guidanceStore);
    const store=await collectionRecordingServices.openStore();connections.push(store);valid();
    const exportServices={ledger:runtime.ledgerExports,audio:createAudioExportService(store),confirm:createExportConfirmationService(store),cleanup:createAudioCleanupService(store)};
    const statuses:Record<string,LocalClassStatus>={};
    for(const c of saved.classes){
      try{const s=await runtime.data.readMetadata(c.id);statuses[c.id]=s.session.sessionStatus==='ended'?'ended':s.session.sessionStatus==='observing'?'ongoing':'draft';}
      catch(e){if(!(e instanceof Error&&'code'in e&&e.code==='SESSION_NOT_FOUND'))throw e;statuses[c.id]='draft';}
    }
    const ownClass=(c:LocalClass)=>{valid();if(c.observer!==options.memberId||!saved.classes.some(row=>row.id===c.id))throw Error('本地课堂来源已变化，请返回核对。');};
    function openController(c:LocalClass):Promise<LocalController>{
      ownClass(c);const existing=controls.get(c.id);if(existing)return existing;
      const pending=createFusionLiveController({classroom:c,runtime,exportServices,microphone,api,derived,guidanceStore:guidanceStore??undefined,
        createCaptureController:collectionRecordingServices.createCaptureController,createTranscriptionCoordinator:collectionRecordingServices.createTranscriptionCoordinator,createTranscriptionClient:collectionRecordingServices.createTranscriptionClient,captureScope:{ownerId:options.memberId,classId:c.id,sessionId:c.id},
        createExportController:collectionRecordingServices.createExportController,createSync:createFusionSync,isCurrent:()=>!disposed&&options.valid(),closeClass:input=>closeCollectionClass({...input,memberRole:options.memberRole}),
        async endSession(){valid();const before=await runtime.data.readMetadata(c.id);if(before.session.sessionStatus!=='ended')await runtime.data.execute(c.id,{type:'end',operationId:c.id+'-end'});return(await runtime.data.readMetadata(c.id)).session.sessionStatus==='ended';}
      }).then(async control=>{try{valid();}catch(e){await settleControl(control);throw e;}live.add(control);return control;}).catch(e=>{controls.delete(c.id);throw e;});
      controls.set(c.id,pending);return pending;
    }
    async function createController(c:LocalClass){
      ownClass(c);const [session,config]=await Promise.all([api.session(),api.config()]);valid();if(session.memberId!==options.memberId)throw Error('登录账号已变化，请刷新后继续。');csrf=session.csrfToken;
      await runtime.data.create(c.id,{observer:options.memberId,observationTarget:c.selected.join('、')},c.id+'-create');
      if((await runtime.data.readMetadata(c.id)).session.sessionStatus==='not_started')await runtime.data.execute(c.id,{type:'start',operationId:c.id+'-start'});
      if(!await derived.readBinding(c.id)){
        const subjectIds=await Promise.all(c.selected.map(async name=>'sub-'+(await digest(new TextEncoder().encode(name.trim()))).value.slice(0,32)));
        const binding=await api.createClass({localSessionId:c.id,context:{subject_ids:subjectIds,boundary_status:c.selected.length===1?'clear':'unclear'},ruleHash:config.ruleHash});
        await createFusionSync({observation:runtime.data,derived,transport:api,isCurrent:()=>!disposed&&options.valid()}).enable(binding);
      }
      valid();return openController(c);
    }
    const [session,config]=await Promise.all([api.session().catch(()=>null),api.config().catch(()=>null)]);valid();if(session&&session.memberId!==options.memberId)throw Error('登录账号已变化，请返回重新进入。');if(session)csrf=session.csrfToken;
    return{metadata:saved,statuses,notice:config?'':'本地分析连接未就绪，本机已有材料保留。',openController,createController,
      async persist(value){valid();localMetadata(value,options.memberId);await metadata.save(value);valid();saved.candidates=value.candidates;saved.classes=value.classes;saved.candidateTones=value.candidateTones;options.onSaved();},
      prepareMicrophone:()=>microphone.prepare(),suspend(){void Promise.allSettled([...live].flatMap(c=>[Promise.resolve(c.observation.capture.interrupt()),c.exportController.idle()])).finally(()=>microphone.release());},refreshReadiness(){microphone.refreshReadiness();},
      destroy(){if(disposed)return;disposed=true;void settleOwned().catch(()=>{});metadata.close();}};
  }catch(e){disposed=true;void settleOwned().catch(()=>{});metadata.close();throw e;}
}
