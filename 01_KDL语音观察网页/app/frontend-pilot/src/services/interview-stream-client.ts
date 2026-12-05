import { INTERVIEW_STREAM_SCHEMA, encodeAudioBlock, streamObject, type InterviewStreamEvent, type InterviewStreamReceipt, type InterviewStreamState } from '../../../contracts/interview-stream-contracts.ts';
import { interviewHash } from '../../../fusion/interview-session.mjs';
import { hasConversationContent } from './interview-conversation.ts';
import type { InterviewSession, InterviewStore, InterviewTurn } from './interview-types.ts';
import type { InterviewCaptureStrategy } from './interview-strategy.ts';
import type { InterviewLiveView } from './interview-transcription.ts';
import type { InterviewTranscriptionOwner } from './interview-iflytek.ts';

interface Options { store: InterviewStore; sessionId: string; strategy?: InterviewCaptureStrategy; isCurrent(): boolean; changed(): void; onFirstText?(saved?: InterviewSession): Promise<void> }
interface Seal { segmentId: string; lastSequence: number; endSample: number; reason: 'pause'|'stop'|'interrupted'; endedAt: string; complete?: boolean }
function need(value:unknown,code:string):asserts value{if(!value)throw Error(code);}

/** Persistent transport, not capture ownership. Only committed IDB blocks enter
 * its bounded window. A socket error never sets the recorder's save-failed flag. */
