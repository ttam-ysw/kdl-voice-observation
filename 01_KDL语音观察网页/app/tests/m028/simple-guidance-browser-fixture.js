import { openFusionClassSettings } from './fusion-class-settings.js';
// Isolated fictional integration; never imported by the product entry.
import { harness } from './tests/m010/scenarios.mjs';
import { openObservationStore } from './data/indexeddb-store.mjs';
import { openTaskStore } from './transcription/task-store.mjs';
import { openFusionStore } from './fusion/derived-store.mjs';
import { openGuidanceStore } from './fusion/guidance-store.mjs';
import { createFusionSync } from './fusion/sync-coordinator.mjs';
import { createFusionApi } from './fusion/api-client.mjs';
import { digest } from './data/value.mjs';
import { createFusionLiveController } from './fusion-live-controller.js';
import { createFusionCardPortal } from './fusion-card-portal.js';
import { installFusionTouch } from './fusion-touch.js';
import { openFusionRecordDetail } from './fusion-record-detail.js';
import { reviewWorkbook, reviewTables } from './fusion/review-export.mjs';
installFusionTouch();
const store=await openObservationStore(),tasks=await openTaskStore(),derived=await openFusionStore();
const guidanceStore=await openGuidanceStore('fixture');
const h=harness(store,'coverage-fictional'),names=['7','12'];
const api=createFusionApi({csrfToken:()=> 'fixture'}),config=await api.config();
const subjects=await Promise.all(names.map(async name=>({name,id:'sub-'+(await digest(new TextEncoder().encode(name))).value.slice(0,32)})));
let binding=await derived.readBinding(h.sid);
const sync=createFusionSync({observation:h.service,derived,transport:api});
if(!binding){
  await h.start();
  binding=await api.createClass({localSessionId:h.sid,context:{subject_ids:subjects.map(s=>s.id),boundary_status:'unclear'},ruleHash:config.ruleHash});
  await sync.enable(binding);
  for(const text of ['7号和12号都在传球练习中主动提醒同伴接球。','7号完成传球，12号主动接应。','完成了传球�','在3对3比赛中，7号主动提醒同伴接球。','17号主动提醒同伴接球。']){
    const capture=await h.begin();await h.command('captureUnavailable',{...capture,endReason:'start_failed'});
    await h.command('manualText',{...capture,text,confirmed:true});
  }
}
const classroom={id:h.sid,title:'虚构课堂 · 观察提醒',selected:names,observer:'fixture'};
const control=await createFusionLiveController({classroom,runtime:{data:h.service,tasks},exportServices:{},
  microphone:{isPrepared:()=>false,release(){}},api,derived,guidanceStore,endSession:async()=>false});
const portal=createFusionCardPortal({account:'fixture',candidateRoster:names,classes:[{...classroom,controller:control,createdAt:'2026-10-03T03:00:00Z'},
  {id:'old-class',title:'旧课堂',selected:[],createdAt:'2026-10-01T03:00:00Z'},
  {id:'middle-class',title:'中间课堂',selected:[],createdAt:'2026-10-02T03:00:00Z'}],
  noticeText:'虚构测试',persist:async()=>{},openController:async()=>control,createController:async()=>control,onSettings:(controller,trigger,host,onClose,appendExtras)=>openFusionClassSettings({controller,trigger,host,onClose,appendExtras})});
window.fixture={portal,control,api,binding,subjects,guidanceStore,read:()=>h.service.read(h.sid),tables:()=>reviewTables(control.snapshot()),
  workbook:()=>Array.from(reviewWorkbook(control.snapshot())),
  open(id){openFusionRecordDetail({controller:control,id,trigger:document.querySelector('[data-action="continue"]'),shell:document.querySelector('.phone-shell')});}};
window.fixtureReady=true;
window.addEventListener('pagehide',()=>{portal.destroy();store.close();tasks.close();derived.close();guidanceStore.close();});
