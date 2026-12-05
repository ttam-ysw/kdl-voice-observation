import { createHash, randomUUID } from 'node:crypto';
import { InterviewError } from './interview-api.mjs';
import { INTERVIEW_STREAM_SCHEMA, validateAudioBlock, pcmWaveBytes, streamObject,
  type InterviewAudioBlock, type InterviewAudioBlockHeader, type InterviewStreamEvent, type InterviewStreamReceipt } from '../../contracts/interview-stream-contracts.ts';
import type { InterviewStreamBinding, InterviewStreamEngine, InterviewStreamHost, InterviewStreamSeal } from '../types/interview-stream.ts';
import type { InterviewRealtimeStream, InterviewSpeechProvider } from '../types/interview-speech.ts';

const hash = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const canonical = (value: unknown): string => JSON.stringify(value, (_key, part: unknown) => streamObject(part) ? Object.fromEntries(Object.entries(part).sort(([a],[b]) => a.localeCompare(b))) : part);
function need(value: unknown, code = 'INVALID'): asserts value { if (!value) throw new InterviewError(code); }
const natural = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
type Epoch = InterviewStreamBinding & { id: string; segmentId: string; owner: string; pid: number; startSample: number; endSample: number; nextSequence: number; state: 'opening' | 'open' | 'ended' | 'unknown'; lastAudioAt: number };
type BlockRow = { metadata: string; pcm: Uint8Array };
type Target = InterviewStreamBinding & { segmentId?: string; head: number; live: boolean };
const living = new Set<string>();
function alive(pid: number, owner: string) { if (pid === process.pid) return living.has(owner); try { process.kill(pid,0); return true; } catch (error) { return (error as { code?: string }).code !== 'ESRCH'; } }

/** The only canonical server audio is immutable PCM. Receipt and block commit
 * together. Provider work consumes committed blocks, outside the append path. */
