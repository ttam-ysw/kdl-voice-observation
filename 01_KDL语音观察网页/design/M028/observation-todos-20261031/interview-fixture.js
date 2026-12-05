// Only the isolated desktop demo resolves the interview store to this in-memory fixture.
import { shallowReactive } from 'vue';
import { emptyInterviewDocument, manualInterviewTurn, appendInterviewTurn, prepareInterviewTextRevision,
  applyInterviewTextRevision, bindInterviewSpeaker, pendingInterviewSpeakers, saveInterviewEvidence } from '../../../app/fusion/interview-document.mjs';
import { createInterviewSession } from '../../../app/fusion/interview-session.mjs';
import { createStoredZip } from '../../../app/data/zip-archive.mjs';

const lines=['刚才传球前，你看到了什么？','我看见队友举手了，他旁边没有人，就把球传给他。','传出去以后，你做了什么？','我跑向另一边的空位，准备再接球。'];
const actor='local-observer';
const state=shallowReactive({scope:'',session:null,sessions:[],capture:null,derived:null,notice:'本机演示 · 使用合成示例音频',service:null});
const library=new Map();
let timer=0, started=0, elapsed=0, classroom, student, clipPromise;
const uuid=()=>crypto.randomUUID();
const update=change=>{
  const next={...state.session,...change};
  library.set(next.id,next);state.session=next;state.sessions=Array.from(library.values()).reverse();
};
function clips(){
  if(!clipPromise)clipPromise=Promise.all(lines.map(async(text,i)=>{
    const res=await fetch('media/interview-'+(i+1)+'.wav');
    if(!res.ok)throw Error('示例音频未加载，请重新打开访谈。');
    const bytes=await res.arrayBuffer(),view=new DataView(bytes);
    let dataLength=0,dataOffset=0;
    for(let p=12;p+8<=view.byteLength;){const n=view.getUint32(p+4,true);if(view.getUint32(p,false)===0x64617461){dataLength=n;dataOffset=p+8;break}p+=8+n+(n%2)}
    const rate=view.getUint32(28,true),alignment=view.getUint16(32,true);
    return {text,bytes,dataOffset,rate,alignment,blob:new Blob([bytes],{type:'audio/wav'}),ms:Math.round(1000*dataLength/rate)};
  })).catch(e=>{clipPromise=null;throw e});
  return clipPromise;
}
const scripts=new Map();
async function create(finished=false){
  const session=createInterviewSession({classId:classroom,observerId:actor,document:emptyInterviewDocument()});
  let at=0;const rows=[];
  for(const [i,clip] of (await clips()).entries()){
    const id=uuid(),endMs=at+clip.ms;
    const turn=await manualInterviewTurn({id,text:clip.text,speakerLabel:i%2?'学生示例':'观察员',audio:{startMs:at,endMs,method:'asr'}});
    turn.identity=i%2?{kind:'student',id:student}:{kind:'member',id:actor};turn.identityVersion=1;
    rows.push({turn,clip,row:{id:'audio-'+id,startMs:at,endMs,blob:clip.blob,complete:true,mimeType:'audio/wav'}});at=endMs;
  }
  scripts.set(session.id,rows);library.set(session.id,session);choose(session.id);
  if(finished){project(at);setPhase('stopped')}
}
function choose(id){
  clearInterval(timer);state.session=library.get(id);
  if(!state.session)throw Error('这次访谈不在当前示例课堂。');
  elapsed=state.session.durationMs;setPhase(state.session.status);state.sessions=Array.from(library.values()).reverse();
}
function setPhase(phase){
  update({status:phase});
  state.capture={phase,durationMs:state.session.durationMs,pendingCount:0,savedChunkCount:state.session.chunkCount,canRetrySave:false};
}
function project(ms){
  const session=state.session,rows=scripts.get(session.id);
  const duration=Math.min(ms,rows.at(-1).row.endMs);
  const saved=rows.filter(x=>x.row.endMs<=duration);
  let doc=session.document;
  for(const {turn} of saved){if(!doc.turns.some(t=>t.id===turn.id))doc=appendInterviewTurn(doc,turn)}
  update({document:doc,durationMs:duration,chunkCount:saved.length,segments:duration>0?[{id:'demo-segment'}]:[]});
  const next=rows[saved.length];
  const letters=next?Math.floor(next.turn.effectiveText.length*(duration-next.row.startMs)/(next.row.endMs-next.row.startMs)):0;
  state.capture={...state.capture,durationMs:duration,savedChunkCount:saved.length,liveTranscription:{partial:next?.turn.effectiveText.slice(0,letters)||''}};
  if(duration>=rows.at(-1).row.endMs&&state.capture.phase==='recording'){clearInterval(timer);elapsed=duration;setPhase('paused')}
}
function pause(){
  clearInterval(timer);
  if(state.capture?.phase==='recording'){
    project(elapsed+(performance.now()-started)*2);
    elapsed=state.session.durationMs;setPhase('paused');
  }
}
function availableAudio(){
  const end=state.session?.durationMs||0;
  return (scripts.get(state.session?.id)||[]).filter(x=>x.row.startMs<end).map(({row,clip})=>{
    if(row.endMs<=end)return row;
    const size=Math.floor((end-row.startMs)*clip.rate/1000/clip.alignment)*clip.alignment;
    const bytes=clip.bytes.slice(0,clip.dataOffset+size),header=new DataView(bytes);
    header.setUint32(4,bytes.byteLength-8,true);header.setUint32(clip.dataOffset-4,size,true);
    return {...row,endMs:end,blob:new Blob([bytes],{type:'audio/wav'})};
  });
}
const service={
  create:()=>create(),choose,
  capture(action){
    if(action==='start'||action==='resume'){
      if(state.capture.phase==='recording'||state.session.status==='stopped')return;
      elapsed=state.session.durationMs;started=performance.now();setPhase('recording');
      timer=setInterval(()=>project(elapsed+(performance.now()-started)*2),180);
    }else if(action==='pause')pause();
    else if(action==='stop'){pause();setPhase('stopped')}
  },
  pending:()=>state.session?pendingInterviewSpeakers(state.session.document,{ended:state.session.status==='stopped'}):[],
  audioParts:()=>[],segments:async()=>availableAudio(),
  async organize(id,text,identity,version,identityVersion){
    const original=state.session.document.turns.find(t=>t.id===id);
    if(!original||original.version!==version||original.identityVersion!==identityVersion)throw Error('原话已更新，请重新核对。');
    const revision=text!==original.effectiveText?await prepareInterviewTextRevision(original,text):null;
    let doc=state.session.document;
    if(revision)doc=applyInterviewTextRevision(doc,revision,actor);
    if(identity?.kind!==original.identity?.kind||identity?.id!==original.identity?.id)doc=bindInterviewSpeaker(doc,{turnIds:[id],identity,actor});
    update({document:doc});
  },
  async add(text,speakerLabel){const turn=await manualInterviewTurn({id:uuid(),text,speakerLabel});update({document:appendInterviewTurn(state.session.document,turn)})},
  async revise(id,text,version){const t=state.session.document.turns.find(x=>x.id===id);await service.organize(id,text,t.identity,version,t.identityVersion)},
  bind(turnIds,identity,futureLabel){update({document:bindInterviewSpeaker(state.session.document,{turnIds,identity,actor,futureLabel})})},
  outline(lines){update({document:{...state.session.document,outline:lines}})},
  defer(label){const d=state.session.document;update({document:{...d,deferredSpeakerKeys:[...new Set([...d.deferredSpeakerKeys,label])]}})},
  evidence(turnId,units,students){
    const unit=units[0],ref=unit?.source_refs?.[0];
    if(!ref)throw Error('请保留原句引用。');
    const doc=saveInterviewEvidence(state.session.document,{turnId,start:ref.start,end:ref.end,subjectIds:unit.subjectIds,indicatorIds:unit.indicatorIds,sourceType:unit.sourceType,audio:unit.audio,students,durationMs:state.session.durationMs,actor});
    doc.turns.find(t=>t.id===turnId).evidence.units=JSON.parse(JSON.stringify(units));
    update({document:doc});
  },
  async exportFiles(includeAudio){
    const session=state.session;
    const files=[{name:'interview.json',bytes:new TextEncoder().encode(JSON.stringify({demo:true,syntheticAudio:true,session},null,2))}];
    if(includeAudio)for(const [i,r] of (await service.segments()).entries())files.push({name:'sample-'+(i+1)+'.wav',bytes:new Uint8Array(await r.blob.arrayBuffer())});
    return {bytes:createStoredZip(files,{timestamp:new Date().toISOString()}),filename:'示例访谈-'+session.id.slice(0,8)+'.zip'};
  },
  async suspend(){pause()},
};
state.service=service;
state.attach=async options=>{classroom=options.classId;state.scope=options.scope;if(!library.size)await create(true);else choose(library.keys().next().value)};
state.reload=async()=>{state.sessions=Array.from(library.values()).reverse()};
state.detach=async()=>{pause();state.scope='';state.session=null;state.capture=null};
export function useLocalInterviewStore(){return state}
export function setDemoStudent(id){student=id}
document.addEventListener('visibilitychange',()=>{if(document.hidden)pause()});
window.addEventListener('pagehide',pause);
