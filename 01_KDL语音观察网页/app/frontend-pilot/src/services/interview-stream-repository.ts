import { registerRepositoryWriter } from './origin-write-fence.ts';
import { openInterviewRepository, type OpenInterviewRepositoryOptions } from './interview-repository.ts';
import { interviewError, interviewHash, requireInterview, validateInterviewSession } from '../../../fusion/interview-session.mjs';
import { INTERVIEW_PCM_DATABASE, INTERVIEW_PCM_FORMAT, pcmWaveBytes, wavePcmBytes, validateAudioBlock,
  type InterviewAudioBlock, type InterviewStreamEvent, type InterviewStreamReceipt } from '../../../contracts/interview-stream-contracts.ts';
import type { InterviewSession, InterviewStore, InterviewChunk, InterviewSegment, InterviewTurn } from './interview-types.ts';
import type { InterviewLiveTask } from './interview-transcription.ts';

type Header = InterviewSession & { scope: string };
type BlockRow = InterviewAudioBlock & { scope: string; waveSha256: string };
type Part<T> = T & { scope: string; interviewId: string };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const sha = async (bytes: ArrayBuffer) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(n => n.toString(16).padStart(2, '0')).join('');
const requests = <T>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
const identity = (row: InterviewSession) => [row.id, row.classId, row.observerId, row.createdAt, row.captureFormat];
const withoutAudio = (value: unknown): void => {
  if (!value || typeof value !== 'object') return;
  if (value instanceof Blob || value instanceof ArrayBuffer || ArrayBuffer.isView(value)) throw interviewError('INTERVIEW_STREAM_METADATA_AUDIO');
  for (const child of Object.values(value)) withoutAudio(child);
};
const cleanPart = <T>(row: Part<T>): T => { const { scope: _scope, interviewId: _id, ...part } = row; return part as T; };