export function createInterviewStreamClient({store,sessionId,strategy,isCurrent,changed,onFirstText}:Options):InterviewTranscriptionOwner {
  const journal=store.stream;need(journal&&strategy?.streamRequest,'INTERVIEW_STREAM_UNAVAILABLE');
  const storage=journal,request=strategy.streamRequest;
  let active=true,live=false,segmentId:string|undefined,head:InterviewSession|null=null,socket:WebSocket|undefined,connecting=false,ready=false;
  let transport:'offline'|'connecting'|'connected'='offline',connection='idle',fault='',partial='',unknownSamples=0,available=false;
  let unknownEpochs:NonNullable<InterviewStreamState['unknownEpochs']>=[];
  let cursor=0,oldCursor=0,serverCount=0,retry=0,lastSend=0,lastSeal=0,lastLiveHead=-1,dirty=true,pumping=false;
  const inFlight=new Map<number,number>(),acknowledged=new Set<number>();
  let events:Promise<void>=Promise.resolve(),timer:ReturnType<typeof setInterval>|undefined,reconnect:ReturnType<typeof setTimeout>|undefined;
  let lastView='',partialTimer:ReturnType<typeof setTimeout>|undefined;
  let draftVersion=0, draftEpoch:unknown, nextPhrase=true, pendingDraft='';
  const owned=()=>active&&isCurrent();
  const emit=()=>{if(!owned())return;const next=JSON.stringify([transport,connection,fault,partial,serverCount,unknownSamples,unknownEpochs,head?.streamRetries]);if(next!==lastView){lastView=next;changed();}};
  const send=(value:unknown)=>{if(socket?.readyState===WebSocket.OPEN && socket.bufferedAmount<128000)socket.send(JSON.stringify(value));};
  const seals=()=>streamObject(head?.streamSeals)?Object.values(head!.streamSeals).filter(streamObject) as unknown as Seal[]:[];
  const retryChoices=()=>{
    const pending=streamObject(head?.streamRetries)?Object.entries(head!.streamRetries).filter(([,row])=>streamObject(row)&&row.complete!==true).map(([id,row])=>({id,samples:Number((row as Record<string,unknown>).samples),pending:true})):[];
    return [...pending,...unknownEpochs.filter(row=>!pending.some(item=>item.id===row.id))];
  };
  async function loadHead(){head=await storage.head(sessionId);need(head,'INTERVIEW_NOT_FOUND');dirty=false;return head;}
  function fail(message:string){fault=message;emit();}
  function scheduleReconnect(){
    if(!owned()||reconnect)return;
    const delay=Math.min(15000,500*2**Math.min(retry++,5))+Math.floor(Math.random()*250);
    reconnect=setTimeout(()=>{reconnect=undefined;void connect();},delay);
  }
  function clearDraft() {
    clearTimeout(partialTimer); partialTimer=undefined;
    partial=pendingDraft=''; draftEpoch=undefined; nextPhrase=true; draftVersion++;
  }
  function presentDraft(text:string, epoch:unknown) {
    const next=text.slice(0,10000);
    const first=nextPhrase || draftEpoch!==epoch || !hasConversationContent(partial);
    draftEpoch=epoch; draftVersion++; pendingDraft=next;
    if(first) {
      clearTimeout(partialTimer); partialTimer=undefined; partial=next;
      nextPhrase=!hasConversationContent(next); emit();
    } else if(!partialTimer) {
      partialTimer=setTimeout(()=>{partialTimer=undefined;partial=pendingDraft;emit();},100);
    }
  }
  async function importEvent(event:InterviewStreamEvent, completingDraft?:number){
    need(event.interviewId===sessionId && Number.isSafeInteger(event.cursor)&&event.cursor>0 && streamObject(event.payload),'INTERVIEW_STREAM_EVENT_INVALID');
    if(event.cursor<=cursor)return;
    const value=event.payload.turn;
    let saved: InterviewSession | null | undefined;
    if(value!==undefined){
      need(streamObject(value)&&typeof value.id==='string'&&typeof value.effectiveText==='string'&&streamObject(value.firstFinal)&&value.firstFinal.provider==='iflytek'
        &&typeof value.firstFinal.text==='string'&&typeof value.firstFinal.eventId==='string'&&Array.isArray(value.chunkIds)&&value.chunkIds.every(id=>typeof id==='string')
        &&streamObject(value.source)&&typeof value.source.sha256==='string'&&typeof value.source.text==='string'&&typeof value.speakerLabel==='string'
        &&Number.isSafeInteger(value.version)&&Number.isSafeInteger(value.identityVersion),'INTERVIEW_STREAM_TURN_INVALID');
      need(await interviewHash(new Blob([value.source.text]))===value.source.sha256 && value.source.text===value.effectiveText,'INTERVIEW_STREAM_TEXT_CORRUPT');
      // Read only this utterance's audio, never the complete visit.
      const chunks=await store.getChunks(sessionId,{chunkIds:value.chunkIds as string[]});
      need(chunks.length===value.chunkIds.length,'INTERVIEW_STREAM_SOURCE_MISSING');
      const remote=value as unknown as InterviewTurn;
      await store.updateSession(sessionId,current=>{
        const previous=current.document.turns.find(row=>row.id===remote.id);
        if(previous){
          need(previous.firstFinal?.text===remote.firstFinal?.text && previous.firstFinal?.eventId===remote.firstFinal?.eventId,'INTERVIEW_FIRST_TEXT_CONFLICT');
          if(previous.speechImportedTextVersion===previous.version && previous.speechImportedText===previous.effectiveText && remote.version>previous.version){
            previous.history.push({type:'provider_revision',at:Date.now(),before:previous.effectiveText,after:remote.effectiveText,eventId:event.id});
            previous.version=remote.version;previous.source=structuredClone(remote.source);previous.effectiveText=remote.effectiveText;previous.speechImportedTextVersion=remote.version;previous.speechImportedText=remote.effectiveText;
            if(previous.evidence)previous.evidence.stale=true;
          }
          if(previous.speechImportedIdentityVersion===previous.identityVersion && remote.identityVersion>previous.identityVersion){
            previous.history.push({type:'provider_identity',at:Date.now(),before:previous.identity,after:remote.identity,eventId:event.id});previous.identity=structuredClone(remote.identity);previous.identityVersion=remote.identityVersion;previous.speechImportedIdentityVersion=remote.identityVersion;
            if(previous.evidence)previous.evidence.stale=true;
          }
        }else current.document.turns.push({id:remote.id,version:remote.version,effectiveText:remote.effectiveText,source:structuredClone(remote.source),
          firstFinal:{text:remote.firstFinal!.text,provider:'iflytek',eventId:remote.firstFinal!.eventId},manualOriginal:null,
          speakerLabel:remote.speakerLabel,chunkIds:[...remote.chunkIds],audio:structuredClone(remote.audio),identity:structuredClone(remote.identity),identityVersion:remote.identityVersion,
          history:[],evidence:null,quality:{clarity:'unknown',overlap:'unknown',effectiveVoiceMs:null},providerSource:{provider:'iflytek',eventId:remote.firstFinal!.eventId,epochId:event.payload.epochId},
          speechImportedTextVersion:remote.version,speechImportedText:remote.effectiveText,speechImportedIdentityVersion:remote.identityVersion});
        current.document.turns.sort((a,b)=>(a.audio?.startMs??Infinity)-(b.audio?.startMs??Infinity));
        return current;
      });
      saved=await store.get(sessionId);need(saved?.document.turns.some(row=>row.id===remote.id && row.firstFinal?.text===remote.firstFinal?.text),'INTERVIEW_FIRST_TEXT_READBACK_FAILED');
    }
    // The replay cursor advances only AFTER local first-text persistence/readback.
    await storage.saveEvent(sessionId,event);cursor=event.cursor;send({type:'event.ack',cursor});
    if(saved && owned()){
      if(completingDraft===draftVersion)clearDraft();
      void onFirstText?.(saved).catch(()=>{});changed();
    }
    emit();
  }
  async function receipts(rows:InterviewStreamReceipt[]){
    need(Array.isArray(rows)&&rows.length<=256,'INTERVIEW_STREAM_ACK_INVALID');
    await storage.acknowledge(sessionId,rows);
    for(const row of rows){inFlight.delete(row.sequence);acknowledged.add(row.sequence);}serverCount=acknowledged.size;emit();
  }
  async function consumeState(state:InterviewStreamState){
    need(state.schema===INTERVIEW_STREAM_SCHEMA&&state.interviewId===sessionId&&Array.isArray(state.events),'INTERVIEW_STREAM_STATE_INVALID');
    available=state.available;connection=state.connection;unknownSamples=state.unknownSamples;
    if(state.unknownEpochs!==undefined){need(Array.isArray(state.unknownEpochs)&&state.unknownEpochs.length<=128&&state.unknownEpochs.every(row=>typeof row.id==='string'&&Number.isSafeInteger(row.samples)&&row.samples>0),'INTERVIEW_STREAM_STATE_INVALID');unknownEpochs=state.unknownEpochs;}
    await receipts(state.receipts);
    for(const event of state.events)await importEvent(event);
  }
  async function recoverPages(initial?:InterviewStreamState){
    let afterSequence=0,moreEvents=true,state=initial;
    do{
      if(!state)state=await request('state',{classId:strategy!.classId,interviewId:sessionId,cursor,afterSequence}) as InterviewStreamState;
      if(!owned())return;await consumeState(state);
      afterSequence=state.nextSequence??Number.MAX_SAFE_INTEGER;moreEvents=state.hasMoreEvents;state=undefined;
    }while(owned()&&(afterSequence!==Number.MAX_SAFE_INTEGER||moreEvents));
  }
  function queue(work:()=>Promise<void>){events=events.then(work).catch(()=>{fail('字幕或共享回执待核对，原音继续在本机保存。');socket?.close();});}
  async function message(value:unknown, completingDraft?:number){
    need(streamObject(value),'INTERVIEW_STREAM_MESSAGE_INVALID');
    if(value.type==='state'){ready=true;dirty=true;void pump();await recoverPages(value.state as InterviewStreamState);retry=0;fault='';emit();}
    else if(value.type==='audio.persisted')await receipts(value.receipts as InterviewStreamReceipt[]);
    else if(['transcript.final','transcript.revision','recognition'].includes(String(value.type)))await importEvent(value.event as InterviewStreamEvent,completingDraft);
    else if(value.type==='stream.state'){connection=String(value.connection);if(typeof value.unknownSamples==='number')unknownSamples=value.unknownSamples;if(typeof value.notice==='string')fault=value.notice;else if(connection==='connected')fault='';emit();}
    else if(value.type==='seal.ack' && typeof value.segmentId==='string' && value.complete===true){
      await store.updateSession(sessionId,current=>{const next=streamObject(current.streamSeals)?current.streamSeals:{};const seal=next[String(value.segmentId)];if(streamObject(seal))seal.complete=true;return {...current,streamSeals:next};});dirty=true;
    }else if(value.type==='error'){fail('共享连接待核对，已保存原音保留。');socket?.close();}
  }
  async function connect(){
    if(!owned()||connecting||socket?.readyState===WebSocket.OPEN)return;
    connecting=true;transport='connecting';emit();
    try{
      await loadHead();cursor=await storage.cursor(sessionId);
      const ticket=await request('ticket',{schema:INTERVIEW_STREAM_SCHEMA,classId:strategy!.classId,interviewId:sessionId});
      need(streamObject(ticket)&&ticket.schema===INTERVIEW_STREAM_SCHEMA&&ticket.path==='/api/online/interviews/stream'&&typeof ticket.ticket==='string','INTERVIEW_STREAM_TICKET_INVALID');
      if(!owned())return;
      const address=new URL(ticket.path,location.href);address.protocol=address.protocol==='https:'?'wss:':'ws:';
      const ws=new WebSocket(address,[INTERVIEW_STREAM_SCHEMA,ticket.ticket]);socket=ws;ready=false;inFlight.clear();oldCursor=0;lastLiveHead=-1;
      const handshake=setTimeout(()=>{if(!ready)ws.close();},15000);
      ws.onopen=()=>{transport='connected';send({type:'resume',schema:INTERVIEW_STREAM_SCHEMA,cursor});emit();};
      ws.onmessage=event=>{
        if(socket!==ws || !owned())return;
        try {
          const value:unknown=JSON.parse(String(event.data));
          if(streamObject(value) && value.type==='transcript.partial'){
            if(typeof value.text==='string')presentDraft(value.text,value.epochId);
            return;
          }
          // Capture the draft at wire arrival. A later utterance, replayed final, speaker
          // recognition or provider revision must never erase a newer live caption.
          let completingDraft:number|undefined;
          if(streamObject(value) && value.type==='transcript.final' && streamObject(value.event)
            && Number(value.event.cursor)>cursor && streamObject(value.event.payload) && value.event.payload.epochId===draftEpoch){
            completingDraft=draftVersion;nextPhrase=true;
          }
          queue(()=>message(value,completingDraft));
        } catch { ws.close(); }
      };
      ws.onclose=()=>{clearTimeout(handshake);if(socket!==ws)return;socket=undefined;ready=false;transport='offline';clearDraft();emit();scheduleReconnect();};
      ws.onerror=()=>ws.close();
    }catch{transport='offline';fail('网络连接中断，原音继续保存在本机，联网后自动补传。');scheduleReconnect();}
    finally{connecting=false;}
  }
  async function pump(){
    if(pumping||!owned()||!ready||socket?.readyState!==WebSocket.OPEN)return;
    pumping=true;
    try{
      if(dirty||!head)await loadHead();const current=head!;
      if([...inFlight.values()].some(at=>Date.now()-at>12000)){socket.close();return;}
      if(live&&segmentId&&lastLiveHead!==current.chunkCount){send({type:'live',segmentId,headSequence:current.chunkCount});lastLiveHead=current.chunkCount;}
      if(socket.bufferedAmount>64000||inFlight.size>=10||Date.now()-lastSend<50)return;
      const recent=live?await storage.blocks(sessionId,{afterSequence:Math.max(0,current.chunkCount-5),limit:5}):[];
      const history=await storage.blocks(sessionId,{afterSequence:oldCursor,limit:32});
      const candidates=[...recent,...history],confirmed=await storage.acknowledged(sessionId,candidates.map(row=>row.sequence));
      let sent=0;
      for(const block of candidates){if(confirmed.has(block.sequence)||inFlight.has(block.sequence))continue;
        if(sent>=2||inFlight.size>=10)break;
        socket.send(encodeAudioBlock(block));inFlight.set(block.sequence,Date.now());sent++;
      }
      for(const row of history){if(!confirmed.has(row.sequence))break;oldCursor=row.sequence;}
      if(sent)lastSend=Date.now();
      if(Date.now()-lastSeal>1500){for(const seal of seals().filter(value=>!value.complete)){const {complete:_complete,...payload}=seal;send({type:'seal',seal:payload});}lastSeal=Date.now();}
    }catch{fail('原音补传待核对，已保存资料保留。');socket?.close();}
    finally{pumping=false;}
  }
  function startTimer(){timer??=setInterval(()=>{void pump();},100);}
  async function sealCurrent(){
    const value=await loadHead(),segment=value.segments.at(-1);if(!segment||segment.state==='open')return;
    await store.updateSession(sessionId,current=>{const existing=streamObject(current.streamSeals)?current.streamSeals:{};
      existing[segment.id]??={segmentId:segment.id,firstSequence:current.chunkCount-segment.chunkCount+1,startSample:Math.round(segment.startMs*16),lastSequence:current.chunkCount,endSample:Math.round(segment.endMs*16),endedAt:segment.endedAt??current.updatedAt,reason:current.status==='stopped'?'stop':current.status==='paused'?'pause':'interrupted'};
      return {...current,streamSeals:existing};});dirty=true;lastSeal=0;
  }
  return {
    framesPerPiece:3200,
    async start({segmentId:next}){live=true;segmentId=next;dirty=true;startTimer();void connect();},
    async piece(){ /* PCM comes only from committed canonical blocks. */ },
    captureFailure(){ /* Capture's own state reports microphone/storage errors. */ },
    notifyDurable(){dirty=true;void pump();},
    async finishSegment(){live=false;await sealCurrent();startTimer();void connect();void pump();},
    async recover(){await loadHead();cursor=await storage.cursor(sessionId);if(head?.onlineSync){await sealCurrent();startTimer();if(ready)queue(()=>recoverPages());else void connect();}},
    async retrySave(){void connect();},
    async retryUnknown(epochId){
      need(!live,'请先暂停录音，再核对这段转写。');await loadHead();
      const selected=retryChoices().find(row=>row.id===epochId);need(selected,'转写状态已变化，请先核对已有转写。');
      await store.updateSession(sessionId,current=>{const entries=streamObject(current.streamRetries)?current.streamRetries:{};
        entries[epochId]??={operationId:'retry_'+crypto.randomUUID(),samples:selected.samples,complete:false};return {...current,streamRetries:entries};});
      await loadHead();const entry=(head!.streamRetries as Record<string,Record<string,unknown>>)[epochId]!;
      const state=await request('retry',{schema:INTERVIEW_STREAM_SCHEMA,classId:strategy!.classId,interviewId:sessionId,epochId,operationId:entry.operationId,confirmed:true}) as InterviewStreamState;
      const receipt=state.retryReceipt;need(receipt&&receipt.operationId===entry.operationId&&receipt.epochId===epochId&&receipt.samples===entry.samples,'重转请求回执待核对，请保留原操作。');
      await store.updateSession(sessionId,current=>{const entries=current.streamRetries as Record<string,Record<string,unknown>>;entries[epochId]!.complete=true;return {...current,streamRetries:entries};});
      await loadHead();await consumeState(state);emit();
    },
    snapshot():InterviewLiveView{return {status:unknownSamples?'unknown':transport!=='connected'||connection==='recovering'?'pending':!available?'unavailable':connection==='unavailable'?'failed':live?'listening':'saved',
      notice:fault||(unknownSamples?'部分转写结果待核对，原音已保留。':transport!=='connected'?'原音保存在本机，正在连接共享与转写。':!available?'原音正在共享，实时转写服务暂不可用。':live?'实时转写中':'原音补传和字幕收尾独立进行'),
      pendingCount:Math.max(0,(head?.chunkCount??0)-serverCount),canRetrySave:false,segmentSeconds:8,turns:[],partial,transport,serverSavedBlocks:serverCount,unknownSamples,unknownEpochs:retryChoices()};},
    async idle(){await events;},
    async suspend(){live=false;await sealCurrent();},
    async destroy(){active=false;clearInterval(timer);clearTimeout(reconnect);clearTimeout(partialTimer);socket?.close();await events;},
  };
}
