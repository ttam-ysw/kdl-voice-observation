import { interviewLiveJournal, interviewTaskAudio } from './interview-transcription.ts';
import { createHttpTransport, HttpTransportError } from './http-transport.ts';
import { canonical as originalCanonical, digest } from '../../../data/value.mjs';
import { interviewHash } from '../../../fusion/interview-session.mjs';
import { fullInterview } from '../interview-types.ts';
import { syncObject, syncError, syncMessage, withSyncOwner } from './sync-types.ts';
import type { InterviewSession, InterviewTurn, InterviewIdentity } from './interview-types.ts';
import type { InterviewSyncOptions, InterviewSyncJournal, InterviewSyncOperation, InterviewOperationEffect, SyncInterview, SyncInterviewStore, SyncRemoteInterview, InterviewSyncResult } from './sync-types.ts';
const SCHEMA = 'kdl.interview.v1';
const failure = syncError;
const canonical = (value: unknown): string => originalCanonical(value) ?? 'undefined';
const query = (classId: string, interviewId?: string, chunkId?: string) => new URLSearchParams({ classId, ...(interviewId ? {interviewId}:{}), ...(chunkId ? {chunkId}:{}) });
const detailPath = (classId: string, id?: string) => '/api/online/interviews?' + query(classId,id);
const audioPath = (classId: string, id: string, chunkId: string) => '/api/online/interviews/audio?' + query(classId,id,chunkId);
const metadata = (chunk: object) => Object.fromEntries(['id','interviewId','segmentId','sequence','segmentSequence','startMs','endMs','capturedAt','mimeType','byteLength','sha256'].map(key=>[key,(chunk as Record<string,unknown>)[key]]));
const normalizedIdentity = (value: InterviewIdentity | null) => value == null ? null : value.kind === 'unrelated' ? {kind:'unrelated'} : {kind:value.kind,id:value.id};
const documentHash = async (session: InterviewSession) => (await digest(new TextEncoder().encode(canonical(session.document)))).value;
const actions = new Set(['create','setState','registerChunk','addManualTurn','addAsrTurn','reviseTurn','bindSpeaker','saveEvidence','deferSpeaker','saveOutline','classify','followup']);
function journal(value: unknown): InterviewSyncJournal {
  if (value === undefined || value === null) return {operations:{},baselines:{},segmentCaptures:{}};
  if (!syncObject(value)) throw failure('INTERVIEW_SYNC_JOURNAL', '本机同步日志无法核对，请保留原始资料。');
  const operations=value.operations??{},baselines=value.baselines??{},segmentCaptures=value.segmentCaptures??{};
  if (!syncObject(operations)||!syncObject(baselines)||!syncObject(segmentCaptures)) throw failure('INTERVIEW_SYNC_JOURNAL','本机同步日志无法核对。');
  for (const op of Object.values(operations)) if (!syncObject(op)||typeof op.operationId!=='string'||!op.operationId||typeof op.action!=='string'||!actions.has(op.action)||!syncObject(op.payload)||typeof op.done!=='boolean'
    || op.effect!=null&&(!syncObject(op.effect)||!['outline','text','identity','evidence'].includes(String(op.effect.field))||typeof op.effect.local!=='string'
      || op.effect.field!=='outline'&&(typeof op.effect.key!=='string'||typeof op.effect.turnId!=='string'))) throw failure('INTERVIEW_SYNC_JOURNAL','原同步命令无法核对，请保留原始日志。');
  for(const item of Object.values(baselines))if(!syncObject(item)||typeof item.local!=='string'||typeof item.remote!=='string')throw failure('INTERVIEW_SYNC_JOURNAL','原同步版本无法核对。');
  for(const item of Object.values(segmentCaptures))if(!syncObject(item)||typeof item.captureId!=='string'||typeof item.startedAt!=='string')throw failure('INTERVIEW_SYNC_JOURNAL','原采集来源无法核对。');
  return {...value,operations:structuredClone(operations) as Record<string,InterviewSyncOperation>,baselines:structuredClone(baselines) as InterviewSyncJournal['baselines'],segmentCaptures:structuredClone(segmentCaptures) as InterviewSyncJournal['segmentCaptures']};
}
export async function interviewSyncPending(session: InterviewSession) {
  const sync = session.onlineSync === undefined ? undefined : journal(session.onlineSync);
  if (!sync && session.status === 'idle' && !session.chunkCount && !session.document?.turns?.length) return false;
  return !sync || !!sync.error || ['starting', 'recording'].includes(session.status)
    || session.chunkCount !== sync.syncedChunkCount || sync.syncedStatus !== session.status
    || Object.values(sync.operations || {}).some(operation => !operation.done)
    || sync.syncedDocumentHash !== await documentHash(session);
}