/** Immutable PCM rows. Metadata writes never read, clone or rewrite old audio. */
export async function openInterviewStreamRepository({ scope, factory = globalThis.indexedDB, name = INTERVIEW_PCM_DATABASE }: OpenInterviewRepositoryOptions): Promise<InterviewStore> {
  const guard = await registerRepositoryWriter(name);
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(name, 1); let rejected = false;
    request.onupgradeneeded = () => {
      const database = request.result;
      database.createObjectStore('sessions', { keyPath: ['scope', 'id'] }).createIndex('scope', 'scope');
      for (const table of ['segments', 'turns', 'tasks']) database.createObjectStore(table, { keyPath: ['scope','interviewId','id'] }).createIndex('interview', ['scope','interviewId']);
      const blocks = database.createObjectStore('blocks', { keyPath: ['scope','interviewId','sequence'] });
      blocks.createIndex('identity', ['scope','interviewId','id'], { unique: true });
      blocks.createIndex('time', ['scope','interviewId','startSample'], { unique: true });
      database.createObjectStore('receipts', { keyPath: ['scope','interviewId','sequence'] });
      database.createObjectStore('events', { keyPath: ['scope','interviewId','cursor'] });
      database.createObjectStore('checkpoints', { keyPath: ['scope','interviewId'] });
    };
    request.onblocked = () => { rejected = true; reject(interviewError('INTERVIEW_STORAGE_BLOCKED')); };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => { if (rejected) { request.result.close(); return; } request.result.onversionchange = () => guard.close(request.result); resolve(request.result); };
  }).catch(error => { guard.close(); throw error; });
  function transaction<T>(tables: string[], mode: IDBTransactionMode, action: (tx: IDBTransaction, done: (result: T) => void, fail: (error: unknown) => void) => void): Promise<T> {
    return new Promise((resolve, reject) => {
      let result: T, failure: unknown;
      const tx = guard.transaction(db, tables, mode);
      tx.oncomplete = () => resolve(result); tx.onerror = () => { failure ||= tx.error; };
      tx.onabort = () => reject(failure || tx.error || interviewError('INTERVIEW_STORAGE_FAILED'));
      const fail = (error: unknown) => { failure = error; try { tx.abort(); } catch { reject(error); } };
      try { action(tx, value => { result = value; }, fail); } catch (error) { fail(error); }
    });
  }
  function getRow<T>(table: string, key: IDBValidKey): Promise<T | undefined> {
    return transaction([table], 'readonly', (tx, done, fail) => { void requests(tx.objectStore(table).get(key) as IDBRequest<T | undefined>).then(done, fail); });
  }
  async function get(id: string, turns = true): Promise<InterviewSession | null> {
    return transaction(['sessions','segments',...(turns ? ['turns','tasks'] : [])], 'readonly', (tx, done, fail) => {
      const header = requests(tx.objectStore('sessions').get([scope,id]) as IDBRequest<Header | undefined>);
      const segments = requests(tx.objectStore('segments').index('interview').getAll([scope,id]) as IDBRequest<Part<InterviewSegment>[]>);
      const words = turns ? requests(tx.objectStore('turns').index('interview').getAll([scope,id]) as IDBRequest<Part<InterviewTurn>[]>) : Promise.resolve([]);
      const tasks=turns?requests(tx.objectStore('tasks').index('interview').getAll([scope,id]) as IDBRequest<Part<InterviewLiveTask>[]>):Promise.resolve([]);
      void Promise.all([header,segments,words,tasks]).then(([row,parts,lines,tasks]) => {
        if (!row) { done(null); return; }
        const { scope: _scope, ...session } = row;
        // Local first texts may have no word timing. Their recorded task ranges
        // still order short answers, including ones saved by older versions.
        const starts = new Map(tasks.map(task => [task.turnId, task.startMs]));
        const startOf = (turn: InterviewTurn) => turn.audio?.startMs ?? starts.get(turn.id) ?? Infinity;
        done({ ...session,...(session.liveTranscription?{liveTranscription:{...session.liveTranscription,tasks:tasks.map(cleanPart).sort((a,b)=>a.startMs-b.startMs)}}:{}),segments: parts.map(cleanPart).sort((a,b) => a.startMs-b.startMs || a.startedAt.localeCompare(b.startedAt)),
          document: { ...session.document, turns: lines.map(cleanPart).sort((a,b) => startOf(a)-startOf(b) || a.id.localeCompare(b.id)) } });
      }, fail);
    });
  }
  const localWriters = new Map<string, Promise<unknown>>();
  async function locked<T>(id: string, work: () => Promise<T>): Promise<T> {
    const key = 'kdl-interview-storage:' + JSON.stringify([name,scope,id]);
    if (typeof globalThis.navigator?.locks?.request === 'function') return navigator.locks.request(key, { mode: 'exclusive' }, work);
    const previous = localWriters.get(id) ?? Promise.resolve(), pending = previous.catch(() => {}).then(work); localWriters.set(id,pending);
    try { return await pending; } finally { if (localWriters.get(id) === pending) localWriters.delete(id); }
  }
  async function save(session: InterviewSession, expectedRevision: number, prior: InterviewSession | null): Promise<InterviewSession> {
    validateInterviewSession(session); withoutAudio(session);
    requireInterview(session.captureFormat === INTERVIEW_PCM_FORMAT && (!prior || same(identity(prior),identity(session))), 'INTERVIEW_IMMUTABLE_SOURCE');
    if (!prior) requireInterview(expectedRevision === 0 && !session.chunkCount && !session.byteLength, 'INTERVIEW_INVALID');
    const saved = { ...structuredClone(session), revision: expectedRevision+1, updatedAt: new Date().toISOString() };
    const header: Header = { ...saved, scope, segments: [], document: { ...saved.document, turns: [] },...(saved.liveTranscription?{liveTranscription:{...saved.liveTranscription,tasks:[]}}:{}) };
    await transaction<void>(['sessions','segments','turns','tasks'], 'readwrite', (tx, done, fail) => {
      const table = tx.objectStore('sessions'), request = table.get([scope,session.id]) as IDBRequest<Header | undefined>;
      request.onsuccess = () => { try {
        requireInterview((request.result?.revision ?? 0) === expectedRevision, 'INTERVIEW_REVISION_CONFLICT');
        // Existing source parts cannot disappear through a metadata edit.
        requireInterview((prior?.segments ?? []).every(row => saved.segments.some(next => next.id === row.id)), 'INTERVIEW_IMMUTABLE_SOURCE');
        requireInterview((prior?.document.turns ?? []).every(row => saved.document.turns.some(next => next.id === row.id)), 'INTERVIEW_IMMUTABLE_SOURCE');
        for (const segment of saved.segments) if (!same(prior?.segments.find(row => row.id === segment.id),segment)) tx.objectStore('segments').put({ ...segment,scope,interviewId:session.id });
        for (const turn of saved.document.turns) {
          const old = prior?.document.turns.find(row => row.id === turn.id);
          requireInterview(!old?.firstFinal || same(old.firstFinal,turn.firstFinal), 'INTERVIEW_FIRST_TEXT_IMMUTABLE');
          if (!same(old,turn)) tx.objectStore('turns').put({ ...turn,scope,interviewId:session.id });
        }
        requireInterview((prior?.liveTranscription?.tasks??[]).every(row=>saved.liveTranscription?.tasks.some(next=>next.id===row.id)),'INTERVIEW_IMMUTABLE_SOURCE');
        for(const task of saved.liveTranscription?.tasks??[])if(!same(prior?.liveTranscription?.tasks.find(row=>row.id===task.id),task))tx.objectStore('tasks').put({...task,scope,interviewId:session.id});
        table.put(header); done();
      } catch(error) { fail(error); } };
    });
    return saved;
  }
  async function blocks(id: string, options: { afterSequence?: number; throughSequence?: number; segmentId?: string; limit?: number; startSample?: number; endSample?: number } = {}): Promise<BlockRow[]> {
    const limit = options.limit ?? 128;
    requireInterview(Number.isSafeInteger(limit) && limit > 0 && limit <= 300000, 'INTERVIEW_STREAM_RANGE_INVALID');
    const rows = await transaction<BlockRow[]>(['blocks'], 'readonly', (tx,done,fail) => {
      const byTime = options.startSample !== undefined || options.endSample !== undefined;
      const index = byTime ? tx.objectStore('blocks').index('time') : tx.objectStore('blocks');
      const low = byTime ? Math.max(0,(options.startSample ?? 0)-3200) : (options.afterSequence ?? 0)+1;
      const high = byTime ? options.endSample ?? Number.MAX_SAFE_INTEGER : options.throughSequence ?? Number.MAX_SAFE_INTEGER;
      if (high < low) { done([]); return; }
      const found: BlockRow[] = [], cursor = index.openCursor(IDBKeyRange.bound([scope,id,low],[scope,id,high]));
      cursor.onsuccess = () => { try {
        const current = cursor.result; if (!current) { done(found); return; }
        const row = current.value as BlockRow;
        if ((!options.segmentId || row.segmentId === options.segmentId) && row.sequence > (options.afterSequence ?? 0)
          && row.sequence <= (options.throughSequence ?? Infinity) && row.startSample + row.sampleCount > (options.startSample ?? -1)
          && row.startSample < (options.endSample ?? Infinity)) found.push(row);
        if (found.length >= limit) done(found); else current.continue();
      } catch(error) { fail(error); } };
    });
    for (const row of rows) { validateAudioBlock(row); requireInterview(await sha(row.pcm) === row.sha256, 'INTERVIEW_AUDIO_CORRUPT'); }
    return rows;
  }
  async function chunk(row: BlockRow): Promise<InterviewChunk> {
    const bytes = pcmWaveBytes(row.pcm), blob = new Blob([bytes], { type: 'audio/wav' });
    requireInterview(await interviewHash(blob) === row.waveSha256, 'INTERVIEW_AUDIO_CORRUPT');
    return { id:row.id, interviewId:row.interviewId, segmentId:row.segmentId, sequence:row.sequence,segmentSequence:row.segmentSequence,
      startMs:row.startSample/16,endMs:(row.startSample+row.sampleCount)/16,capturedAt:row.capturedAt,mimeType:'audio/wav',byteLength:blob.size,
      sha256:row.waveSha256,blob,pcmSha256:row.sha256,startSample:row.startSample,sampleCount:row.sampleCount };
  }
  const store: InterviewStore = { scope, get, getMetadata:get,
    async list() {
      const ids = await transaction<IDBValidKey[]>(['sessions'],'readonly',(tx,done,fail) => { void requests(tx.objectStore('sessions').index('scope').getAllKeys(scope)).then(done,fail); });
      const rows = await Promise.all(ids.map(key => get(String((key as IDBValidKey[])[1]))));
      return rows.filter((row): row is InterviewSession => !!row).sort((a,b) => b.createdAt.localeCompare(a.createdAt));
    },
    saveSession: (session, options = {}) => locked(session.id,async () => save(session,options.expectedRevision ?? session.revision,await get(session.id))),
    updateSession: (id,transform) => locked(id,async () => { const current = await get(id); requireInterview(current,'INTERVIEW_NOT_FOUND'); return save(transform(structuredClone(current)),current.revision,current); }),
    async getChunks(id,options = {}) {
      let rows: BlockRow[];
      if (options.chunkIds) {
        requireInterview(new Set(options.chunkIds).size === options.chunkIds.length,'INTERVIEW_STREAM_RANGE_INVALID');
        rows = await transaction(['blocks'],'readonly',(tx,done,fail) => { void Promise.all(options.chunkIds!.map(chunkId => requests(tx.objectStore('blocks').index('identity').get([scope,id,chunkId]) as IDBRequest<BlockRow | undefined>)))
          .then(found => done(found.filter((row): row is BlockRow => !!row)),fail); });
        rows = rows.filter(row => (!options.segmentId || row.segmentId === options.segmentId) && row.sequence <= (options.throughSequence ?? Infinity)
          && (row.startSample+row.sampleCount)/16 > (options.startMs ?? -1) && row.startSample/16 < (options.endMs ?? Infinity));
        for (const row of rows) { validateAudioBlock(row); requireInterview(await sha(row.pcm) === row.sha256,'INTERVIEW_AUDIO_CORRUPT'); }
      } else rows = await blocks(id,{ segmentId:options.segmentId,throughSequence:options.throughSequence,startSample:options.startMs === undefined ? undefined : options.startMs*16,endSample:options.endMs === undefined ? undefined : options.endMs*16,limit:300000 });
      return Promise.all(rows.sort((a,b) => a.sequence-b.sequence).map(chunk));
    },
    async appendChunk(id,value) {
      const bytes = await value.blob.arrayBuffer(), pcm = wavePcmBytes(bytes);
      requireInterview(value.interviewId === id && await interviewHash(value.blob) === value.sha256,'INTERVIEW_CHUNK_INVALID');
      const block: BlockRow = { scope,interviewId:id,segmentId:value.segmentId,id:value.id,sequence:value.sequence,segmentSequence:value.segmentSequence,
        startSample:Math.round(value.startMs*16),sampleCount:pcm.byteLength/2,capturedAt:value.capturedAt,sha256:await sha(pcm),waveSha256:value.sha256,format:INTERVIEW_PCM_FORMAT,pcm };
      validateAudioBlock(block); requireInterview((block.startSample+block.sampleCount)/16 === value.endMs,'INTERVIEW_CHUNK_SEQUENCE');
      return locked(id,async () => {
        const duplicate = await transaction<boolean>(['sessions','segments','blocks'],'readwrite',(tx,done,fail) => {
          const table = tx.objectStore('blocks'), original = table.get([scope,id,block.sequence]) as IDBRequest<BlockRow | undefined>;
          original.onsuccess = () => { try {
            if (original.result) {
              const { pcm:_old, ...before } = original.result, { pcm:_next,...after } = block;
              requireInterview(same(before,after),'INTERVIEW_CHUNK_CONFLICT'); done(true); return;
            }
            const headers = tx.objectStore('sessions'), parts = tx.objectStore('segments');
            const headerRequest = headers.get([scope,id]) as IDBRequest<Header | undefined>;
            headerRequest.onsuccess = () => { try {
              const header = headerRequest.result; requireInterview(header && header.chunkCount+1 === block.sequence,'INTERVIEW_CHUNK_SEQUENCE');
              const partRequest = parts.get([scope,id,block.segmentId]) as IDBRequest<Part<InterviewSegment> | undefined>;
              partRequest.onsuccess = () => { try {
                const segment = partRequest.result;
                requireInterview(segment && segment.state !== 'complete' && segment.chunkCount+1 === block.segmentSequence && segment.endMs*16 === block.startSample,'INTERVIEW_CHUNK_SEQUENCE');
                const endMs = (block.startSample+block.sampleCount)/16;
                table.add(block); parts.put({ ...segment,chunkCount:segment.chunkCount+1,endMs,mimeType:'audio/wav' });
                headers.put({ ...header,revision:header.revision+1,updatedAt:new Date().toISOString(),chunkCount:header.chunkCount+1,byteLength:header.byteLength+value.byteLength,durationMs:endMs }); done(false);
              } catch(error) { fail(error); } };
            } catch(error) { fail(error); } };
          } catch(error) { fail(error); } };
        });
        const saved = await getRow<BlockRow>('blocks',[scope,id,block.sequence]);
        requireInterview(saved && saved.sha256 === block.sha256 && await sha(saved.pcm) === block.sha256,'INTERVIEW_AUDIO_READBACK_FAILED');
        const session = await get(id,false); requireInterview(session,'INTERVIEW_NOT_FOUND');
        return { session,chunk:value,duplicate,durable:true as const };
      });
    },
    stream: {
      head: id => get(id,false),
      blocks: async (id,options) => (await blocks(id,options)).map(({scope:_scope,waveSha256:_wave,...block}) => block),
      async acknowledge(id,receipts) {
        await transaction<void>(['receipts','blocks'],'readwrite',(tx,done,fail) => {
          let pending = receipts.length; if (!pending) { done(); return; }
          for (const receipt of receipts) {
            const request = tx.objectStore('blocks').get([scope,id,receipt.sequence]) as IDBRequest<BlockRow | undefined>;
            request.onsuccess = () => { try { const block = request.result;
              requireInterview(block && ['sha256','segmentId','sampleCount','startSample'].every(key => block[key as keyof BlockRow] === receipt[key as keyof InterviewStreamReceipt]),'INTERVIEW_STREAM_ACK_CONFLICT');
              tx.objectStore('receipts').put({ ...receipt,scope,interviewId:id }); if (!--pending) done();
            } catch(error) { fail(error); } };
          }
        });
      },
      acknowledged: (id,sequences) => transaction(['receipts'],'readonly',(tx,done,fail) => { void Promise.all(sequences.map(sequence => requests(tx.objectStore('receipts').get([scope,id,sequence]))))
        .then(rows => done(new Set(sequences.filter((_seq,index) => !!rows[index]))),fail); }),
      async saveEvent(id,event) {
        requireInterview(event.interviewId === id && Number.isSafeInteger(event.cursor) && event.cursor>0,'INTERVIEW_STREAM_EVENT_INVALID'); withoutAudio(event);
        return transaction<boolean>(['events','checkpoints'],'readwrite',(tx,done,fail) => {
          const table=tx.objectStore('events'), request=table.get([scope,id,event.cursor]);
          request.onsuccess=()=>{ try {
            if(request.result){ const {scope:_scope,...saved}=request.result as InterviewStreamEvent & {scope:string}; requireInterview(same(saved,event),'INTERVIEW_STREAM_EVENT_CONFLICT'); done(false); return; }
            table.add({...event,scope});
            const checkpoints=tx.objectStore('checkpoints'), checkpoint=checkpoints.get([scope,id]);
            checkpoint.onsuccess=()=>{ checkpoints.put({scope,interviewId:id,cursor:Math.max(event.cursor,Number(checkpoint.result?.cursor)||0)}); done(true); };
          }catch(error){fail(error);} };
        });
      },
      cursor: async id => (await getRow<{cursor:number}>('checkpoints',[scope,id]))?.cursor ?? 0,
    },
    close(){guard.close(db);},
  };
  store.listMetadata=store.list; return store;
}

