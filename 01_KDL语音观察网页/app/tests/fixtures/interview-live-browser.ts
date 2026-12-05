import { openInterviewRepository } from '../../frontend-pilot/src/services/interview-repository.ts';
import { createInterviewRecorder } from '../../frontend-pilot/src/services/interview-recorder.ts';
import { createInterviewTranscription } from '../../frontend-pilot/src/services/interview-transcription.ts';
import { openInterviewPcmTap } from '../../frontend-pilot/src/services/interview-pcm.ts';
import { createOnlineInterviewSync } from '../../frontend-pilot/src/services/interview-sync.ts';
import { createInterviewSession, interviewHash } from '../../fusion/interview-session.mjs';
import { createExtendedBrowserBackup, verifyPrivateBrowserBackup, decodePrivateValue } from '../../frontend-pilot/src/services/legacy-browser-storage.ts';
import { createApp, h, shallowRef } from 'vue';
import InterviewTranscript from '../../frontend-pilot/src/components/InterviewTranscript.vue';
import KdlAssistantFigure from '../../frontend-pilot/src/components/KdlAssistantFigure.vue';
import KdlDialogHost from '../../frontend-pilot/src/ui/components/KdlDialogHost.vue';
import type { InterviewTurn } from '../../frontend-pilot/src/services/interview-types.ts';
import type { FullInterview } from '../../frontend-pilot/src/interview-types.ts';
import { guidanceCatalog } from '../../fusion/guidance-catalog.mjs';
import '../../frontend-pilot/src/ui/tokens.css';
const config = await (await fetch('/fixture-config.json')).json();
const store = await openInterviewRepository({ scope:'alice' });
let current = await store.get('interview-browser-live');
if(!current) { current = createInterviewSession({ id:'interview-browser-live',classId:config.classId,observerId:'alice' });await store.saveSession(current,{expectedRevision:0}); }
const shown = shallowRef(current), listening = shallowRef(false), inspected = shallowRef(''), derivedView = shallowRef<FullInterview|null>(null);let inspectCount=0;
async function present(){shown.value=(await store.get(current!.id))!;}
const live = createInterviewTranscription({ store,sessionId:current.id,pollMs:10,pollLimit:300,changed:()=>{void present();} });
let released = false, micRequests = 0;
const recorder = createInterviewRecorder({ store,sessionId:current.id,
  getUserMedia:async constraints=>{micRequests++;return navigator.mediaDevices.getUserMedia(constraints);},
  onStream:async({stream,segmentId,startMs})=>{const tap=await openInterviewPcmTap(stream,piece=>{void live.piece(segmentId,startMs,piece);});return {async finish(){await tap.finish();released=true;}};},
});
recorder.subscribe(value=>{listening.value=value.phase==='recording';live.notifyDurable();});
const sync = createOnlineInterviewSync({classId:config.classId,memberId:'alice',deviceId:'phone-live',localSessionId:'local-live',getCsrfToken:()=> 'fixture-csrf'});
const fixture = {
  async start(){await live.start();const session=(await store.get(current!.id))!;await sync.beforeRecord(session,'segment-live',store,'capture-live');await recorder.start({segmentId:'segment-live'});},
  async snapshot(){const session=(await store.get(current!.id))!;return {status:recorder.snapshot(),turns:session.document.turns,tasks:session.liveTranscription?.tasks.map(row=>({id:row.id,state:row.state,ticket:row.ticket,durationMs:row.durationMs,sha256:row.sha256})),micRequests,released};},
  async stop(){await recorder.stop();await live.idle();let session=(await store.get(current!.id))!;await sync.afterRecord(session,store);await live.idle();await sync.flush((await store.get(current!.id))!,store);return fixture.snapshot();},
  async backup(){await live.idle();const backup=await createExtendedBrowserBackup();await verifyPrivateBrowserBackup(backup);const rows=backup.databases.find(row=>row.name==='kdl-interviews-v1')!.tables.find(row=>row.name==='sessions')!.rows;const decoded=await decodePrivateValue(rows[0]!.value) as typeof current;const source=(await store.get(current!.id))!;return {databaseVersion:backup.databases.find(row=>row.name==='kdl-interviews-v1')!.version,hashes:await Promise.all(decoded!.liveTranscription!.tasks.map(row=>interviewHash(row.audio))),original:source.liveTranscription!.tasks.map(row=>row.sha256),receipts:source.liveTranscription!.tasks.filter(row=>row.state==='saved').every(row=>!!row.serverConfirmationReceipt)};},
  async recover(){await live.recover();return fixture.snapshot();},
  async presentHumanAssociation(derived=false){
    // Declared presentation fixture; no evidence write or invented model output.
    const value=structuredClone((await store.get(current!.id))!),turn=value.document.turns[0]!,source=turn.source;
    const start=Array.from(source.text.slice(0,source.text.indexOf('我先传球'))).length,end=start+Array.from('我先传球').length;
    turn.evidence={revision:1,stale:false,source,units:[{id:'human-browser-fixture',subjectIds:[],indicatorIds:[guidanceCatalog.indicators.find(row=>row.domain==='运动能力')!.id],sourceType:'student_self_report',status:'human_modified',audio:null,source_refs:[{record_id:source.materialId,raw_revision:source.version,text_sha256:source.sha256,offset_unit:'unicode_code_points',start,end,quote:Array.from(source.text).slice(start,end).join('')}]}]};
    if(derived){const batch={...turn.evidence,identityVersion:turn.identityVersion,origin:'model',units:turn.evidence.units.map(unit=>({...unit,status:'candidate'}))};derivedView.value={turns:[{...turn,classificationStatus:'completed',evidence:{current:batch,history:[]}}]} as unknown as FullInterview;turn.evidence=null;}else derivedView.value=null;
    shown.value=value;return {turnId:turn.id,quote:'我先传球',text:source.text};
  },
  invalidateAssociation(kind:string){
    if(kind==='remote-reject'){const remote=structuredClone(derivedView.value)!;remote.turns[0]!.evidence.current!.units[0]!.status='rejected';derivedView.value=remote;return;}
    const value=structuredClone(shown.value)!;const turn=value.document.turns[0]!;
    if(kind==='identity'){turn.identityVersion++;turn.identity={kind:'unrelated'};turn.evidence!.stale=true;}
    else if(kind==='reject')turn.evidence!.units[0]!.status='rejected';
    else if(kind==='replace')turn.evidence!.units[0]!.indicatorIds=[guidanceCatalog.indicators.find(row=>row.domain==='健康行为')!.id];
    shown.value=value;
  },
  presentationState(){return {inspectCount,inspected:inspected.value};},
  async close(){await recorder.dispose();await live.destroy();await sync.idle();store.close();},
};
Object.assign(window,{interviewLiveFixture:fixture});
createApp({render:()=>h('main',{style:'position:relative;height:560px;max-width:390px;display:flex;flex-direction:column;margin:auto;padding:12px;box-sizing:border-box'},[
  h(KdlAssistantFigure,{listening:listening.value}),h(InterviewTranscript,{style:'flex:1',turns:shown.value!.document.turns,derived:derivedView.value,listening:listening.value,onInspect:(turn:InterviewTurn)=>{inspected.value=turn.source.text;inspectCount++;}}),
  h('output',{'data-testid':'inspected-source'},inspected.value),
  h(KdlDialogHost),
])}).mount('#app');