/** The local interview store is the durable outbox. Unknown HTTP outcomes reuse
 * the exact saved operation rather than creating another interview or turn. */
export function createOnlineInterviewSync({ classId, memberId, deviceId, localSessionId,
  getCsrfToken, fetcher = globalThis.fetch, timeoutMs = 15000, isCurrent = () => true, locks }: InterviewSyncOptions) {
  if (!classId || !memberId || !deviceId || typeof getCsrfToken !== 'function') throw failure('INTERVIEW_SYNC_CONFIG', '访谈共享尚未准备好。');
  const transport = createHttpTransport({ fetcher, timeoutMs });
  let queue: Promise<unknown> = Promise.resolve(), stopped = false;
  const requests = new Set<AbortController>();
  const enqueue = <T>(id: string, action: () => Promise<T>): Promise<T> => { const next = queue.then(() => withSyncOwner(JSON.stringify(['interviews', classId, memberId, id]), { locks }, active, action)); queue = next.catch(() => {}); return next; };
  function active() { if (!isCurrent()) throw failure('INTERVIEW_SYNC_SCOPE_CHANGED', '当前账号或课堂已变化，访谈补传已暂停。'); if (stopped) throw failure('INTERVIEW_SYNC_STOPPED', '访谈补传已暂停，原音仍在本机。'); }
  const readPath=(session:SyncInterview)=>session.captureFormat==='pcm16-stream-v1'?'/api/online/interviews/stream-derived?'+new URLSearchParams({classId,interviewId:session.id}):detailPath(classId,session.id);
  async function request(path: string, { method = 'GET', body, mimeType, timeoutMs: requestTimeoutMs }: { method?: string; body?: unknown; mimeType?: string; timeoutMs?: number } = {}): Promise<Record<string, unknown>> {
    active(); const controller = new AbortController(); requests.add(controller);
    try {
      const response = await transport.request({ path, method, signal: controller.signal, isCurrent: () => { active(); return true; },
        ...(requestTimeoutMs === undefined ? {} : { timeoutMs: requestTimeoutMs }),
        ...(method === 'GET' ? {} : { csrfToken: async () => { const token = await getCsrfToken(); active(); if (!token) throw failure('INTERVIEW_SYNC_SESSION', '请重新连接课堂后补传访谈。'); return token; } }),
        ...(mimeType ? { body: body as Blob, mimeType } : { json: body }) });
      active(); const value = response.value;
      if (!syncObject(value)) throw failure('INTERVIEW_SYNC_RECEIPT', '访谈保存回执不完整，原资料仍在本机。');
      if (!response.ok) { const error = syncObject(value.error) ? value.error : {}; throw Object.assign(failure(typeof error.code === 'string' ? error.code : 'INTERVIEW_SYNC_REQUEST', typeof error.message === 'string' ? error.message : '访谈共享暂未完成，原音仍在本机。', response.status),
        { uncertain: response.status >= 500 || ['unknown','outcome_unknown','result_unknown'].includes(String(error.outcome)), outcome: typeof error.outcome === 'string' ? error.outcome : '' }); }
      if (path === '/api/m014/ack' ? value.ok !== true : value.schema !== (path.startsWith('/api/online/interviews/stream-') ? 'kdl.interview.stream.v1' : path === '/api/online/interviews/speech' ? 'kdl.interview.speech.v1' : SCHEMA)) throw failure('INTERVIEW_SYNC_RECEIPT', '访谈保存回执不完整，原资料仍在本机。');
      return value;
    } catch (error) {
      active();
      if (error instanceof HttpTransportError) throw Object.assign(failure(error.kind === 'timeout' ? 'INTERVIEW_SYNC_TIMEOUT' : 'INTERVIEW_SYNC_RECEIPT', error.kind === 'network' && error.cause instanceof Error ? error.cause.message : '访谈保存尚未收到完整回执，请稍后核对原操作。', error.status), { uncertain: error.uncertain, outcome: error.outcome });
      throw error;
    } finally { requests.delete(controller); }
  }
  function verify(value: unknown, session: SyncInterview): SyncRemoteInterview {
    const remote = fullInterview(value, classId, session.id);
    if (!syncObject(value) || remote.authorId !== memberId || value.deviceId !== deviceId || value.lastSequence !== null && !Number.isSafeInteger(value.lastSequence)
      || remote.chunks.some(chunk => { const row = chunk as unknown as Record<string, unknown>; return typeof row.capturedAt !== 'string' || row.durationMethod !== 'capture_clock'; }))
      throw failure('INTERVIEW_SYNC_RECEIPT', '访谈回执与本机来源不一致，已保留本机资料。');
    return { ...remote, deviceId: String(value.deviceId), lastSequence: value.lastSequence === null ? null : Number(value.lastSequence), chunks: remote.chunks as SyncRemoteInterview['chunks'],
      ...(syncObject(value.speakerBindings) ? { speakerBindings: value.speakerBindings as SyncRemoteInterview['speakerBindings'] } : {}) };
  }
  async function load(store: SyncInterviewStore, id: string): Promise<SyncInterview> {
    // Continuous speech sends PCM through its own owner. Sync only reads its
    // metadata and obtains original audio through getChunks. Avoid repeatedly
    // materializing every historical PCM Blob merely to inspect sync receipts.
    // Legacy or mixed sessions still need independent bytes for task.audio.
    const metadata = store.getMetadata ? await store.getMetadata(id) : null; active();
    const value = metadata?.transcriptionProvider === 'iflytek' && metadata.liveTranscription == null
      && metadata.document.turns.every(turn => !turn.firstFinal || turn.firstFinal.provider === 'iflytek')
      ? metadata : await store.get(id); active();
    if (!value || value.classId !== classId || value.observerId !== memberId) throw failure('INTERVIEW_SYNC_SCOPE', '本机访谈不属于当前观察员和课堂。');
    const saved = value.onlineSync === undefined ? undefined : journal(value.onlineSync);
    if (saved?.deviceId && saved.deviceId !== deviceId) throw failure('INTERVIEW_SYNC_SCOPE', '访谈设备来源与当前补传不一致。');
    return { ...value, ...(saved ? { onlineSync: saved } : {}) };
  }
  async function patch(store: SyncInterviewStore, id: string, transform: (sync: InterviewSyncJournal) => InterviewSyncJournal): Promise<SyncInterview> {
    active();
    await store.updateSession(id, current => {
      active();
      if (current.classId !== classId || current.observerId !== memberId) throw failure('INTERVIEW_SYNC_SCOPE', '访谈来源已变化，保留本机资料。');
      return { ...current, onlineSync: transform(journal(current.onlineSync)) };
    });
    return load(store, id);
  }

  async function runOperation(store: SyncInterviewStore, sessionId: string, key: string, action: string, payload: Record<string, unknown>, effect: InterviewOperationEffect | null = null) {
    const current = await load(store, sessionId); active();
    let operation = current.onlineSync?.operations?.[key];
    if (!operation) {
      const candidate = { operationId: crypto.randomUUID(), action, payload: structuredClone(payload), effect: structuredClone(effect), done: false };
      const committed = await patch(store, sessionId, sync => { sync.operations[key] ??= candidate; return sync; });
      operation = committed.onlineSync!.operations[key];
    }
    if (!operation || operation.payload.classId !== classId || operation.payload.interviewId !== sessionId || operation.action !== action
      || operation.action === 'create' && (operation.payload.deviceId !== deviceId || operation.payload.localSessionId !== (localSessionId ?? current.onlineSync?.localSessionId)))
      throw failure('INTERVIEW_SYNC_OPERATION', '访谈同步步骤冲突，请保留本机资料。');
    if (operation.done) return verify((await request(detailPath(classId, sessionId))).interview, current);
    // Replayed receipts can be older than current server data. Read a fresh detail after reconciliation.
    const value = await request('/api/online/interviews', { method: 'POST', body: { schema: SCHEMA, operationId: operation.operationId, action: operation.action, payload: operation.payload } });
    const verified = verify(value.interview, current), savedEffect = operation.effect;
    await patch(store, sessionId, sync => {
      sync.operations[key] = { ...operation, done: true };
      sync.remoteId = sessionId; sync.deviceId = deviceId; sync.localSessionId = localSessionId ?? sync.localSessionId;
      sync.error = ''; sync.lastSyncedAt = new Date().toISOString();
      if (savedEffect) {
        if (savedEffect.field === 'outline') {
          sync.baselines.outline = { local: savedEffect.local, remote: canonical(verified.outline) };
          return sync;
        }
        const turn = verified.turns.find(item => item.id === savedEffect.turnId);
        if (turn) sync.baselines[savedEffect.key!] = { local: savedEffect.local,
          remote: canonical(savedEffect.field === 'text' ? turn.effectiveText : savedEffect.field === 'identity' ? normalizedIdentity(turn.identity) : turn.evidence?.current?.units ?? null) };
      }
      return sync;
    });
    return verified;
  }
  async function reconcile(store: SyncInterviewStore, session: SyncInterview, throughSequence?: number) {
    for (const [key, operation] of Object.entries((await load(store, session.id)).onlineSync?.operations || {})) {
      const source = operation.action === 'registerChunk' && syncObject(operation.payload.chunk) ? operation.payload.chunk : null;
      if (throughSequence !== undefined && source && typeof source.sequence === 'number' && source.sequence > throughSequence) continue;
      if (!operation.done) await runOperation(store, session.id, key, operation.action, operation.payload, operation.effect);
    }
    return verify((await request(readPath(session))).interview, session);
  }
  async function editField(store: SyncInterviewStore, session: SyncInterview, remote: SyncRemoteInterview, turn: InterviewTurn, field: 'text' | 'identity' | 'evidence', value: unknown, action: string, payload: Record<string, unknown>) {
    const key = `${turn.id}:${field}`, local = canonical(value), baseline = (await load(store, session.id)).onlineSync?.baselines?.[key];
    const remoteTurn = remote.turns.find(item => item.id === turn.id);
    if (!remoteTurn) throw failure('INTERVIEW_SYNC_RECEIPT', '共享原话尚未核对，原文保留。');
    const existing = canonical(field === 'text' ? remoteTurn.effectiveText : field === 'identity' ? normalizedIdentity(remoteTurn.identity) : remoteTurn.evidence?.current?.units ?? null);
    if (baseline?.local === local) return remote;
    if (existing === local) {
      await patch(store, session.id, sync => { sync.baselines[key] = { local, remote: existing }; return sync; }); return remote;
    }
    const replacesCandidate = field === 'evidence' && remoteTurn.evidence.current?.origin === 'model';
    if (!replacesCandidate && baseline && baseline.remote !== existing || !baseline && field === 'text' && remoteTurn.version !== 2
      || !baseline && field === 'identity' && remoteTurn.identityVersion !== 0
      || !baseline && field === 'evidence' && remoteTurn.evidence.revision !== 0 && !replacesCandidate)
      throw failure('INTERVIEW_SYNC_CONFLICT', '同课访谈已有人工修订。本机输入仍保留，请查看共享版本后再决定修改。', 409);
    const operationKey = `${key}:${(await digest(new TextEncoder().encode(local))).value}`;
    await runOperation(store, session.id, operationKey, action, payload, { key, local, field, turnId: turn.id });
    return verify((await request(readPath(session))).interview, session);
  }
  async function flushNow(session: SyncInterview, store: SyncInterviewStore, audioOnly = false, throughSequence?: number): Promise<InterviewSyncResult> {
    active(); session = await load(store, session.id);
    if (session.classId !== classId || session.observerId !== memberId) throw failure('INTERVIEW_SYNC_SCOPE', '本机访谈不属于当前观察员和课堂。');
    if (!session.onlineSync?.operations || !Object.keys(session.onlineSync.operations).length) return { session, pendingCount: session.chunkCount, notStarted: true };
    let remote = await reconcile(store, session, throughSequence);
    const modern=session.captureFormat==='pcm16-stream-v1';
    const chunks = (modern ? [] : await store.getChunks(session.id, throughSequence === undefined ? undefined : { throughSequence }))
      .filter(chunk => throughSequence === undefined || chunk.sequence <= throughSequence); active();
    await Promise.all(chunks.map(async chunk => { if (chunk.blob.size !== chunk.byteLength || await interviewHash(chunk.blob) !== chunk.sha256) throw failure('INTERVIEW_SYNC_LOCAL_AUDIO', '本机原音校验未通过，暂未共享。'); }));
    active();
    for (const chunk of chunks) {
      let target = remote.chunks.find(item => item.id === chunk.id);
      const source = { ...metadata(chunk), durationMethod: 'capture_clock' };
      if (!target) {
        await runOperation(store, session.id, 'chunk:' + chunk.id, 'registerChunk', { classId, interviewId: session.id, chunk: source });
        remote = verify((await request(readPath(session))).interview, session); target = remote.chunks.find(item => item.id === chunk.id);
      }
      if (!target || canonical({ ...metadata(target), durationMethod: target.durationMethod }) !== canonical(source))
        throw failure('INTERVIEW_SYNC_CHUNK_CONFLICT', '共享原音片段与本机不一致，本机原音已保留。');
      if (!target.audioReady) remote = verify((await request(audioPath(classId, session.id, chunk.id), { method: 'PUT', body: chunk.blob, mimeType: chunk.mimeType })).interview, session);
      target = remote.chunks.find(item => item.id === chunk.id);
      if (!target?.audioReady || target.sha256 !== chunk.sha256) throw failure('INTERVIEW_SYNC_RECEIPT', '这段原音尚未得到共享保存确认。');
    }
    if (audioOnly) return { session: await load(store, session.id), interview: remote };
    // Preserve all first originals before applying label bindings or per-turn corrections.
    for (const turn of session.document?.turns || []) {
      let shared = remote.turns.find(item => item.id === turn.id);
      if (!shared) {
        if (turn.firstFinal?.provider === 'iflytek') {
          throw failure('INTERVIEW_SYNC_FIRST_TEXT', '服务器首次转写尚未读回，已保留本机资料。');
        } else if (turn.firstFinal) {
          const task = interviewLiveJournal(session).tasks.find(item => item.turnId === turn.id);
          if (!task || task.state !== 'saved' || !task.ticket || !task.metadata || task.text !== turn.firstFinal.text) throw failure('INTERVIEW_SYNC_FIRST_TEXT', '首次转写或原音仍待核对。');
          const audio=await interviewTaskAudio(store,session.id,task);if(await interviewHash(audio)!==task.sha256)throw failure('INTERVIEW_SYNC_FIRST_TEXT','首次转写原音仍待核对。');
          const bytes = new Uint8Array(await audio.arrayBuffer()); let binary = ''; for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
          await runOperation(store, session.id, 'turn:' + turn.id, 'addAsrTurn', { classId, interviewId: session.id, turnId: turn.id,
            speakerLabel: turn.speakerLabel, chunkIds: turn.chunkIds, ticket: task.ticket, metadata: task.metadata, audioBase64: btoa(binary) });
        } else {
        if (!turn.manualOriginal) throw failure('INTERVIEW_SYNC_SOURCE_UNSUPPORTED', '这段原始来源尚不能同步，已在本机保留。');
        await runOperation(store, session.id, 'turn:' + turn.id, 'addManualTurn', { classId, interviewId: session.id, turnId: turn.id,
          text: turn.manualOriginal.text, speakerLabel: turn.speakerLabel, chunkIds: turn.chunkIds, audio: turn.audio });
        }
        remote = verify((await request(readPath(session))).interview, session); shared = remote.turns.find(item => item.id === turn.id);
      }
      if (!shared) throw failure('INTERVIEW_SYNC_RECEIPT', '共享首次原话未得到确认。');
      if (shared.firstFinal?.text !== turn.firstFinal?.text || shared.manualOriginal?.text !== turn.manualOriginal?.text || canonical(shared.chunkIds) !== canonical(turn.chunkIds))
        throw failure('INTERVIEW_SYNC_TURN_CONFLICT', '访谈的首次原话或音频来源不一致，已保留本机版本。');
      if (turn.firstFinal && turn.firstFinal.provider !== 'iflytek') {
        const task = interviewLiveJournal(session).tasks.find(item => item.turnId === turn.id)!;
        const operationId = 'ack-' + task.operationId;
        // Idempotent receipt records the original server ASR result, never a new request.
        const response = await request('/api/m014/ack', { method: 'POST', body: { operationId, ticket: task.ticket, metadata: task.metadata, materialId: turn.id } });
        const receipt = response.ack;
        if (!syncObject(receipt) || receipt.schema !== 'kdl.asr.first-text-ack.v1' || receipt.scope !== 'server-material-saved' || receipt.browserLocalSaved !== false || receipt.classId !== classId || receipt.mimeType !== 'audio/wav' || receipt.metadataSha256 !== await interviewHash(new Blob([JSON.stringify(task.metadata)])) || receipt.ticket !== task.ticket || receipt.materialId !== turn.id || receipt.owner !== memberId
          || receipt.operationId !== operationId || receipt.sourceSha256 !== task.sha256 || receipt.sourceBytes !== task.metadata?.byteLength
          || receipt.textSha256 !== await interviewHash(new Blob([task.text!]))) throw failure('INTERVIEW_SYNC_FIRST_TEXT_ACK', '服务器首次转写保存仍待核对。');
        await store.updateSession(session.id, current => { const journal = interviewLiveJournal(current), row = journal.tasks.find(item => item.id === task.id); if (!row || row.text !== task.text || row.ticket !== task.ticket) throw failure('INTERVIEW_SYNC_FIRST_TEXT_ACK', '原转写任务已变化。'); row.serverConfirmationReceipt = structuredClone(receipt); return { ...current, liveTranscription: journal }; });
        const savedReceipt = interviewLiveJournal(await load(store, session.id)).tasks.find(item => item.id === task.id)?.serverConfirmationReceipt;
        if (canonical(savedReceipt) !== canonical(receipt)) throw failure('INTERVIEW_SYNC_FIRST_TEXT_ACK', '首文确认回执仍待本机保存。');
      }
      remote = await editField(store, session, remote, turn, 'text', turn.effectiveText, 'reviseTurn', { classId, interviewId: session.id,
        turnId: turn.id, expectedVersion: shared.version, text: turn.effectiveText });
    }
    for (const [speakerLabel, bound] of Object.entries(session.document?.bindings || {})) {
      const identity = normalizedIdentity(bound), existing = remote.speakerBindings?.[speakerLabel];
      if (existing !== undefined) {
        if (canonical(existing) !== canonical(identity)) throw failure('INTERVIEW_SYNC_CONFLICT', '共享访谈的后续声音身份绑定已有变化，本机绑定已保留。', 409);
        continue;
      }
      const selected = remote.turns.filter(turn => turn.speakerLabel === speakerLabel && session.document.turns.some(local => local.id === turn.id && canonical(normalizedIdentity(local.identity)) === canonical(identity)));
      if (!selected.length) continue;
      if (selected.some(turn => turn.identityVersion > 0 && canonical(normalizedIdentity(turn.identity)) !== canonical(identity)))
        throw failure('INTERVIEW_SYNC_CONFLICT', '这些发言已有身份修正，本机声音绑定暂未覆盖共享修正。', 409);
      await runOperation(store, session.id, 'binding:' + speakerLabel, 'bindSpeaker', { classId, interviewId: session.id, speakerLabel,
        turnIds: selected.map(turn => turn.id), identity, expectedIdentityVersions: Object.fromEntries(selected.map(turn => [turn.id, turn.identityVersion])) });
      remote = verify((await request(readPath(session))).interview, session);
    }
    for (const speakerLabel of session.document?.deferredSpeakerKeys || []) {
      if (!remote.deferredSpeakerLabels.includes(speakerLabel) && remote.turns.some(turn => turn.speakerLabel === speakerLabel)) {
        await runOperation(store, session.id, 'defer:' + speakerLabel, 'deferSpeaker', { classId, interviewId: session.id, speakerLabel });
        remote = verify((await request(readPath(session))).interview, session);
      }
    }
    for (const turn of session.document?.turns || []) {
      let shared = remote.turns.find(item => item.id === turn.id);
      if (!shared) throw failure('INTERVIEW_SYNC_RECEIPT', '共享原话尚未核对。');
      const identity = normalizedIdentity(turn.identity);
      remote = await editField(store, session, remote, turn, 'identity', identity, 'bindSpeaker', { classId, interviewId: session.id,
        turnIds: [turn.id], identity, expectedIdentityVersions: { [turn.id]: shared.identityVersion } });
      shared = remote.turns.find(item => item.id === turn.id);
      if (!shared) throw failure('INTERVIEW_SYNC_RECEIPT', '共享原话尚未核对。');
      if (turn.evidence && !turn.evidence.stale) {
        if (shared.effectiveText !== turn.source.text || shared.source.version !== turn.source.version || shared.source.sha256 !== turn.source.sha256
          || canonical(normalizedIdentity(shared.identity)) !== canonical(normalizedIdentity(turn.identity)))
          throw failure('INTERVIEW_SYNC_CONFLICT', '原文版本或发言身份已有变化，暂未同步本机旧证据。', 409);
        const units = structuredClone(turn.evidence.units);
        remote = await editField(store, session, remote, turn, 'evidence', units, 'saveEvidence', { classId, interviewId: session.id, turnId: turn.id,
          expectedVersion: shared.version, expectedIdentityVersion: shared.identityVersion, expectedEvidenceRevision: shared.evidence.revision, units });
      }
    }
    const localOutline = canonical(session.document.outline), outlineBaseline = (await load(store, session.id)).onlineSync?.baselines?.outline;
    if (outlineBaseline?.local !== localOutline) {
      if (canonical(remote.outline) === localOutline) await patch(store, session.id, sync => { sync.baselines.outline = { local: localOutline, remote: localOutline }; return sync; });
      else {
        if (outlineBaseline && outlineBaseline.remote !== canonical(remote.outline) || !outlineBaseline && remote.outlineRevision !== 0)
          throw failure('INTERVIEW_SYNC_CONFLICT', '共享访谈提纲已有修订，本机提纲仍保留。', 409);
        await runOperation(store, session.id, 'outline:' + (await digest(new TextEncoder().encode(localOutline))).value,
          'saveOutline', { classId, interviewId: session.id, expectedRevision: remote.outlineRevision, questions: session.document.outline },
          { field: 'outline', local: localOutline });
        remote = verify((await request(readPath(session))).interview, session);
      }
    }
    const syncedDocumentHash = await documentHash(session);
    const syncedChunkCount=modern?Number((remote as unknown as Record<string,unknown>).chunkCount):chunks.length;
    if(!Number.isSafeInteger(syncedChunkCount)||syncedChunkCount<0)throw failure('INTERVIEW_SYNC_RECEIPT','原音保存数量尚待核对。');
    await patch(store, session.id, sync => ({ ...sync, syncedChunkCount, syncedDocumentHash, error: '', lastSyncedAt: new Date().toISOString() }));
    return { session: await load(store, session.id), interview: remote, syncedChunkCount, pendingCount: Math.max(0,session.chunkCount-syncedChunkCount) };
  }
  async function protect<T>(session: SyncInterview, store: SyncInterviewStore, action: () => Promise<T>): Promise<T> {
    try { return await action(); }
    catch (error) { try { await patch(store, session.id, sync => ({ ...sync, error: syncMessage(error, '访谈同步未完成。') })); } catch {} throw error; }
  }
  async function readDerived(session: SyncInterview, store?: SyncInterviewStore) {
    active(); const current = store ? await load(store, session.id) : session;
    if (!current.onlineSync?.remoteId && !current.onlineSync?.operations?.create) return null;
    const path=current.captureFormat==='pcm16-stream-v1'?'/api/online/interviews/stream-derived?'+new URLSearchParams({classId,interviewId:current.id}):detailPath(classId,current.id);
    return { session: current, interview: verify((await request(path)).interview, current) };
  }
  function retryDerived(session: SyncInterview, store: SyncInterviewStore, action: 'classify' | 'followup', turnId?: string) {
    return enqueue(session.id, () => protect(session, store, async () => {
      const current = await load(store, session.id);
      // Reconcile an uncertain HTTP receipt with its exact durable operation.
      // This never automatically retries an unknown paid provider request.
      const pending = Object.entries(current.onlineSync?.operations || {}).find(([, op]) => !op.done && op.action === action && op.payload.turnId === turnId);
      if (pending) await runOperation(store, session.id, pending[0], pending[1].action, pending[1].payload);
      else {
        const result = await readDerived(current, store), remote = result?.interview;
        const turn = turnId ? remote?.turns.find(item => item.id === turnId) : null;
        const state = action === 'classify' ? turn?.classificationStatus : remote?.followup?.status;
        if (state !== 'failed') throw failure('INTERVIEW_DERIVATION_RETRY', state === 'unknown' ? '上次结果尚待核对，请刷新，不要重复请求。' : '只有失败的提取或追问可以手动重试。');
        if (!remote) throw failure('INTERVIEW_SYNC_RECEIPT', '共享处理状态尚未核对。');
        const jobs = action === 'classify' ? remote.classificationJobs.filter(job => job.turnId === turnId) : remote.followup.jobs.filter(job => job.binding === remote.followup.binding);
        const job = jobs.at(-1);
        if (!remote || !job || job.status !== 'failed') throw failure('INTERVIEW_DERIVATION_RETRY', '处理状态已变化，请刷新后查看。');
        await runOperation(store, session.id, action + ':retry:' + job.id, action, { classId, interviewId: session.id, ...(turnId ? { turnId } : {}), retry: true });
      }
      return readDerived(await load(store, session.id), store);
    }));
  }
  return {
    readDerived,
    derive(session: SyncInterview, store: SyncInterviewStore, { turnId, retry = false }: { turnId?: string; retry?: boolean } = {}) {
      if (!retry || !turnId) return Promise.reject(failure('INTERVIEW_DERIVATION_RETRY', '请选择失败的发言后手动重试。'));
      return retryDerived(session, store, 'classify', turnId);
    },
    followup(session: SyncInterview, store: SyncInterviewStore, { retry = false } = {}) {
      if (!retry) return Promise.reject(failure('INTERVIEW_DERIVATION_RETRY', '请在追问失败后手动重试。'));
      return retryDerived(session, store, 'followup');
    },
    async getOutline(withVersion = false) {
      const value = await request(detailPath(classId));
      if (!syncObject(value.outline) || !Array.isArray(value.outline.questions)) throw failure('INTERVIEW_OUTLINE_UNAVAILABLE', '暂未取得团队基础提纲。');
      return withVersion ? structuredClone(value.outline) : structuredClone(value.outline.questions);
    },
    beforeRecord(session: SyncInterview, segmentId: string, store: SyncInterviewStore, captureId: string) { return enqueue(session.id, () => protect(session, store, async () => {
      const current = await load(store, session.id);
      if (current.classId !== classId || current.observerId !== memberId) throw failure('INTERVIEW_SYNC_SCOPE', '访谈与当前课堂不一致。');
      if (!['idle', 'paused', 'interrupted'].includes(current.status)) throw failure('INTERVIEW_SYNC_CAPTURE', '本机已有进行中的访谈，请先保存或恢复。');
      const observationId = localSessionId ?? current.onlineSync?.localSessionId;
      if (!observationId) throw failure('INTERVIEW_SYNC_OBSERVATION', '请先开始本人的在线观察。');
      const create = !current.onlineSync?.remoteId && !current.onlineSync?.operations?.create;
      const existing = current.onlineSync?.segmentCaptures?.[segmentId];
      const startedAt = existing?.startedAt ?? current.segments.find(item => item.id === segmentId)?.startedAt ?? new Date().toISOString();
      if (existing && existing.captureId !== captureId) throw failure('INTERVIEW_SYNC_CAPTURE', '本次访谈的观察来源发生变化。');
      await patch(store, session.id, sync => { sync.localSessionId = observationId; sync.segmentCaptures[segmentId] = { captureId, startedAt }; return sync; });
      // An uncertain initial create is replayed; it must not turn into a resume command.
      const initial = create || current.onlineSync?.operations?.create?.payload.segmentId === segmentId;
      if (!initial) {
        const remote = await reconcile(store, current), previous = remote.segments.at(-1);
        if (remote.state === 'recording' && previous?.id !== segmentId) {
          if (!current.onlineSync?.segmentCaptures?.[previous?.id ?? '']) throw failure('INTERVIEW_SYNC_CAPTURE', '共享访谈仍在其他未确认的片段中，请先核对。');
          // A previous create/start acknowledgement may have been lost before
          // MediaRecorder began. Its known local capture is closed explicitly.
          await runOperation(store, session.id, 'recover:' + previous!.id, 'setState', { classId, interviewId: session.id,
            state: 'interrupted', at: current.updatedAt, lastSequence: current.chunkCount });
        }
      }
      const payload = initial ? { classId, interviewId: session.id, localSessionId: observationId, deviceId, captureId, segmentId, startedAt, outline: current.document.outline, ...(current.outlineVersion !== undefined ? { outlineVersion: current.outlineVersion } : {}) }
        : { classId, interviewId: session.id, state: 'recording', captureId, segmentId, at: startedAt };
      const remote = await runOperation(store, session.id, initial ? 'create' : 'resume:' + segmentId, initial ? 'create' : 'setState', payload);
      return { session: await load(store, session.id), interview: remote };
    })); },
    // An admitted speech request includes the provider handshake and paced PCM
    // send/final persistence. Keep it below the server's 120 s speech budget.
    speechRequest(body: Record<string, unknown>) { return enqueue(String(body.interviewId), () => request('/api/online/interviews/speech', { method: 'POST', body, timeoutMs: 90000 })); },
    streamRequest(kind: 'ticket' | 'state' | 'retry', body: Record<string,unknown>) {
      // Connection/recovery reads never wait behind a long ISV request or metadata sync.
      return kind!=='state'?request('/api/online/interviews/stream-'+(kind==='ticket'?'ticket':'retry'),{method:'POST',body})
        :request('/api/online/interviews/stream-state?'+new URLSearchParams(Object.fromEntries(Object.entries(body).map(([key,value])=>[key,String(value)]))));
    },
    syncAudio(session: SyncInterview, store: SyncInterviewStore, boundary?: { throughSequence: number }) {
      if (boundary && (!Number.isSafeInteger(boundary.throughSequence) || boundary.throughSequence < 1))
        return Promise.reject(failure('INTERVIEW_SYNC_AUDIO_BOUNDARY', '原音同步范围无法核对。'));
      return enqueue(session.id, () => protect(session, store, () => flushNow(session, store, true, boundary?.throughSequence)));
    },
    flush(session: SyncInterview, store: SyncInterviewStore) { return enqueue(session.id, () => protect(session, store, () => flushNow(session, store))); },
    afterRecord(session: SyncInterview, store: SyncInterviewStore) { return enqueue(session.id, () => protect(session, store, async () => {
      let result: InterviewSyncResult | undefined, uploadFailure: unknown;
      if(session.captureFormat!=='pcm16-stream-v1')try { result = await flushNow(session, store); } catch (error) { uploadFailure = error; }
      const current = await load(store, session.id), state = ({ idle: 'interrupted', paused: 'paused', stopped: 'completed', interrupted: 'interrupted' } as Record<string,string>)[current.status];
      if (state && current.onlineSync?.operations?.create) {
        const segment = current.segments.at(-1), at = segment?.endedAt ?? current.updatedAt;
        const stateKey = `state:${segment?.id || 'none'}:${state}`;
        const pendingState = current.onlineSync.operations[stateKey];
        let remote = verify((await request(detailPath(classId, current.id))).interview, current);
        // Current state is not the original command receipt. A lost response
        // must reconcile the durable operation even when the server is already
        // completed; otherwise the local unknown command survives forever.
        if (pendingState && !pendingState.done || remote.state !== 'completed' && (remote.state !== state || remote.lastSequence !== current.chunkCount)) {
          await runOperation(store, current.id, stateKey, 'setState', { classId, interviewId: current.id, state, at, lastSequence: current.chunkCount });
          remote = verify((await request(detailPath(classId, current.id))).interview, current);
        }
        result = { ...result, session: current, interview: remote };
      }
      if (uploadFailure) throw uploadFailure;
      if (state && result?.interview?.state === state) await patch(store, session.id, sync => ({ ...sync, syncedStatus: current.status }));
      return { ...result, session: await load(store, session.id) };
    })); },
    stop() { stopped = true; for (const controller of requests) controller.abort(); },
    idle: () => queue,
  };
}