/** New/legacy records coexist; no copy, upgrade or rewrite of legacy databases. */
export async function openCompatibleInterviewRepository(options: OpenInterviewRepositoryOptions): Promise<InterviewStore> {
  const legacy=await openInterviewRepository(options);
  const modern=await openInterviewStreamRepository({...options,name:options.name ? options.name+'-stream-v1' : INTERVIEW_PCM_DATABASE}).catch(error=>{legacy.close();throw error;});
  const owners=new Map<string,InterviewStore>();
  async function owner(id:string){ const cached=owners.get(id); if(cached)return cached;
    const store=await modern.getMetadata!(id)?modern:legacy; owners.set(id,store);return store; }
  return {scope:options.scope,
    get:async id=>(await owner(id)).get(id),getMetadata:async id=>{const store=await owner(id);return (store.getMetadata??store.get)(id);},
    list:async()=>[...await legacy.list(),...await modern.list()].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)),
    listMetadata:async()=>[...await (legacy.listMetadata??legacy.list)(),...await modern.list()].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)),
    async saveSession(session,saveOptions){const store=session.captureFormat===INTERVIEW_PCM_FORMAT?modern:legacy;
      const other=store===modern?legacy:modern;requireInterview(!await other.getMetadata!(session.id),'INTERVIEW_IMMUTABLE_SOURCE');
      const saved=await store.saveSession(session,saveOptions);owners.set(session.id,store);return saved;},
    updateSession:async(id,transform)=>(await owner(id)).updateSession(id,transform),
    getChunks:async(id,range)=>(await owner(id)).getChunks(id,range),appendChunk:async(id,chunk)=>(await owner(id)).appendChunk(id,chunk),
    stream:modern.stream,close(){modern.close();legacy.close();},
  };
}
