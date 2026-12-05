import {createApp,h,shallowRef} from 'vue';
import InterviewTranscript from '../../frontend-pilot/src/components/InterviewTranscript.vue';
import {openInterviewStreamRepository} from '../../frontend-pilot/src/services/interview-stream-repository.ts';
import {createInterviewStreamClient} from '../../frontend-pilot/src/services/interview-stream-client.ts';
import {createInterviewSession,interviewHash} from '../../fusion/interview-session.mjs';
import {pcmWaveBytes} from '../../contracts/interview-stream-contracts.ts';
const snapshot=shallowRef({}),session=shallowRef(null),sockets=[];
const NativeSocket=window.WebSocket;window.WebSocket=class extends NativeSocket{constructor(...args){super(...args);sockets.push(this);}};
createApp({setup:()=>()=>h('main',[h('button',{id:'capture-stable'},'录音独立运行'),h(InterviewTranscript,{turns:session.value?.document.turns??[],derived:null,listening:true,partial:snapshot.value.partial}),h('output',{id:'state'},JSON.stringify(snapshot.value))])}).mount('#app');
let store,client,csrf,classId,last=0,firstTexts=0;
window.fixture={
  async init(input){csrf=input.csrf;classId=input.classId;store=await openInterviewStreamRepository({scope:'fictional-client'});
    const at=new Date().toISOString();await store.saveSession({...createInterviewSession({id:'interview-a',classId,observerId:'alice'}),captureFormat:'pcm16-stream-v1',onlineSync:{remoteId:'interview-a'},status:'recording',segments:[{id:'segment-a',state:'open',startMs:0,endMs:0,chunkCount:0,startedAt:at}]},{expectedRevision:0});
    client=createInterviewStreamClient({store,sessionId:'interview-a',isCurrent:()=>true,changed(){snapshot.value=client.snapshot();},async onFirstText(){session.value=await store.get('interview-a');firstTexts++;},strategy:{classId,async streamRequest(kind,body){const path=kind==='ticket'?'/api/online/interviews/stream-ticket':'/api/online/interviews/stream-state?'+new URLSearchParams(Object.entries(body).map(([key,value])=>[key,String(value)]));
      const response=await fetch(path,{credentials:'same-origin',headers:{'x-kdl-request':'1',...(kind==='ticket'?{'content-type':'application/json','x-csrf-token':csrf}:{})},...(kind==='ticket'?{method:'POST',body:JSON.stringify(body)}:{})});if(!response.ok)throw Error('HTTP_'+response.status);return response.json();}}});
    await client.start({segmentId:'segment-a',startMs:0});return true;
  },
  async append(count){for(let n=0;n<count;n++){const sequence=++last,pcm=new Int16Array(3200);for(let i=0;i<pcm.length;i++)pcm[i]=(i+sequence)%32000;const blob=new Blob([pcmWaveBytes(pcm.buffer)],{type:'audio/wav'});
    await store.appendChunk('interview-a',{id:'block-'+sequence,interviewId:'interview-a',segmentId:'segment-a',sequence,segmentSequence:sequence,startMs:(sequence-1)*200,endMs:sequence*200,capturedAt:new Date().toISOString(),mimeType:'audio/wav',byteLength:blob.size,sha256:await interviewHash(blob),blob});client.notifyDurable();}return last;},
  state(){return {...client.snapshot(),firstTexts,socketCount:sockets.length};},
  async text(){return (await store.get('interview-a')).document.turns;},
  async disconnected(){sockets.at(-1)?.close();},
  async recover(){await client.recover();},
  async finish(){await store.updateSession('interview-a',value=>({...value,status:'stopped',segments:value.segments.map(segment=>({...segment,state:'complete',endedAt:new Date().toISOString()}))}));await client.finishSegment();},
  async dispose(){await client.destroy();store.close();},
};