export function createInterviewStream(host: InterviewStreamHost, provider?: InterviewSpeechProvider): InterviewStreamEngine {
  const { db, transact } = host, owner = randomUUID();
  let stopped = false, closed = false;
  const targets = new Map<string,Target>(), running = new Map<string,Promise<void>>(), sockets = new Map<string,InterviewRealtimeStream>();
  const listeners = new Map<string,Set<(event: InterviewStreamEvent | Record<string,unknown>) => void>>();
  const timers = new Map<string,ReturnType<typeof setTimeout>>();
  const available = () => !closed && !stopped && !!provider?.realtime.available && Date.parse(provider.authorization.expiresAt) > host.now() && (!provider.canClaim || provider.canClaim());
  transact(() => {
    db.exec(`CREATE TABLE IF NOT EXISTS interview_stream_blocks(interview_id TEXT NOT NULL,sequence INTEGER NOT NULL,segment_id TEXT NOT NULL,start_sample INTEGER NOT NULL,sample_count INTEGER NOT NULL,metadata TEXT NOT NULL,pcm BLOB NOT NULL,PRIMARY KEY(interview_id,sequence));
      CREATE UNIQUE INDEX IF NOT EXISTS interview_stream_time ON interview_stream_blocks(interview_id,start_sample);
      CREATE INDEX IF NOT EXISTS interview_stream_segment ON interview_stream_blocks(interview_id,segment_id,sequence);
      CREATE TABLE IF NOT EXISTS interview_stream_receipts(interview_id TEXT NOT NULL,sequence INTEGER NOT NULL,data TEXT NOT NULL,PRIMARY KEY(interview_id,sequence));
      CREATE TABLE IF NOT EXISTS interview_stream_seals(interview_id TEXT NOT NULL,segment_id TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(interview_id,segment_id));
      CREATE TABLE IF NOT EXISTS interview_stream_epochs(id TEXT PRIMARY KEY,interview_id TEXT NOT NULL,state TEXT NOT NULL,data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS interview_stream_owners ON interview_stream_epochs(interview_id,state);
      CREATE TABLE IF NOT EXISTS interview_stream_submissions(interview_id TEXT NOT NULL,sequence INTEGER NOT NULL,epoch_id TEXT NOT NULL,state TEXT NOT NULL,PRIMARY KEY(interview_id,sequence));
      CREATE INDEX IF NOT EXISTS interview_stream_submitted_epoch ON interview_stream_submissions(epoch_id,sequence);
      CREATE TABLE IF NOT EXISTS interview_stream_events(cursor INTEGER PRIMARY KEY AUTOINCREMENT,interview_id TEXT NOT NULL,id TEXT NOT NULL,kind TEXT NOT NULL,data TEXT NOT NULL,UNIQUE(interview_id,id));
      CREATE INDEX IF NOT EXISTS interview_stream_events_cursor ON interview_stream_events(interview_id,cursor);
      CREATE TABLE IF NOT EXISTS interview_stream_provider_events(epoch_id TEXT NOT NULL,id TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(epoch_id,id));
      CREATE TABLE IF NOT EXISTS interview_stream_speakers(interview_id TEXT NOT NULL,speaker TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(interview_id,speaker));`);
    db.exec('CREATE TABLE IF NOT EXISTS interview_stream_sources(interview_id TEXT NOT NULL,segment_id TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(interview_id,segment_id));');
    db.exec(`CREATE TABLE IF NOT EXISTS interview_stream_targets(interview_id TEXT PRIMARY KEY,data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS interview_stream_attempts(epoch_id TEXT NOT NULL,interview_id TEXT NOT NULL,sequence INTEGER NOT NULL,state TEXT NOT NULL,PRIMARY KEY(epoch_id,sequence));
      CREATE TABLE IF NOT EXISTS interview_stream_retries(operation_id TEXT PRIMARY KEY,interview_id TEXT NOT NULL,data TEXT NOT NULL);`);
    db.exec('INSERT OR IGNORE INTO interview_stream_attempts SELECT epoch_id,interview_id,sequence,state FROM interview_stream_submissions;');
    for (const row of db.prepare("SELECT data FROM interview_stream_epochs WHERE state IN ('opening','open')").all()) {
      const epoch = JSON.parse(String(row.data)) as Epoch;
      if (!alive(epoch.pid,epoch.owner)) { epoch.state='unknown'; saveEpoch(epoch); settleSubmissions(epoch.id,'unknown'); }
    }
    // Server-owned, previously authorized work survives browser closure/restart.
    // Only never-submitted (or explicitly authorized retry) rows can be claimed.
    // A restart never restores a browser's live microphone status.
    for(const row of db.prepare('SELECT data FROM interview_stream_targets').all()){
      const target=JSON.parse(String(row.data)) as Target;targets.set(target.interviewId,{...target,live:false});
    }
  });
  living.add(owner);
  const authorize = (binding: InterviewStreamBinding) => { need(!closed,'NOT_READY'); host.authorizeStream(binding); };
  const blockHeader = (row: { metadata?: unknown }) => JSON.parse(String(row.metadata)) as InterviewAudioBlockHeader;
  const getBlock = (id: string, sequence: number) => db.prepare('SELECT metadata,pcm FROM interview_stream_blocks WHERE interview_id=? AND sequence=?').get(id,sequence) as BlockRow | undefined;
  function saveEpoch(epoch: Epoch) { db.prepare('INSERT INTO interview_stream_epochs VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state,data=excluded.data').run(epoch.id,epoch.interviewId,epoch.state,JSON.stringify(epoch)); }
  function settleSubmissions(epochId:string,state:'unknown'|'settled'){
    db.prepare("UPDATE interview_stream_submissions SET state=? WHERE epoch_id=? AND state NOT IN ('final','retry_ready')").run(state,epochId);
    db.prepare("UPDATE interview_stream_attempts SET state=? WHERE epoch_id=? AND state!='final'").run(state,epochId);
  }
  function targetSaved(target:Target){transact(()=>db.prepare('INSERT INTO interview_stream_targets VALUES(?,?) ON CONFLICT(interview_id) DO UPDATE SET data=excluded.data').run(target.interviewId,JSON.stringify(target)));targets.set(target.interviewId,target);}
  function currentEpoch(id: string): Epoch | undefined { const row = db.prepare("SELECT data FROM interview_stream_epochs WHERE interview_id=? AND state IN ('opening','open') ORDER BY rowid DESC LIMIT 1").get(id); return row ? JSON.parse(String(row.data)) as Epoch : undefined; }
  function publish(id: string, value: InterviewStreamEvent | Record<string,unknown>) { for (const listener of listeners.get(id) ?? []) { try { listener(value); } catch { /* A closed browser cannot fail persistence. */ } } }
  function event(binding: InterviewStreamBinding, id: string, kind: InterviewStreamEvent['kind'], payload: Record<string,unknown>) {
    let value: InterviewStreamEvent | undefined;
    transact(() => {
      const old = db.prepare('SELECT cursor,kind,data FROM interview_stream_events WHERE interview_id=? AND id=?').get(binding.interviewId,id);
      if (old) { need(old.kind===kind && canonical(JSON.parse(String(old.data)))===canonical(payload),'CONFLICT'); value={cursor:Number(old.cursor),kind,id,interviewId:binding.interviewId,payload}; return; }
      const result = db.prepare('INSERT INTO interview_stream_events(interview_id,id,kind,data) VALUES(?,?,?,?)').run(binding.interviewId,id,kind,JSON.stringify(payload));
      value={cursor:Number(result.lastInsertRowid),kind,id,interviewId:binding.interviewId,payload};
    });
    publish(binding.interviewId,value!);
  }
  function receipt(block: InterviewAudioBlockHeader): InterviewStreamReceipt { const { sequence,sha256,segmentId,sampleCount,startSample }=block; return { sequence,sha256,segmentId,sampleCount,startSample }; }
  function append(binding: InterviewStreamBinding, block: InterviewAudioBlock) {
    authorize(binding); validateAudioBlock(block); need(block.interviewId===binding.interviewId);
    const pcm=new Uint8Array(block.pcm); need(hash(pcm)===block.sha256,'CORRUPT');
    const { pcm:_pcm,...header }=block, encoded=JSON.stringify(header), proof=receipt(header);
    transact(() => {
      host.authorizeAudio(binding,block.segmentId);
      const prior=getBlock(block.interviewId,block.sequence);
      if(prior){need(canonical(blockHeader(prior))===canonical(header) && hash(prior.pcm)===block.sha256,'CONFLICT');return;}
      const seal=db.prepare('SELECT data FROM interview_stream_seals WHERE interview_id=? AND segment_id=?').get(block.interviewId,block.segmentId);
      if(seal){const end=JSON.parse(String(seal.data)) as InterviewStreamSeal;need(block.sequence<=end.lastSequence && block.startSample+block.sampleCount<=end.endSample,'CONFLICT');
        if(end.firstSequence!==undefined)need(block.sequence>=end.firstSequence&&block.segmentSequence===block.sequence-end.firstSequence+1,'CONFLICT');
        if(end.startSample!==undefined)need(block.startSample>=end.startSample&&(block.segmentSequence!==1||block.startSample===end.startSample),'CONFLICT');
        need(block.sequence===end.lastSequence?block.startSample+block.sampleCount===end.endSample:block.sampleCount===3200,'CONFLICT');
      }
      const sameSegment=db.prepare('SELECT metadata FROM interview_stream_blocks WHERE interview_id=? AND segment_id=? ORDER BY sequence LIMIT 1').get(block.interviewId,block.segmentId);
      if(sameSegment){const reference=blockHeader(sameSegment);need(block.sequence-reference.sequence===block.segmentSequence-reference.segmentSequence&&block.startSample-reference.startSample===(block.segmentSequence-reference.segmentSequence)*3200,'CONFLICT');}
      const before=db.prepare('SELECT metadata FROM interview_stream_blocks WHERE interview_id=? AND sequence<? ORDER BY sequence DESC LIMIT 1').get(block.interviewId,block.sequence);
      const after=db.prepare('SELECT metadata FROM interview_stream_blocks WHERE interview_id=? AND sequence>? ORDER BY sequence LIMIT 1').get(block.interviewId,block.sequence);
      for(const [row,isBefore] of [[before,true],[after,false]] as const){if(!row)continue;const other=blockHeader(row);
        need(isBefore ? other.startSample+other.sampleCount<=block.startSample : block.startSample+block.sampleCount<=other.startSample,'CONFLICT');
        if(Math.abs(other.sequence-block.sequence)===1){need(isBefore ? other.startSample+other.sampleCount===block.startSample : block.startSample+block.sampleCount===other.startSample,'CONFLICT');
          if(other.segmentId===block.segmentId){need(other.segmentSequence-block.segmentSequence===other.sequence-block.sequence,'CONFLICT');need((isBefore?other.sampleCount:block.sampleCount)===3200,'CONFLICT');}}
      }
      if(block.sequence===1)need(block.startSample===0 && block.segmentSequence===1,'CONFLICT');
      // Compatibility metadata references the canonical row; no second audio copy.
      const wave=pcmWaveBytes(pcm), meta={id:block.id,interviewId:block.interviewId,segmentId:block.segmentId,sequence:block.sequence,segmentSequence:block.segmentSequence,
        startMs:block.startSample/16,endMs:(block.startSample+block.sampleCount)/16,capturedAt:block.capturedAt,mimeType:'audio/wav',byteLength:wave.byteLength,sha256:hash(wave),durationMethod:'capture_clock'};
      db.prepare('INSERT INTO interview_stream_blocks VALUES(?,?,?,?,?,?,?)').run(block.interviewId,block.sequence,block.segmentId,block.startSample,block.sampleCount,encoded,pcm);
      db.prepare('INSERT INTO interview_stream_receipts VALUES(?,?,?)').run(block.interviewId,block.sequence,JSON.stringify(proof));
      db.prepare('INSERT INTO interview_chunks(interview_id,id,sequence,metadata,audio) VALUES(?,?,?,?,NULL)').run(block.interviewId,block.id,block.sequence,JSON.stringify(meta));
    });
    const saved=getBlock(block.interviewId,block.sequence);need(saved && hash(saved.pcm)===block.sha256,'CORRUPT');
    wake(binding.interviewId);return proof;
  }
  function savedTurn(binding: InterviewStreamBinding, turnId: string) { return host.turn(binding,turnId); }
  async function identify(binding: InterviewStreamBinding, turnId: string, speaker: string) {
    if(!provider?.isv.available || closed)return;
    const turn=savedTurn(binding,turnId);if(turn.identity || !turn.audio || turn.audio.endMs-turn.audio.startMs<3000)return;
    const stored=db.prepare('SELECT data FROM interview_stream_speakers WHERE interview_id=? AND speaker=?').get(binding.interviewId,speaker);
    if(stored){
      const cache=JSON.parse(String(stored.data)) as { profileId?: string; profileVersion?: number };
      const profile=host.profiles(binding.actor,binding.classId).find(row=>row.id===cache.profileId && row.version===cache.profileVersion && row.state==='registered' && row.providerRegistered);
      if(profile && (!profile.registrationReadyAfter || Date.parse(profile.registrationReadyAfter)<=host.now())
        && host.referencesValid(profile) && host.identityAllowed(binding.actor,binding.classId,profile.identity)) {
        let bound=false;transact(()=>{bound=host.bind(binding.actor,binding.classId,binding.interviewId,{[turnId]:{identity:turn.identityVersion,text:turn.version,audio:canonical({audio:turn.audio,chunkIds:turn.chunkIds,speakerLabel:turn.speakerLabel})}},profile.identity,profile.id);});
        if(bound){host.changed(binding.actor,binding.classId,binding.interviewId);event(binding,'identity_'+turnId+'_'+savedTurn(binding,turnId).identityVersion,'recognition',{turn:savedTurn(binding,turnId)});}
      }
      return;
    }
    // Waiting is not a submitted identification. A later new utterance may try
    // once after readiness; do not pin this speaker to an uncharged waiting result.
    const eligible = host.profiles(binding.actor,binding.classId).some(profile => profile.state==='registered' && profile.providerRegistered
      && (!profile.registrationReadyAfter || Date.parse(profile.registrationReadyAfter)<=host.now())
      && host.referencesValid(profile) && host.identityAllowed(binding.actor,binding.classId,profile.identity));
    if(!eligible)return;
    // A persisted speaker claim prevents per-sentence charges, including unknown outcomes.
    const operationId='stream_isv_'+hash(binding.interviewId+':'+speaker+':'+turnId);
    transact(()=>db.prepare('INSERT INTO interview_stream_speakers VALUES(?,?,?)').run(binding.interviewId,speaker,JSON.stringify({operationId,state:'claimed',turnId})));
    try {
      const result=await host.recognize(binding,turnId,operationId);
      const recognition=streamObject(result)&&streamObject(result.recognition)?result.recognition:null;
      const profile=recognition?.matched===true?host.profiles(binding.actor,binding.classId).find(row=>row.id===recognition.profileId):undefined;
      if(closed)return;
      if(recognition?.reason==='waiting' && streamObject(result) && streamObject(result.operation) && result.operation.state==='completed'){
        transact(()=>db.prepare('DELETE FROM interview_stream_speakers WHERE interview_id=? AND speaker=? AND data=?').run(binding.interviewId,speaker,JSON.stringify({operationId,state:'claimed',turnId})));
        return;
      }
      transact(()=>db.prepare('UPDATE interview_stream_speakers SET data=? WHERE interview_id=? AND speaker=?').run(JSON.stringify({operationId,state:'settled',profileId:profile?.id,profileVersion:profile?.version}),binding.interviewId,speaker));
      event(binding,'identity_'+operationId,'recognition',{turn:savedTurn(binding,turnId)});
    } catch { /* The claim and original identity stay intact. */ }
  }
  async function receive(epoch: Epoch, raw: unknown) {
    if(closed || !streamObject(raw) || raw.type!=='transcript')return;
    if(raw.final!==true){if(typeof raw.text==='string'&&currentEpoch(epoch.interviewId)?.id===epoch.id)publish(epoch.interviewId,{type:'transcript.partial',epochId:epoch.id,text:raw.text.slice(0,10000)});return;}
    need(Array.isArray(raw.turns));
    const persisted=db.prepare('SELECT data FROM interview_stream_epochs WHERE id=?').get(epoch.id);
    need(persisted,'NOT_READY'); const extent=JSON.parse(String(persisted.data)) as Epoch;
    const rawId=hash(JSON.stringify(raw));transact(()=>db.prepare('INSERT OR IGNORE INTO interview_stream_provider_events VALUES(?,?,?)').run(epoch.id,rawId,JSON.stringify(raw)));
    for(let index=0;index<raw.turns.length;index++){
      const input:unknown=raw.turns[index];if(!streamObject(input)||typeof input.text!=='string'||!input.text.trim())continue;
      const shift=epoch.startSample/16-Math.floor(epoch.startSample/16);
      const start=typeof input.startMs==='number'?input.startMs+shift:null,end=typeof input.endMs==='number'?input.endMs+shift:null;
      const timed=start!==null && end!==null && end>start && start*16>=epoch.startSample && end*16<=extent.endSample;
      const selected=timed?db.prepare('SELECT b.metadata FROM interview_stream_blocks b JOIN interview_stream_attempts s ON b.interview_id=s.interview_id AND b.sequence=s.sequence WHERE s.epoch_id=? AND b.start_sample<? AND b.start_sample+b.sample_count>? ORDER BY b.sequence').all(epoch.id,end*16,start*16).map(blockHeader):[];
      if(timed&&!selected.length)continue;
      const key=hash(epoch.id+':'+String(raw.segmentId)+':'+index),turnId='stream_'+key;
      const role=typeof input.speakerKey==='string'?input.speakerKey.slice(0,120):'unknown';
      const speaker=(role.startsWith(epoch.id+':')?role:epoch.id+':'+role).slice(0,120);
      const eventId='stream_'+hash(key+':'+rawId);
      host.transcript(epoch.actor,epoch.classId,epoch.interviewId,{id:turnId,eventId,text:input.text,speakerLabel:speaker,chunkIds:selected.map(row=>row.id),startMs:timed?start:null,endMs:timed?end:null,revision:raw.revision===true});
      const turn=savedTurn(epoch,turnId);
      // A replay must retain the originally published turn snapshot. Derived
      // quality or later human edits can legitimately change the current turn.
      if(!db.prepare('SELECT 1 FROM interview_stream_events WHERE interview_id=? AND id=?').get(epoch.interviewId,eventId))
        event(epoch,eventId,raw.revision===true?'transcript.revision':'transcript.final',{turn,epochId:epoch.id,...(timed?{audioRange:{segmentId:epoch.segmentId,startSample:Math.round(start*16),endSample:Math.round(end*16)}}:{})});
      // Coverage means this final is durably stored, not that every sent block had speech.
      if(timed)transact(()=>{for(const row of selected)if(row.startSample>=start*16 && row.startSample+row.sampleCount<=end*16){db.prepare("UPDATE interview_stream_submissions SET state='final' WHERE interview_id=? AND sequence=? AND epoch_id=? AND state!='retry_ready'").run(epoch.interviewId,row.sequence,epoch.id);db.prepare("UPDATE interview_stream_attempts SET state='final' WHERE epoch_id=? AND sequence=?").run(epoch.id,row.sequence);}});
      void identify(epoch,turnId,speaker).catch(()=>{});
    }
  }
  async function endEpoch(epoch: Epoch, graceful: boolean) {
    const socket=sockets.get(epoch.id);sockets.delete(epoch.id);
    try { if(graceful && socket)await socket.finish();else socket?.close(); epoch.state=graceful?'ended':'unknown'; }
    catch { epoch.state='unknown';socket?.close(); }
    if(!closed){transact(()=>{saveEpoch(epoch);settleSubmissions(epoch.id,epoch.state==='ended'?'settled':'unknown');});
      const count=db.prepare("SELECT SUM(b.sample_count) AS samples FROM interview_stream_blocks b JOIN interview_stream_submissions s ON b.interview_id=s.interview_id AND b.sequence=s.sequence WHERE s.interview_id=? AND s.state IN ('unknown','possibly_sent')").get(epoch.interviewId)!;
      publish(epoch.interviewId,{type:'stream.state',connection:epoch.state==='unknown'?'recovering':'idle',unknownSamples:Number(count.samples??0)});
    }
  }
  function nextUnsubmitted(target: Target): BlockRow | undefined {
    const start=target.live?Math.max(1,target.head-4):1;
    return db.prepare(`SELECT b.metadata,b.pcm FROM interview_stream_blocks b LEFT JOIN interview_stream_submissions s ON b.interview_id=s.interview_id AND b.sequence=s.sequence
      WHERE b.interview_id=? AND b.sequence>=? AND (s.sequence IS NULL OR s.state='retry_ready') ${target.live?'AND b.segment_id=?':''} ORDER BY b.sequence LIMIT 1`).get(...(target.live?[target.interviewId,start,target.segmentId!]:[target.interviewId,start])) as BlockRow | undefined;
  }
  async function pump(id: string) {
    while(available()){
      const target=targets.get(id);if(!target)return;authorize(target);
      let epoch=currentEpoch(id);if(epoch && epoch.owner!==owner){need(!alive(epoch.pid,epoch.owner),'BUSY');transact(()=>{epoch!.state='unknown';saveEpoch(epoch!);settleSubmissions(epoch!.id,'unknown');});epoch=undefined;}
      let block:BlockRow|undefined;
      if(epoch){
        block=getBlock(id,epoch.nextSequence);
        const header=block&&blockHeader(block);
        const prior=block&&db.prepare('SELECT state FROM interview_stream_submissions WHERE interview_id=? AND sequence=?').get(id,epoch.nextSequence);
        const tooOld=target.live && (epoch.segmentId!==target.segmentId || target.head-epoch.nextSequence>25);
        if(tooOld || prior&&prior.state!=='retry_ready' || header && (header.segmentId!==epoch.segmentId || header.startSample!==epoch.endSample) || epoch.endSample-epoch.startSample>=7.5*60*60*16000){await endEpoch(epoch,!tooOld);epoch=undefined;block=undefined;}
        else if(!block){
          const seal=db.prepare('SELECT data FROM interview_stream_seals WHERE interview_id=? AND segment_id=?').get(id,epoch.segmentId);
          if(seal && epoch.nextSequence>Number(JSON.parse(String(seal.data)).lastSequence) || host.now()-epoch.lastAudioAt>5000){await endEpoch(epoch,true);epoch=undefined;}
          else return;
        }
      }
      if(!epoch){
        block=nextUnsubmitted(target);if(!block)return;const header=blockHeader(block);
        need(!host.oldAsrBusy(id),'BUSY');
        epoch={...target,id:'epoch_'+randomUUID(),segmentId:header.segmentId,owner,pid:process.pid,startSample:header.startSample,endSample:header.startSample,nextSequence:header.sequence,state:'opening',lastAudioAt:host.now()};
        transact(()=>{need(!currentEpoch(id),'BUSY');saveEpoch(epoch!);});
      }
      if(!block)continue;
      const header=blockHeader(block);need(hash(block.pcm)===header.sha256,'CORRUPT');
      // Commit usage reservation and uncertain-submission intent before ANY cloud call.
      transact(()=>{host.authorizeAudio(target,header.segmentId);const prior=db.prepare('SELECT state FROM interview_stream_submissions WHERE interview_id=? AND sequence=?').get(id,header.sequence);need(!prior||prior.state==='retry_ready','CONFLICT');host.reserveAudio(header.sampleCount/16);
        db.prepare("INSERT INTO interview_stream_submissions VALUES(?,?,?,'possibly_sent') ON CONFLICT(interview_id,sequence) DO UPDATE SET epoch_id=excluded.epoch_id,state=excluded.state").run(id,header.sequence,epoch!.id);
        db.prepare("INSERT INTO interview_stream_attempts VALUES(?,?,?,'possibly_sent')").run(epoch!.id,id,header.sequence);
        epoch!.endSample=header.startSample+header.sampleCount;epoch!.nextSequence=header.sequence+1;epoch!.lastAudioAt=host.now();saveEpoch(epoch!);
      });
      try {
        if(!sockets.has(epoch.id)){const captured=epoch;const socket=await provider!.realtime.openStream({connectionId:epoch.id,offsetMs:Math.floor(epoch.startSample/16),onEvent:value=>receive(captured,value)});if(closed){socket.close();return;}sockets.set(epoch.id,socket);}
        need(available(),'NOT_READY');await sockets.get(epoch.id)!.sendPcm(block.pcm);
        if(closed)return;
        epoch.state='open';transact(()=>{saveEpoch(epoch!);db.prepare("UPDATE interview_stream_submissions SET state='sent' WHERE interview_id=? AND sequence=? AND epoch_id=? AND state='possibly_sent'").run(id,header.sequence,epoch!.id);db.prepare("UPDATE interview_stream_attempts SET state='sent' WHERE epoch_id=? AND sequence=? AND state='possibly_sent'").run(epoch!.id,header.sequence);});
        publish(id,{type:'stream.state',connection:'connected'});
      }catch {await endEpoch(epoch,false);publish(id,{type:'stream.state',connection:'recovering',notice:'转写连接中断，已保存原音保留。'});return;}
    }
  }
  function wake(id: string) {
    if(closed || stopped || running.has(id) || !targets.has(id))return;
    clearTimeout(timers.get(id));
    const task=pump(id).catch(()=>publish(id,{type:'stream.state',connection:'unavailable',notice:'转写暂不可用，已保存原音保留。'})).finally(()=>{
      running.delete(id);if(!closed && !stopped && targets.has(id)){const timer=setTimeout(()=>wake(id),1000);timer.unref();timers.set(id,timer);}
    });running.set(id,task);
  }
  queueMicrotask(()=>{for(const id of targets.keys())wake(id);});
  const engine:InterviewStreamEngine={
    authorize,append,
    state(binding,cursor=0,afterSequence=0){
      authorize(binding);need(natural(cursor)&&natural(afterSequence));
      const receipts=db.prepare('SELECT data FROM interview_stream_receipts WHERE interview_id=? AND sequence>? ORDER BY sequence LIMIT 257').all(binding.interviewId,afterSequence);
      const events=db.prepare('SELECT cursor,id,kind,data FROM interview_stream_events WHERE interview_id=? AND cursor>? ORDER BY cursor LIMIT 129').all(binding.interviewId,cursor);
      const counts=db.prepare("SELECT SUM(CASE WHEN s.sequence IS NULL OR s.state='retry_ready' THEN b.sample_count ELSE 0 END) AS pending,SUM(CASE WHEN s.state IN ('unknown','possibly_sent') THEN b.sample_count ELSE 0 END) AS uncertain FROM interview_stream_blocks b LEFT JOIN interview_stream_submissions s ON b.interview_id=s.interview_id AND b.sequence=s.sequence WHERE b.interview_id=?").get(binding.interviewId)!;
      const unknownEpochs=db.prepare("SELECT s.epoch_id AS id,SUM(b.sample_count) AS samples,MIN(b.start_sample) AS startSample,MAX(b.start_sample+b.sample_count) AS endSample FROM interview_stream_blocks b JOIN interview_stream_submissions s ON b.interview_id=s.interview_id AND b.sequence=s.sequence WHERE b.interview_id=? AND s.state='unknown' GROUP BY s.epoch_id ORDER BY startSample LIMIT 128").all(binding.interviewId).map(row=>({id:String(row.id),samples:Number(row.samples),startSample:Number(row.startSample),endSample:Number(row.endSample)}));
      const selected=events.slice(0,128).map(row=>({cursor:Number(row.cursor),id:String(row.id),kind:row.kind as InterviewStreamEvent['kind'],interviewId:binding.interviewId,payload:JSON.parse(String(row.data)) as Record<string,unknown>}));
      return {schema:INTERVIEW_STREAM_SCHEMA,interviewId:binding.interviewId,available:available(),receipts:receipts.slice(0,256).map(row=>JSON.parse(String(row.data)) as InterviewStreamReceipt),nextSequence:receipts.length>256?JSON.parse(String(receipts[255]!.data)).sequence as number:null,
        events:selected,cursor:selected.at(-1)?.cursor??cursor,hasMoreEvents:events.length>128,pendingSamples:Number(counts.pending??0),unknownSamples:Number(counts.uncertain??0),unknownEpochs,connection:currentEpoch(binding.interviewId)?'connected':available()?'idle':'unavailable'};
    },
    live(binding,segmentId,headSequence){authorize(binding);need(natural(headSequence)&&typeof segmentId==='string');transact(()=>host.authorizeAudio(binding,segmentId,true));
      targetSaved({...binding,segmentId,head:headSequence,live:true});wake(binding.interviewId);
    },
    seal(binding,seal){authorize(binding);need(typeof seal.segmentId==='string' && natural(seal.lastSequence)&&natural(seal.endSample)&&['pause','stop','interrupted'].includes(seal.reason)&&Number.isFinite(Date.parse(seal.endedAt)));
      const missing=transact(()=>{host.authorizeAudio(binding,seal.segmentId);const old=db.prepare('SELECT data FROM interview_stream_seals WHERE interview_id=? AND segment_id=?').get(binding.interviewId,seal.segmentId);
        if(old)need(canonical(JSON.parse(String(old.data)))===canonical(seal),'CONFLICT');
        const rows=db.prepare('SELECT metadata FROM interview_stream_blocks WHERE interview_id=? AND segment_id=? ORDER BY sequence').all(binding.interviewId,seal.segmentId).map(blockHeader);
        const first=seal.firstSequence??(rows[0]?rows[0].sequence-rows[0].segmentSequence+1:1),start=seal.startSample;
        need(natural(first)&&first>0&&first<=seal.lastSequence+1 && (start===undefined||natural(start)&&start<=seal.endSample));
        let absent=seal.lastSequence-first+1;
        for(const row of rows){need(row.sequence>=first&&row.sequence<=seal.lastSequence && row.segmentSequence===row.sequence-first+1 && row.startSample+row.sampleCount<=seal.endSample,'CONFLICT');absent--;}
        if(rows[0]?.segmentSequence===1&&start!==undefined)need(rows[0].startSample===start,'CONFLICT');
        if(absent===0){need(rows.length?rows.at(-1)!.startSample+rows.at(-1)!.sampleCount===seal.endSample:start===seal.endSample||seal.lastSequence===0,'CONFLICT');}
        if(!old)db.prepare('INSERT INTO interview_stream_seals VALUES(?,?,?)').run(binding.interviewId,seal.segmentId,JSON.stringify(seal));return absent;
      });
      const target=targets.get(binding.interviewId);if(!target?.live || target.segmentId===seal.segmentId)targetSaved({...binding,head:seal.lastSequence,live:false});wake(binding.interviewId);
      return {complete:missing===0,missing};
    },
    retryUnknown(binding,input){
      authorize(binding);need(input.confirmed===true && /^[A-Za-z0-9_-]{1,160}$/.test(input.operationId)&&/^[A-Za-z0-9_-]{1,160}$/.test(input.epochId));
      const retryReceipt=transact(()=>{
        const prior=db.prepare('SELECT data FROM interview_stream_retries WHERE operation_id=?').get(input.operationId);
        if(prior){const saved=JSON.parse(String(prior.data)) as InterviewStreamBinding & {epochId:string;samples:number};need(saved.actor===binding.actor&&saved.classId===binding.classId&&saved.interviewId===binding.interviewId&&saved.epochId===input.epochId,'CONFLICT');return {operationId:input.operationId,epochId:input.epochId,samples:saved.samples};}
        need(available()&&!targets.get(binding.interviewId)?.live,'NOT_READY');
        const rows=db.prepare("SELECT b.segment_id,b.sequence,b.sample_count FROM interview_stream_blocks b JOIN interview_stream_submissions s ON b.interview_id=s.interview_id AND b.sequence=s.sequence WHERE b.interview_id=? AND s.epoch_id=? AND s.state='unknown' ORDER BY b.sequence").all(binding.interviewId,input.epochId);
        need(rows.length,'NOT_READY');let samples=0;
        for(const row of rows){const segmentId=String(row.segment_id);host.authorizeAudio(binding,segmentId);need(db.prepare('SELECT 1 FROM interview_stream_seals WHERE interview_id=? AND segment_id=?').get(binding.interviewId,segmentId),'NOT_READY');samples+=Number(row.sample_count);}
        // Preserve the uncertain attempt forever; the current claim becomes eligible
        // only after this explicit, idempotent, user-confirmed authorization.
        db.prepare("INSERT OR IGNORE INTO interview_stream_attempts SELECT epoch_id,interview_id,sequence,state FROM interview_stream_submissions WHERE interview_id=? AND epoch_id=?").run(binding.interviewId,input.epochId);
        db.prepare("UPDATE interview_stream_submissions SET state='retry_ready' WHERE interview_id=? AND epoch_id=? AND state='unknown'").run(binding.interviewId,input.epochId);
        db.prepare('INSERT INTO interview_stream_retries VALUES(?,?,?)').run(input.operationId,binding.interviewId,JSON.stringify({...binding,epochId:input.epochId,samples,sequences:rows.map(row=>Number(row.sequence))}));
        return {operationId:input.operationId,epochId:input.epochId,samples};
      });
      if(!targets.get(binding.interviewId)?.live)targetSaved({...binding,head:0,live:false});wake(binding.interviewId);return {...engine.state(binding),retryReceipt};
    },
    exportAudio(binding,segmentId,startSample,endSample){
      need(!closed,'NOT_READY');host.authorizeStream(binding,true);
      need(typeof segmentId==='string'&&natural(startSample)&&natural(endSample)&&endSample>startSample&&(endSample-startSample)*2<=0xffffffff-36);
      const bounds=db.prepare('SELECT MIN(start_sample) AS first,MAX(start_sample+sample_count) AS last,SUM(MIN(start_sample+sample_count,?)-MAX(start_sample,?)) AS samples FROM interview_stream_blocks WHERE interview_id=? AND segment_id=? AND start_sample<? AND start_sample+sample_count>?').get(endSample,startSample,binding.interviewId,segmentId,endSample,startSample)!;
      need(Number(bounds.first)<=startSample&&Number(bounds.last)>=endSample&&Number(bounds.samples)===endSample-startSample,'NOT_READY');
      const length=(endSample-startSample)*2,header=pcmWaveBytes(new Uint8Array(2)).slice(0,44),view=new DataView(header.buffer,header.byteOffset,header.byteLength);view.setUint32(4,length+36,true);view.setUint32(40,length,true);
      async function* bytes(){yield header;let position=startSample;
        while(position<endSample){host.authorizeStream(binding,true);
          const rows=db.prepare('SELECT metadata,pcm FROM interview_stream_blocks WHERE interview_id=? AND segment_id=? AND start_sample<? AND start_sample+sample_count>? ORDER BY start_sample LIMIT 128').all(binding.interviewId,segmentId,endSample,position) as unknown as BlockRow[];
          need(rows.length,'NOT_READY');for(const row of rows){const meta=blockHeader(row);need(meta.startSample<=position&&hash(row.pcm)===meta.sha256,'CORRUPT');const through=Math.min(endSample,meta.startSample+meta.sampleCount);yield row.pcm.subarray((position-meta.startSample)*2,(through-meta.startSample)*2);position=through;}
        }
      }return {byteLength:length+44,bytes:bytes()};
    },
    subscribe(binding,listener){authorize(binding);let set=listeners.get(binding.interviewId);if(!set){set=new Set();listeners.set(binding.interviewId,set);}set.add(listener);return()=>{set!.delete(listener);if(!set!.size)listeners.delete(binding.interviewId);};},
    stopClaiming(){stopped=true;for(const timer of timers.values())clearTimeout(timer);},
    async idle(){await Promise.allSettled([...running.values()]);},
    close(){if(closed)return;stopped=true;for(const timer of timers.values())clearTimeout(timer);for(const socket of sockets.values())socket.close();sockets.clear();
      transact(()=>{for(const row of db.prepare("SELECT data FROM interview_stream_epochs WHERE state IN ('opening','open')").all()){const epoch=JSON.parse(String(row.data)) as Epoch;if(epoch.owner===owner){epoch.state='unknown';saveEpoch(epoch);settleSubmissions(epoch.id,'unknown');}}});closed=true;living.delete(owner);listeners.clear();
    },
  };
  return engine;
}
