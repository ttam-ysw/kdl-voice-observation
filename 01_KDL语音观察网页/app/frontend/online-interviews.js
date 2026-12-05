import { element } from './components.js';
import { canonical, digest } from '../data/value.mjs';
import { interviewHash } from '../fusion/interview-session.mjs';
import { guidanceCatalog } from '../fusion/guidance-catalog.mjs';
import { makeSourceRef, validateSourceRef, utf16ToCodePoint, codePointToUtf16 } from '../fusion/online-evidence.mjs';
import { createStoredZip } from '../data/zip-archive.mjs';
import { pagedItems, readingPages, taskPanels, pagedChoices, animateReadingSurface } from './online-reading-layout.js';
import { transitionTask } from './screen-motion.js';

const SCHEMA = 'kdl.interview.v1';
const failure = (code, message, status) => Object.assign(Error(message), { code, status });
const query = (classId, interviewId, chunkId) => new URLSearchParams({ classId, ...(interviewId ? { interviewId } : {}), ...(chunkId ? { chunkId } : {}) });
const detailPath = (classId, interviewId) => '/api/online/interviews?' + query(classId, interviewId);
const audioPath = (classId, interviewId, chunkId) => '/api/online/interviews/audio?' + query(classId, interviewId, chunkId);
const metadata = chunk => Object.fromEntries(['id', 'interviewId', 'segmentId', 'sequence', 'segmentSequence', 'startMs', 'endMs', 'capturedAt', 'mimeType', 'byteLength', 'sha256'].map(key => [key, chunk[key]]));
const normalizedIdentity = value => value == null ? null : value.kind === 'unrelated' ? { kind: 'unrelated' } : { kind: value.kind, id: value.id };
const extension = mime => mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : mime.includes('mpeg') ? 'mp3' : mime.includes('wav') ? 'wav' : 'webm';
const documentHash = async session => (await digest(new TextEncoder().encode(canonical(session.document)))).value;
export async function interviewSyncPending(session) {
  const sync = session.onlineSync;
  if (!sync && session.status === 'idle' && !session.chunkCount && !session.document?.turns?.length) return false;
  return !sync || !!sync.error || ['starting', 'recording'].includes(session.status)
    || session.chunkCount !== sync.syncedChunkCount || sync.syncedStatus !== session.status
    || Object.values(sync.operations || {}).some(operation => !operation.done)
    || sync.syncedDocumentHash !== await documentHash(session);
}

export async function exportSharedInterview({ interview, includeAudio = false, fetchAudio, now = new Date().toISOString() }) {
  const frozen = structuredClone(interview), files = [], obtained = new Map(), issues = [];
  let bytesIncluded = 0;
  if (includeAudio) for (const chunk of frozen.chunks) {
    if (!chunk.audioReady) { issues.push({ chunkId: chunk.id, reason: 'audio_pending' }); continue; }
    // Keep browser download allocation bounded; all omitted audio remains listed in the index.
    if (bytesIncluded + chunk.byteLength > 64 * 1024 * 1024) { issues.push({ chunkId: chunk.id, reason: 'download_size_limit' }); continue; }
    try {
      const bytes = await fetchAudio(chunk), blob = new Blob([bytes], { type: chunk.mimeType });
      if (blob.size !== chunk.byteLength || await interviewHash(blob) !== chunk.sha256) throw Error('hash_mismatch');
      obtained.set(chunk.id, bytes); bytesIncluded += bytes.byteLength;
      files.push({ name: `原音分块-${chunk.sequence}.${extension(chunk.mimeType)}`, bytes });
    } catch (error) {
      if (error.staleView || [401, 403, 404].includes(error.status)) throw error;
      issues.push({ chunkId: chunk.id, reason: 'audio_unavailable_or_invalid' });
    }
  }
  for (const [index, segment] of frozen.segments.entries()) {
    const chunks = frozen.chunks.filter(chunk => chunk.segmentId === segment.id).sort((a, b) => a.segmentSequence - b.segmentSequence);
    if (!chunks.length || !chunks.every((chunk, i) => chunk.segmentSequence === i + 1 && obtained.has(chunk.id))) continue;
    files.push({ name: `可回听原音-${index + 1}.${extension(chunks[0].mimeType)}`,
      bytes: new Uint8Array(await new Blob(chunks.map(chunk => obtained.get(chunk.id))).arrayBuffer()) });
  }
  const index = { schema: 'kdl.interview.shared-export.v1', exportedAt: now, includeAudio,
    completeness: frozen.completeAudio && !issues.length ? 'known_audio_complete' : 'partial_or_unknown',
    notice: '包含导出时已有资料；原音齐全不代表转写或证据充分。服务未接通时，人工原话与首次ASR转写分别标记。', issues, interview: frozen };
  const text = [`访谈 ${frozen.id}`, `导出时间 ${now}`, '仅包含当前已有资料。身份、文字、证据版本详见JSON索引。',
    ...frozen.turns.flatMap(turn => [`\n${turn.id} · 文字版本${turn.version} · ${turn.firstFinal ? '首次转写' : '人工原话'}`,
      turn.effectiveText, `发言人：${canonical(turn.identity)}`,
      ...(turn.evidence.current?.units || []).flatMap(unit => [`证据对象：${unit.subjectIds.join('、') || '待定'}；指标：${unit.indicatorIds.join('、') || '待定'}`,
        ...unit.source_refs.map(ref => `来源 ${ref.record_id} v${ref.raw_revision} [${ref.start},${ref.end})：${ref.quote}`)])])].join('\n');
  files.unshift({ name: '访谈索引.json', bytes: new TextEncoder().encode(JSON.stringify(index, null, 2)) }, { name: '访谈文字.txt', bytes: new TextEncoder().encode(text) });
  return { bytes: createStoredZip(files, { timestamp: now }), filename: `访谈-${frozen.id}-${now.replace(/[:.]/g, '-')}.zip`, index };
}

/** The local interview store is the durable outbox. Unknown HTTP outcomes reuse
 * the exact saved operation rather than creating another interview or turn. */
export function createOnlineInterviewSync({ classId, memberId, deviceId, localSessionId,
  getCsrfToken, fetcher = globalThis.fetch, timeoutMs = 15000 } = {}) {
  if (!classId || !memberId || !deviceId || typeof getCsrfToken !== 'function') throw failure('INTERVIEW_SYNC_CONFIG', '访谈共享尚未准备好。');
  let queue = Promise.resolve(), stopped = false;
  const requests = new Set();
  const enqueue = action => { const next = queue.then(action); queue = next.catch(() => {}); return next; };
  function active() { if (stopped) throw failure('INTERVIEW_SYNC_STOPPED', '访谈补传已暂停，原音仍在本机。'); }
  async function request(path, { method = 'GET', body, mimeType } = {}) {
    active(); const controller = new AbortController(), timer = setTimeout(() => controller.abort(), timeoutMs); requests.add(controller);
    try {
      const csrf = method === 'GET' ? null : await getCsrfToken(); active();
      if (method !== 'GET' && !csrf) throw failure('INTERVIEW_SYNC_SESSION', '请重新连接课堂后补传访谈。');
      const response = await fetcher(path, { method, credentials: 'same-origin', redirect: 'error', cache: 'no-store', signal: controller.signal,
        headers: { 'x-kdl-request': '1', ...(method === 'GET' ? {} : { 'x-csrf-token': csrf, 'content-type': mimeType || 'application/json' }) },
        ...(body === undefined ? {} : { body: mimeType ? body : JSON.stringify(body) }) });
      const value = await response.json().catch(() => null); active();
      if (!response.ok) throw failure(value?.error?.code || 'INTERVIEW_SYNC_REQUEST', value?.error?.message || '访谈共享暂未完成，原音仍在本机。', response.status);
      if (value?.schema !== SCHEMA) throw failure('INTERVIEW_SYNC_RECEIPT', '访谈保存回执不完整，原资料仍在本机。');
      return value;
    } catch (error) {
      if (controller.signal.aborted) throw failure('INTERVIEW_SYNC_TIMEOUT', '访谈保存尚未收到回执，可稍后安全补传。');
      throw error;
    } finally { clearTimeout(timer); requests.delete(controller); }
  }
  function verify(remote, session) {
    if (!remote || remote.id !== session.id || remote.classId !== classId || remote.authorId !== memberId || remote.deviceId !== deviceId)
      throw failure('INTERVIEW_SYNC_RECEIPT', '访谈回执与本机来源不一致，已保留本机资料。');
    return remote;
  }
  async function patch(store, id, transform) {
    return store.updateSession(id, current => ({ ...current, onlineSync: transform({ ...(current.onlineSync || {}), operations: { ...(current.onlineSync?.operations || {}) },
      baselines: { ...(current.onlineSync?.baselines || {}) }, segmentCaptures: { ...(current.onlineSync?.segmentCaptures || {}) } }) }));
  }
  async function runOperation(store, sessionId, key, action, payload, effect = null) {
    const current = await store.get(sessionId); active();
    let operation = current.onlineSync?.operations?.[key];
    if (!operation) {
      const candidate = { operationId: crypto.randomUUID(), action, payload: structuredClone(payload), effect: structuredClone(effect), done: false };
      const committed = await patch(store, sessionId, sync => { sync.operations[key] ??= candidate; return sync; });
      operation = committed.onlineSync.operations[key];
    }
    if (operation.action !== action) throw failure('INTERVIEW_SYNC_OPERATION', '访谈同步步骤冲突，请保留本机资料。');
    // Replayed receipts can be older than current server data. Read a fresh detail after reconciliation.
    const value = await request('/api/online/interviews', { method: 'POST', body: { schema: SCHEMA, operationId: operation.operationId, action: operation.action, payload: operation.payload } });
    verify(value.interview, current);
    await patch(store, sessionId, sync => {
      sync.operations[key] = { ...operation, done: true };
      sync.remoteId = sessionId; sync.deviceId = deviceId; sync.localSessionId = localSessionId ?? sync.localSessionId;
      sync.error = ''; sync.lastSyncedAt = new Date().toISOString();
      if (operation.effect) {
        if (operation.effect.field === 'outline') {
          sync.baselines.outline = { local: operation.effect.local, remote: canonical(value.interview.outline) };
          return sync;
        }
        const turn = value.interview.turns.find(item => item.id === operation.effect.turnId);
        if (turn) sync.baselines[operation.effect.key] = { local: operation.effect.local,
          remote: canonical(operation.effect.field === 'text' ? turn.effectiveText : operation.effect.field === 'identity' ? normalizedIdentity(turn.identity) : turn.evidence?.current?.units ?? null) };
      }
      return sync;
    });
    return value.interview;
  }
  async function reconcile(store, session) {
    for (const [key, operation] of Object.entries((await store.get(session.id)).onlineSync?.operations || {})) {
      if (!operation.done) await runOperation(store, session.id, key, operation.action, operation.payload, operation.effect);
    }
    return verify((await request(detailPath(classId, session.id))).interview, session);
  }
  async function editField(store, session, remote, turn, field, value, action, payload) {
    const key = `${turn.id}:${field}`, local = canonical(value), baseline = (await store.get(session.id)).onlineSync?.baselines?.[key];
    const remoteTurn = remote.turns.find(item => item.id === turn.id);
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
    return verify((await request(detailPath(classId, session.id))).interview, session);
  }
  async function flushNow(session, store) {
    active(); session = await store.get(session.id);
    if (session.classId !== classId || session.observerId !== memberId) throw failure('INTERVIEW_SYNC_SCOPE', '本机访谈不属于当前观察员和课堂。');
    if (!session.onlineSync?.operations || !Object.keys(session.onlineSync.operations).length) return { session, pendingCount: session.chunkCount, notStarted: true };
    let remote = await reconcile(store, session);
    const chunks = await store.getChunks(session.id);
    for (const chunk of chunks) {
      let target = remote.chunks.find(item => item.id === chunk.id);
      const source = { ...metadata(chunk), durationMethod: 'capture_clock' };
      if (!target) {
        await runOperation(store, session.id, 'chunk:' + chunk.id, 'registerChunk', { classId, interviewId: session.id, chunk: source });
        remote = verify((await request(detailPath(classId, session.id))).interview, session); target = remote.chunks.find(item => item.id === chunk.id);
      }
      if (!target || canonical({ ...metadata(target), durationMethod: target.durationMethod }) !== canonical(source))
        throw failure('INTERVIEW_SYNC_CHUNK_CONFLICT', '共享原音片段与本机不一致，本机原音已保留。');
      if (!target.audioReady) remote = verify((await request(audioPath(classId, session.id, chunk.id), { method: 'PUT', body: chunk.blob, mimeType: chunk.mimeType })).interview, session);
      target = remote.chunks.find(item => item.id === chunk.id);
      if (!target?.audioReady || target.sha256 !== chunk.sha256) throw failure('INTERVIEW_SYNC_RECEIPT', '这段原音尚未得到共享保存确认。');
    }
    // Preserve all first originals before applying label bindings or per-turn corrections.
    for (const turn of session.document?.turns || []) {
      let shared = remote.turns.find(item => item.id === turn.id);
      if (!shared) {
        if (!turn.manualOriginal || turn.firstFinal) throw failure('INTERVIEW_SYNC_SOURCE_UNSUPPORTED', '这段转写的原始来源尚不能同步，已在本机保留。');
        await runOperation(store, session.id, 'turn:' + turn.id, 'addManualTurn', { classId, interviewId: session.id, turnId: turn.id,
          text: turn.manualOriginal.text, speakerLabel: turn.speakerLabel, chunkIds: turn.chunkIds, audio: turn.audio });
        remote = verify((await request(detailPath(classId, session.id))).interview, session); shared = remote.turns.find(item => item.id === turn.id);
      }
      if (shared.manualOriginal?.text !== turn.manualOriginal?.text || canonical(shared.chunkIds) !== canonical(turn.chunkIds))
        throw failure('INTERVIEW_SYNC_TURN_CONFLICT', '访谈的首次原话或音频来源不一致，已保留本机版本。');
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
      remote = verify((await request(detailPath(classId, session.id))).interview, session);
    }
    for (const speakerLabel of session.document?.deferredSpeakerKeys || []) {
      if (!remote.deferredSpeakerLabels.includes(speakerLabel) && remote.turns.some(turn => turn.speakerLabel === speakerLabel)) {
        await runOperation(store, session.id, 'defer:' + speakerLabel, 'deferSpeaker', { classId, interviewId: session.id, speakerLabel });
        remote = verify((await request(detailPath(classId, session.id))).interview, session);
      }
    }
    for (const turn of session.document?.turns || []) {
      let shared = remote.turns.find(item => item.id === turn.id);
      const identity = normalizedIdentity(turn.identity);
      remote = await editField(store, session, remote, turn, 'identity', identity, 'bindSpeaker', { classId, interviewId: session.id,
        turnIds: [turn.id], identity, expectedIdentityVersions: { [turn.id]: shared.identityVersion } });
      shared = remote.turns.find(item => item.id === turn.id);
      if (turn.evidence && !turn.evidence.stale) {
        if (shared.effectiveText !== turn.source.text || shared.source.version !== turn.source.version || shared.source.sha256 !== turn.source.sha256
          || canonical(normalizedIdentity(shared.identity)) !== canonical(normalizedIdentity(turn.identity)))
          throw failure('INTERVIEW_SYNC_CONFLICT', '原文版本或发言身份已有变化，暂未同步本机旧证据。', 409);
        const units = structuredClone(turn.evidence.units);
        remote = await editField(store, session, remote, turn, 'evidence', units, 'saveEvidence', { classId, interviewId: session.id, turnId: turn.id,
          expectedVersion: shared.version, expectedIdentityVersion: shared.identityVersion, expectedEvidenceRevision: shared.evidence.revision, units });
      }
    }
    const localOutline = canonical(session.document.outline), outlineBaseline = (await store.get(session.id)).onlineSync?.baselines?.outline;
    if (outlineBaseline?.local !== localOutline) {
      if (canonical(remote.outline) === localOutline) await patch(store, session.id, sync => { sync.baselines.outline = { local: localOutline, remote: localOutline }; return sync; });
      else {
        if (outlineBaseline && outlineBaseline.remote !== canonical(remote.outline) || !outlineBaseline && remote.outlineRevision !== 0)
          throw failure('INTERVIEW_SYNC_CONFLICT', '共享访谈提纲已有修订，本机提纲仍保留。', 409);
        await runOperation(store, session.id, 'outline:' + (await digest(new TextEncoder().encode(localOutline))).value,
          'saveOutline', { classId, interviewId: session.id, expectedRevision: remote.outlineRevision, questions: session.document.outline },
          { field: 'outline', local: localOutline });
        remote = verify((await request(detailPath(classId, session.id))).interview, session);
      }
    }
    const syncedDocumentHash = await documentHash(session);
    await patch(store, session.id, sync => ({ ...sync, syncedChunkCount: chunks.length, syncedDocumentHash, error: '', lastSyncedAt: new Date().toISOString() }));
    return { session: await store.get(session.id), interview: remote, syncedChunkCount: chunks.length, pendingCount: 0 };
  }
  async function protect(session, store, action) {
    try { return await action(); }
    catch (error) { try { await patch(store, session.id, sync => ({ ...sync, error: error.message || '访谈同步未完成。' })); } catch {} throw error; }
  }
  async function readDerived(session, store) {
    active(); const current = store ? await store.get(session.id) : session;
    if (!current.onlineSync?.remoteId && !current.onlineSync?.operations?.create) return null;
    return { session: current, interview: verify((await request(detailPath(classId, current.id))).interview, current) };
  }
  function retryDerived(session, store, action, turnId) {
    return enqueue(() => protect(session, store, async () => {
      const current = await store.get(session.id);
      // Reconcile an uncertain HTTP receipt with its exact durable operation.
      // This never automatically retries an unknown paid provider request.
      const pending = Object.entries(current.onlineSync?.operations || {}).find(([, op]) => !op.done && op.action === action && op.payload.turnId === turnId);
      if (pending) await runOperation(store, session.id, pending[0], pending[1].action, pending[1].payload);
      else {
        const result = await readDerived(current, store), remote = result?.interview;
        const turn = turnId ? remote?.turns.find(item => item.id === turnId) : null;
        const state = action === 'classify' ? turn?.classificationStatus : remote?.followup?.status;
        if (state !== 'failed') throw failure('INTERVIEW_DERIVATION_RETRY', state === 'unknown' ? '上次结果尚待核对，请刷新，不要重复请求。' : '只有失败的提取或追问可以手动重试。');
        const jobs = action === 'classify' ? remote.classificationJobs.filter(job => job.turnId === turnId) : remote.followup.jobs.filter(job => job.binding === remote.followup.binding);
        const job = jobs.at(-1);
        if (!job || job.status !== 'failed') throw failure('INTERVIEW_DERIVATION_RETRY', '处理状态已变化，请刷新后查看。');
        await runOperation(store, session.id, action + ':retry:' + job.id, action, { classId, interviewId: session.id, ...(turnId ? { turnId } : {}), retry: true });
      }
      return readDerived(await store.get(session.id), store);
    }));
  }
  return {
    readDerived,
    derive(session, store, { turnId, retry = false } = {}) {
      if (!retry || !turnId) return Promise.reject(failure('INTERVIEW_DERIVATION_RETRY', '请选择失败的发言后手动重试。'));
      return retryDerived(session, store, 'classify', turnId);
    },
    followup(session, store, { retry = false } = {}) {
      if (!retry) return Promise.reject(failure('INTERVIEW_DERIVATION_RETRY', '请在追问失败后手动重试。'));
      return retryDerived(session, store, 'followup');
    },
    async getOutline() {
      const value = await request(detailPath(classId));
      if (!Array.isArray(value.outline?.questions)) throw failure('INTERVIEW_OUTLINE_UNAVAILABLE', '暂未取得团队基础提纲。');
      return structuredClone(value.outline.questions);
    },
    beforeRecord(session, segmentId, store, captureId) { return enqueue(() => protect(session, store, async () => {
      const current = await store.get(session.id);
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
          if (!current.onlineSync.segmentCaptures?.[previous?.id]) throw failure('INTERVIEW_SYNC_CAPTURE', '共享访谈仍在其他未确认的片段中，请先核对。');
          // A previous create/start acknowledgement may have been lost before
          // MediaRecorder began. Its known local capture is closed explicitly.
          await runOperation(store, session.id, 'recover:' + previous.id, 'setState', { classId, interviewId: session.id,
            state: 'interrupted', at: current.updatedAt, lastSequence: current.chunkCount });
        }
      }
      const payload = initial ? { classId, interviewId: session.id, localSessionId: observationId, deviceId, captureId, segmentId, startedAt, outline: current.document.outline }
        : { classId, interviewId: session.id, state: 'recording', captureId, segmentId, at: startedAt };
      const remote = await runOperation(store, session.id, initial ? 'create' : 'resume:' + segmentId, initial ? 'create' : 'setState', payload);
      return { session: await store.get(session.id), interview: remote };
    })); },
    flush(session, store) { return enqueue(() => protect(session, store, () => flushNow(session, store))); },
    afterRecord(session, store) { return enqueue(() => protect(session, store, async () => {
      let result, uploadFailure;
      try { result = await flushNow(session, store); } catch (error) { uploadFailure = error; }
      const current = await store.get(session.id), state = { idle: 'interrupted', paused: 'paused', stopped: 'completed', interrupted: 'interrupted' }[current.status];
      if (state && current.onlineSync?.operations?.create) {
        const segment = current.segments.at(-1), at = segment?.endedAt ?? current.updatedAt;
        let remote = verify((await request(detailPath(classId, current.id))).interview, current);
        if (remote.state !== 'completed' && (remote.state !== state || remote.lastSequence !== current.chunkCount)) {
          await runOperation(store, current.id, `state:${segment?.id || 'none'}:${state}`, 'setState', { classId, interviewId: current.id, state, at, lastSequence: current.chunkCount });
          remote = verify((await request(detailPath(classId, current.id))).interview, current);
        }
        result = { ...result, interview: remote };
      }
      if (uploadFailure) throw uploadFailure;
      if (state && result?.interview?.state === state) await patch(store, session.id, sync => ({ ...sync, syncedStatus: current.status }));
      return { ...result, session: await store.get(session.id) };
    })); },
    stop() { stopped = true; for (const controller of requests) controller.abort(); },
    idle: () => queue,
  };
}

const stateLabel = state => ({ recording: '仍在访谈', paused: '已暂停', interrupted: '采集中断，末尾可能缺失', completed: '已结束' })[state] || '状态待确认';
const profileLabel = state => ({ awaiting_provider: '待接通声纹服务', awaiting_recollection: '已停用，待重新采集', disabled: '已停用', deleted: '已删除档案' })[state] || '登记状态待核对';
export const durationLabel = durationMs => {
  if (!Number.isFinite(durationMs) || durationMs < 0) return '录音时长待确认';
  const seconds = Math.floor(durationMs / 1000), hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds % 3600 / 60);
  return '录音 ' + (hours ? `${hours}小时` : '') + (minutes ? `${minutes}分` : '') + `${seconds % 60}秒`;
};
export const audioStatusLabel = interview => interview.completeAudio === true ? '原音已保存'
  : interview.completeAudio === false ? '原音尚未齐全' : '原音保存状态待确认';

/** Same-class review UI. Original audio/text and actor/version history remain visible. */
export function createOnlineInterviews({ member, memberName = id => id, request, scroller, embedded = false, onNavigate = () => {}, onRecords = () => {} }) {
  const root = element('section', { className: 'online-evidence', testId: 'online-interviews-view', tabindex: '-1' });
  let classroom, interviews = [], profiles = [], outline, page = null, alive = true, pending = false, generation = 0;
  let selectedInterviewId = null, selectedTurnId = null, entryKind = 'detail';
  const interviewPage = { index: 0 }, turnPages = new Map(), profilePage = { index: 0 };
  const playback = new Set(), pendingOperations = new Map(), viewPositions = new Map();
  const derivedIntents = new Map();
  const derivedKey = (action,payload) => canonical([payload.classId,payload.interviewId,action,payload.turnId || '']);
  function derivedState(interview,action,turnId) {
    const turn = interview.turns.find(item=>item.id===turnId), follow = interview.followup;
    if (action === 'followup') return { status:follow?.status, permission:follow?.retryAllowed, available:interview.advisorAvailable,
      binding:follow?.binding, jobs:(follow?.jobs || []).filter(job=>job.interviewId===interview.id && job.classId===interview.classId && job.binding===follow.binding) };
    if (!turn?.source || turn.source.version !== turn.version || turn.source.materialId !== turn.id) return {jobs:[]};
    const index = interview.turns.indexOf(turn), contextTurns = interview.turns.slice(Math.max(0,index-2),index+3).filter(item=>item!==turn)
      .map(item=>({turnId:item.id,text:item.effectiveText,identity:item.identity,source:item.source}));
    const binding = canonical({textVersion:turn.version,identityVersion:turn.identityVersion,contextTurns,sourceSha256:turn.source.sha256});
    return {status:turn.classificationStatus,permission:turn.retryAllowed,available:interview.classifierAvailable,binding,
      jobs:(interview.classificationJobs || []).filter(job=>job.interviewId===interview.id && job.classId===interview.classId && job.turnId===turnId && job.binding===binding),turn};
  }
  function allowsDerivedRetry(interview,action,turnId) {
    const state = derivedState(interview,action,turnId), job = state.jobs.at(-1);
    return state.status === 'failed' && state.available !== false && (state.permission === undefined || state.permission === true)
      && job?.status === 'failed' && (job.retryAllowed === undefined || job.retryAllowed === true)
      && (action !== 'classify' || state.turn.evidence.current?.origin !== 'human');
  }
  function settleDerived(next) {
    for (const [key,intent] of derivedIntents) {
      const interview = next.find(row=>row.id===intent.body.payload.interviewId && row.classId===intent.body.payload.classId);
      if (!interview) continue;
      const state = derivedState(interview,intent.body.action,intent.body.payload.turnId), job = state.jobs.at(-1);
      if (state.binding === intent.binding && job && !intent.beforeIds.includes(job.id) && !['unknown','outcome_unknown'].includes(job.status)) derivedIntents.delete(key);
    }
  }
  async function derivedCommand(action,payload) {
    const own = generation, key = derivedKey(action,payload), prior = derivedIntents.get(key);
    const value = await request(detailPath(payload.classId,payload.interviewId)), interview = value?.interview;
    if (!alive || own !== generation || classroom.id !== payload.classId) throw Object.assign(Error('访谈访问已结束。'),{staleView:true});
    if (value?.schema !== SCHEMA || interview?.id !== payload.interviewId || interview.classId !== payload.classId || !Array.isArray(interview.turns)) throw Error('访谈处理状态的来源无法核对。');
    interviews = interviews.map(row=>row.id===interview.id?interview:row);
    const state = derivedState(interview,action,payload.turnId);
    if (prior) { settleDerived([interview]); render(); return value; }
    if (!canWrite(interview) || !allowsDerivedRetry(interview,action,payload.turnId)) { render(); throw Error('只有当前来源允许的失败任务可以手动重试，请先核对处理状态。'); }
    const intent = {binding:state.binding,beforeIds:state.jobs.map(job=>job.id),confirmed:false,
      body:{schema:SCHEMA,operationId:crypto.randomUUID(),action,payload:structuredClone(payload)}};
    derivedIntents.set(key,intent);
    try {
      const result = await request('/api/online/interviews',{method:'POST',body:intent.body});
      if (!alive || own !== generation) throw Object.assign(Error('访谈访问已结束。'),{staleView:true});
      const fresh = result?.interview;
      if (result?.schema !== SCHEMA || fresh?.id !== payload.interviewId || fresh.classId !== payload.classId || !Array.isArray(fresh.turns)) throw Object.assign(Error('访谈任务受理结果尚待核对，只读取状态。'),{uncertain:true});
      const receipt = derivedState(fresh,action,payload.turnId), job = receipt.jobs.at(-1);
      if (receipt.binding !== intent.binding || !job || intent.beforeIds.includes(job.id)) throw Object.assign(Error('访谈任务受理结果尚待核对，只读取状态。'),{uncertain:true});
      intent.confirmed = true; interviews = interviews.map(row=>row.id===fresh.id?fresh:row);render();return result;
    } catch(error) {
      const uncertain = error?.uncertain || error?.outcomeUnknown || !error?.status || error.status >= 500
        || ['unknown','outcome_unknown','result_unknown'].includes(error.outcome) || /(?:OUTCOME|RESULT)_UNKNOWN/.test(error.code || '');
      if (!uncertain && !intent.confirmed) derivedIntents.delete(key);
      throw error;
    }
  }
  const canWrite = interview => interview.authorId === member.id || member.role === 'admin';
  function releaseAudio() { for (const item of playback) { item.audio.pause(); item.audio.removeAttribute('src'); item.audio.load(); URL.revokeObjectURL(item.url); } playback.clear(); }
  function note(text, error = false) { return element('p', { className: error ? 'online-error' : 'online-caption', text, ...(error ? { role: 'alert' } : {}) }); }
  function identityName(identity) {
    if (!identity) return '身份待确认'; if (identity.kind === 'unrelated') return '无关人员（仅本次访谈）';
    return identity.kind === 'student' ? classroom.students.find(item => item.id === identity.id)?.name ?? identity.id : memberName(identity.id);
  }
  function button(text, testId, action) {
    const node = element('button', { type: 'button', className: 'online-button' + (testId.includes('-save-') || testId.endsWith('-prepare') || testId.endsWith('-outline-save') ? ' is-primary' : ''), text, testId });
    if (text.startsWith('返回')) { node.textContent = '‹'; node.setAttribute('aria-label', text); node.classList.add('online-back'); }
    node.dataset.press = 'soft';
    node.addEventListener('click', () => {
      if (pending) return; const own = generation;
      pending = true; node.disabled = true;
      Promise.resolve().then(() => action(node)).catch(error => {
        if (!alive || own !== generation || error.staleView) return;
        root.querySelector('[data-testid="online-interviews-error"]')?.remove();
        const message = note(error.status === 409 ? '这份资料已有修改，输入仍保留。请复制需要保留的文字后返回刷新。' : error.message, true);
        message.dataset.testid = 'online-interviews-error'; root.append(message);
      }).finally(() => { pending = false; node.disabled = false; });
    }); return node;
  }
  async function command(action, payload) {
    if (action === 'classify' || action === 'followup') return derivedCommand(action,payload);
    const own = generation, key = canonical({ action, payload });
    if (!pendingOperations.has(key)) pendingOperations.set(key, crypto.randomUUID());
    const value = await request('/api/online/interviews', { method: 'POST', body: { schema: SCHEMA, operationId: pendingOperations.get(key), action, payload } });
    if (!alive || own !== generation) throw Object.assign(Error('访谈访问已结束。'), { staleView: true });
    pendingOperations.delete(key); return value;
  }
  const viewKey = value => canonical(value || { kind: 'list' });
  function rememberView(trigger) {
    if (!root.childElementCount) return false;
    const focused = root.contains(trigger) ? trigger : root.contains(document.activeElement) ? document.activeElement : null;
    viewPositions.set(viewKey(page), { scroll: scroller?.scrollTop ?? 0, focusId: focused?.dataset.testid,
      panels: Object.fromEntries([...root.querySelectorAll('.online-task-panels')].map(node => [node.dataset.testid, Number(node.dataset.active)])),
      expanded: [...root.querySelectorAll('details')].map((node, index) => node.open ? index : -1).filter(index => index >= 0) });
    return true;
  }
  function restoreView() {
    const position = viewPositions.get(viewKey(page));
    for (const node of root.querySelectorAll('.online-task-panels')) if (position?.panels?.[node.dataset.testid] != null) node.showPanel?.(position.panels[node.dataset.testid], false);
    if (position) [...root.querySelectorAll('details')].forEach((node, index) => { node.open = position.expanded.includes(index); });
    if (scroller) scroller.scrollTop = position?.scroll ?? 0;
    const focus = position?.focusId && [...root.querySelectorAll('[data-testid]')].find(node => node.dataset.testid === position.focusId);
    (focus || root).focus({ preventScroll: true });
  }
  async function refresh(trigger) {
    const restore = rememberView(trigger);
    const own = generation, value = await request(detailPath(classroom.id));
    if (!alive || own !== generation) return;
    if (value?.schema !== SCHEMA || !Array.isArray(value.interviews) || value.interviews.some(item => item.classId !== classroom.id)) throw Error('访谈资料来源不一致。');
    interviews = value.interviews; profiles = value.profiles || []; outline = value.outline;
    settleDerived(interviews);
    render(); if (restore) restoreView(); onRecords(interviews);
  }
  function navigate(next, trigger) {
    // Returning via the top button can scroll a long timeline away from the selected
    // turn. Keep its last source/edit anchor for the next visit to this interview.
    if (!(page?.kind === 'detail' && !next && selectedTurnId && viewPositions.has(viewKey(page)))) rememberView(trigger);
    releaseAudio();
    if (next?.id) {
      if (selectedInterviewId !== next.id) selectedTurnId = null;
      selectedInterviewId = next.id; if (next.turnId) selectedTurnId = next.turnId;
    }
    const back = !next || page && next.kind === 'detail' && page.kind !== 'detail';
    transitionTask(root, () => { page = next; render(); restoreView(); onNavigate(page); }, back ? -1 : 1);
  }
  function select(title, testId, choices, value = '') {
    const label = element('label', { className: 'online-field', text: title }), input = element('select', { testId });
    for (const [id, text] of choices) input.append(element('option', { value: id, text }));
    input.value = value; label.append(input); return { element: label, input };
  }
  const identityValue = identity => identity ? identity.kind === 'unrelated' ? 'unrelated' : `${identity.kind}:${identity.id}` : '';
  const parseIdentity = value => !value ? null : value === 'unrelated' ? { kind: 'unrelated' } : { kind: value.split(':')[0], id: value.slice(value.indexOf(':') + 1) };
  function identityChoices(includeUnrelated = true) {
    return [['', '身份待确认'], ['member:' + member.id, '观察员自己：' + memberName(member.id)],
      ...classroom.members.filter(item => item.memberId !== member.id).map(item => ['member:' + item.memberId, '同课观察员：' + memberName(item.memberId)]),
      ...classroom.students.map(student => ['student:' + student.id, `${student.number}号 ${student.name}`]), ...(includeUnrelated ? [['unrelated', '无关人员（仅本次访谈）']] : [])];
  }
  async function playSegment(interview, segment, target, range = null) {
    const own = generation;
    const chunks = interview.chunks.filter(chunk => chunk.segmentId === segment.id).sort((a, b) => a.segmentSequence - b.segmentSequence);
    if (!chunks.length || chunks.some((chunk, index) => chunk.segmentSequence !== index + 1 || !chunk.audioReady)) throw Error('这段原音尚未齐全，请补传后回听。');
    if (chunks.reduce((total, chunk) => total + chunk.byteLength, 0) > 128 * 1024 * 1024) throw Error('这段原音较长，请在采集设备回听或导出。');
    const blobs = [];
    for (const chunk of chunks) {
      const bytes = await request(audioPath(classroom.id, interview.id, chunk.id), { binary: true });
      if (!alive || own !== generation || !target.isConnected) return;
      const blob = new Blob([bytes], { type: chunk.mimeType });
      if (blob.size !== chunk.byteLength || await interviewHash(blob) !== chunk.sha256) throw Error('共享原音校验未通过，本机原音仍保留。');
      blobs.push(blob);
    }
    if (!alive || own !== generation || !target.isConnected) return;
    releaseAudio();
    const audio = element('audio', { controls: true, preload: 'metadata', testId: 'online-interview-audio' });
    const url = URL.createObjectURL(new Blob(blobs, { type: chunks[0].mimeType })); playback.add({ audio, url }); audio.src = url; target.replaceChildren(audio);
    if (range) {
      const start = Math.max(0, range.startMs - 3000 - chunks[0].startMs) / 1000;
      const end = Math.min(chunks.at(-1).endMs - chunks[0].startMs, range.endMs + 3000 - chunks[0].startMs) / 1000;
      audio.addEventListener('loadedmetadata', () => { audio.currentTime = start; }, { once: true });
      audio.addEventListener('timeupdate', () => { if (audio.currentTime >= end) audio.pause(); });
      audio.addEventListener('play', () => { if (audio.currentTime < start || audio.currentTime >= end) audio.currentTime = start; });
      target.append(note('回听含前后最多各3秒上下文，引用范围不变。'));
    }
    await audio.play().catch(() => {});
  }
  function audioControls(interview, container, range = null) {
    const target = element('div'), controls = element('div'), buttons = [];
    for (const [index, segment] of interview.segments.entries()) {
      const parts = interview.chunks.filter(item => item.segmentId === segment.id);
      if (range && !parts.some(chunk => chunk.endMs > range.startMs && chunk.startMs < range.endMs)) continue;
      buttons.push(button(`回听原音第${index + 1}段`, 'online-interview-play-' + segment.id, () => playSegment(interview, segment, target, range)));
    }
    if (buttons.length > 2) pagedItems(controls, buttons, { key: 'online-interview-audio-pages', size: 2, label: '组录音' });
    else controls.append(...buttons);
    container.append(controls, target);
  }
  function sourceView(interview, turn, batch = null, unit = null) {
    root.append(button('返回访谈', 'online-interview-back', node => navigate({ kind: 'detail', id: interview.id }, node)));
    const source = batch?.source ?? turn.source;
    const identity = batch ? Object.hasOwn(batch, 'identity') ? batch.identity
      : batch.identityVersion === turn.identityVersion ? turn.identity
        : turn.history.find(item => item.identityVersion === batch.identityVersion)?.identity ?? null : turn.identity;
    root.append(element('h3', { text: `${batch ? '分类时发言人：' : '当前发言人：'}${identityName(identity)}` }));
    const reference = unit?.source_refs?.[0];
    const sourcePane = element('div'), historyPane = element('div'), audioPane = element('div');
    sourcePane.append(note(`文字版本 ${source.version} · ${turn.firstFinal ? '首次转写' : '人工补录原话'}`), readingPages(source.text, { key: 'online-interview-source-reading', testId: 'online-interview-source-text',
      refs: reference && validateSourceRef(source, reference) ? [reference] : [], markTestId: 'online-interview-source-mark' }));
    historyPane.append(readingPages(`首次原话：${turn.firstFinal?.text ?? turn.manualOriginal?.text ?? '尚无'}\n`
      + (turn.history || []).map(history => `${memberName(history.actor)} · ${new Date(history.at).toLocaleString('zh-CN')} · ${history.action || history.type}\n${history.text ?? ''}`).join('\n'), { key: 'online-interview-source-history' }));
    audioControls(interview, audioPane, unit?.audio ?? turn.audio);
    root.append(taskPanels([{ label: '引用原文', node: sourcePane, tone: 'red' }, { label: '首次与修订', node: historyPane, tone: 'blue' }, { label: '回听原音', node: audioPane }], { key: 'online-interview-source-faces' }).element);
  }
  function editTurn(interview, turn, kind) {
    root.append(button('返回访谈', 'online-interview-back', node => navigate({ kind: 'detail', id: interview.id }, node)));
    root.append(element('h3', { text: kind === 'identity' ? '确认或纠正发言人' : kind === 'text' ? '修订原话' : '关联证据对象与指标' }));
    if (kind === 'text') {
      const input = element('textarea', { rows: 6, maxlength: 65536, testId: 'online-interview-edit-text' }); input.value = turn.effectiveText; root.append(input);
      root.append(button('保存文字修订', 'online-interview-save-text', async () => { await command('reviseTurn', { classId: classroom.id, interviewId: interview.id,
        turnId: turn.id, expectedVersion: turn.version, text: input.value }); await refresh(); navigate({ kind: 'detail', id: interview.id }); })); return;
    }
    if (kind === 'identity') {
      const identity = select('这段话是谁讲的', 'online-interview-identity', identityChoices(), identityValue(turn.identity));
      const identityPane = element('div'); identityPane.append(identity.element, note('默认只修改当前发言。其他同声音标签的发言可在“相关发言”逐条勾选。'));
      const related = element('div'), relatedCards = [];
      const checks = [];
      for (const candidate of interview.turns.filter(item => item.speakerLabel === turn.speakerLabel)) {
        const card = element('div'), label = element('label', { className: 'online-evidence-reject' }), input = element('input', { type: 'checkbox', value: candidate.id }); input.checked = candidate.id === turn.id;
        label.append(input, document.createTextNode(candidate.id === turn.id ? '当前发言（已选）' : '同时修改这段发言'));
        card.append(label, readingPages(candidate.effectiveText, { key: 'online-interview-related-' + candidate.id, chars: 96 })); relatedCards.push(card); checks.push(input);
      }
      pagedItems(related, relatedCards, { key: 'online-interview-related-pages', label: '段发言' });
      root.append(taskPanels([{ label: '发言人', node: identityPane, tone: 'blue' }, { label: '相关发言', node: related, tone: 'red' }], { key: 'online-interview-identity-steps' }).element);
      root.append(button('保存所选发言身份', 'online-interview-save-identity', async () => {
        const turnIds = checks.filter(item => item.checked).map(item => item.value); if (!turnIds.length) throw Error('请至少选择一段发言。');
        await command('bindSpeaker', { classId: classroom.id, interviewId: interview.id, turnIds, identity: parseIdentity(identity.input.value),
          expectedIdentityVersions: Object.fromEntries(interview.turns.filter(item => turnIds.includes(item.id)).map(item => [item.id, item.identityVersion])) });
        await refresh(); navigate({ kind: 'detail', id: interview.id });
      })); return;
    }
    const sourcePane = element('div'), relationPane = element('div');
    const text = element('textarea', { rows: 4, readonly: true, testId: 'online-interview-evidence-text' }); text.value = turn.effectiveText; sourcePane.append(text);
    let selection = { start: 0, end: [...turn.effectiveText].length };
    const selected = note(`已引用 ${selection.end} 字 · 可重新选择`); selected.dataset.testid = 'online-interview-evidence-quote';
    sourcePane.append(button('采用选中的原话', 'online-interview-select-source', () => {
      if (text.selectionEnd <= text.selectionStart) throw Error('请先在原话中选中一段文字。');
      selection = { start: utf16ToCodePoint(text.value, text.selectionStart), end: utf16ToCodePoint(text.value, text.selectionEnd) };
      selected.textContent = `已引用 ${selection.end - selection.start} 字 · 原文范围已保留`;
    }), selected);
    const old = turn.evidence.current?.units?.[0], students = [], indicators = [];
    const choicesPanels = [];
    for (const [title, choices, saved, nodes] of [['这段话描述的学生（与发言人分别选择）', classroom.students.map(item => [item.id, `${item.number}号 ${item.name}`]), old?.subjectIds || [], students],
      ['相关指标', guidanceCatalog.indicators.map(item => [item.id, `${item.id} ${item.name}`]), old?.indicatorIds || [], indicators]]) {
      const section = element('fieldset', { className: 'online-checks' }); section.append(element('legend', { text: title }));
      for (const [id, label] of choices) { const line = element('label'), input = element('input', { type: 'checkbox', value: id }); input.checked = saved.includes(id); line.append(input, document.createTextNode(label)); section.append(line); nodes.push(input); }
      pagedChoices(section, { key: 'online-interview-evidence-' + (nodes === students ? 'students' : 'indicators') }); choicesPanels.push(section);
    }
    const type = select('来源性质', 'online-interview-source-type', [['unknown', '尚不明确'], ['student_self_report', '学生自述'], ['peer_report', '同伴转述'], ['observer_description', '观察员描述'], ['interviewer_question', '采访问题（仅上下文）']], old?.sourceType || 'unknown');
    relationPane.append(type.element, note('未确认的对象或指标可以留空；采访问题保留为上下文。自动分类服务尚未接通。'));
    root.append(taskPanels([{ label: '1 原话', node: sourcePane, tone: 'red' }, { label: '2 学生', node: choicesPanels[0] }, { label: '3 指标', node: choicesPanels[1], tone: 'blue' }, { label: '4 来源', node: relationPane, tone: 'red' }], { key: 'online-interview-evidence-steps' }).element);
    root.append(button('保存证据关联', 'online-interview-save-evidence', async () => {
      const unit = { id: old?.id || 'unit-' + turn.id, subjectIds: students.filter(item => item.checked).map(item => item.value),
        indicatorIds: indicators.filter(item => item.checked).map(item => item.value), sourceType: type.input.value,
        source_refs: [makeSourceRef(turn.source, selection.start, selection.end)], audio: old?.audio ?? turn.audio ?? null, status: 'human_modified' };
      const units = [...(!turn.evidence.current?.stale ? turn.evidence.current?.units?.filter(item => item.id !== old?.id) || [] : []), unit];
      await command('saveEvidence', { classId: classroom.id, interviewId: interview.id, turnId: turn.id, expectedVersion: turn.version,
        expectedIdentityVersion: turn.identityVersion, expectedEvidenceRevision: turn.evidence.revision, units });
      await refresh(); navigate({ kind: 'detail', id: interview.id });
    }));
  }
  function detail(interview) {
    const heading = element('header', { className: 'online-interview-heading' });
    heading.append(button('返回列表', 'online-interview-back', node => navigate(null, node)), element('h3', { text: memberName(interview.authorId) + '的访谈' }));
    root.append(heading, note(`${stateLabel(interview.state)} · ${durationLabel(interview.durationMs)} · ${audioStatusLabel(interview)}`));
    const turnHost = element('div'), exportHost = element('div', { className: 'online-interview-tools' }), outlineHost = element('div'), cards = [];
    audioControls(interview, exportHost);
    for (const includeAudio of [false, true]) exportHost.append(button(includeAudio ? '导出访谈原音资料包' : '导出访谈文字与索引',
      includeAudio ? 'online-interview-export-audio' : 'online-interview-export-text', async () => {
        const own = generation, fresh = (await request(detailPath(classroom.id, interview.id))).interview;
        if (!alive || own !== generation) return;
        const result = await exportSharedInterview({ interview: fresh, includeAudio,
          fetchAudio: chunk => request(audioPath(classroom.id, fresh.id, chunk.id), { binary: true }) });
        if (!alive || own !== generation) return;
        const url = URL.createObjectURL(new Blob([result.bytes], { type: 'application/zip' }));
        const anchor = element('a', { href: url, download: result.filename }); root.append(anchor); anchor.click(); anchor.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        let resultNote = exportHost.querySelector('[data-testid="online-interview-export-result"]');
        if (!resultNote) { resultNote = note(''); resultNote.dataset.testid = 'online-interview-export-result'; exportHost.append(resultNote); }
        resultNote.textContent = result.index.completeness === 'partial_or_unknown' ? '已导出当前已有资料；索引保留缺料及未知状态。' : '已导出当前资料和已校验原音。';
      }));
    const outlineText = element('div'), followup = element('div'), follow = interview.followup;
    outlineText.append(readingPages(interview.outline.map((text, i) => (i + 1) + '. ' + text).join('\n') || '尚无本次访谈提纲。', { key: 'online-interview-outline-reading' }));
    followup.append(readingPages(follow?.current?.question || '暂无根据已保存原话生成的追问，可使用基础提纲。', { key: 'online-interview-followup-reading' }),
      note(follow?.status === 'failed' ? '本次更新失败；已有且仍有效的追问保留。' : follow?.status === 'unknown' ? '上次结果待核对，不会重复请求。' : '可选问题；是否提问由观察员决定。'),
      button('刷新追问状态', 'online-interview-followup-refresh', refresh));
    if (derivedIntents.has(derivedKey('followup',{classId:classroom.id,interviewId:interview.id}))) followup.append(note('上次追问请求待核对，只刷新状态，不重新提交。'));
    if (allowsDerivedRetry(interview,'followup') && canWrite(interview) && !derivedIntents.has(derivedKey('followup',{classId:classroom.id,interviewId:interview.id}))) followup.append(button('重试追问', 'online-interview-followup-retry', async () => {
      await command('followup', { classId: classroom.id, interviewId: interview.id, retry: true }); await refresh();
    }));
    outlineHost.append(taskPanels([{ label: '本次提纲', node: outlineText }, { label: '可选追问', node: followup, tone: 'blue' }], { key: 'online-interview-question-faces' }).element);
    if (!interview.turns.length) turnHost.append(note('尚无共享文字。原音已保存的片段可以回听；采集设备的人工补录可随后同步。'));
    for (const turn of interview.turns) {
      const card = element('article', { className: 'online-card online-interview-card', testId: 'online-interview-turn-' + turn.id });
      card.dataset.selected = String(selectedTurnId === turn.id);
      card.append(element('h4', { text: identityName(turn.identity) }));
      const original = element('div'), evidence = element('div'), derivation = element('div'), evidenceButtons = [];
      derivation.append(note(({ waiting_source: '先保存原音与完整原话，再提取指标候选。', queued: '等待提取指标候选。', running: '正在提取指标候选。', completed: '提取已更新；模型结果仍是候选，人工修订另行留痕。', failed: '本次提取失败，可手动重试。', unknown: '上次提取结果待核对，不会重复请求。', unavailable: '指标提取暂未启用。' })[turn.classificationStatus] || '尚无提取状态。'), button('刷新处理状态', 'online-interview-derived-refresh-' + turn.id, refresh));
      if (derivedIntents.has(derivedKey('classify',{classId:classroom.id,interviewId:interview.id,turnId:turn.id}))) derivation.append(note('上次提取请求待核对，只刷新状态，不重新提交。'));
      if (allowsDerivedRetry(interview,'classify',turn.id) && canWrite(interview) && !derivedIntents.has(derivedKey('classify',{classId:classroom.id,interviewId:interview.id,turnId:turn.id}))) derivation.append(button('重试提取', 'online-interview-derived-retry-' + turn.id, async () => {
        await command('classify', { classId: classroom.id, interviewId: interview.id, turnId: turn.id, retry: true }); await refresh();
      }));
      original.append(readingPages(turn.effectiveText, { key: 'online-interview-turn-reading-' + turn.id, chars: 32 }),
        button('查看原始来源', 'online-interview-source-' + turn.id, node => navigate({ kind: 'source', id: interview.id, turnId: turn.id }, node)));
      for (const unit of turn.evidence.current?.units || []) evidenceButtons.push(button(`${unit.subjectIds.map(id => classroom.students.find(item => item.id === id)?.name || id).join('、') || '对象待定'} · ${unit.indicatorIds.join('、') || '指标待定'}${turn.evidence.current.stale ? '（来源已变化）' : ''}`,
        'online-interview-evidence-' + unit.id, node => navigate({ kind: 'source', id: interview.id, turnId: turn.id, unitId: unit.id }, node)));
      for (const batch of turn.evidence.history || []) for (const unit of batch.units || []) evidenceButtons.push(button(`历史版本${batch.revision} · ${unit.indicatorIds.join('、') || '指标待定'}`,
        `online-interview-history-${turn.id}-${batch.revision}-${unit.id}`, node => navigate({ kind: 'source', id: interview.id, turnId: turn.id, unitId: unit.id, batchRevision: batch.revision }, node)));
      if (evidenceButtons.length) pagedItems(evidence, evidenceButtons, { key: 'online-interview-turn-evidence-' + turn.id, size: 2, label: '组依据' });
      else evidence.append(note('尚无证据关联，原话仍完整保留。'));
      card.append(taskPanels([{ label: '原话', node: original, tone: 'red' }, { label: '证据与历史', node: evidence, tone: 'blue' }, { label: '提取状态', node: derivation }], { key: 'online-interview-turn-faces-' + turn.id }).element);
      if (canWrite(interview)) {
        const actions = element('div', { className: 'online-interview-edit-actions' });
        for (const [kind, text] of [['text', '修订原话'], ['identity', '发言人'], ['evidence', '对象与指标']])
          actions.append(button(text, `online-interview-edit-${kind}-${turn.id}`, node => navigate({ kind, id: interview.id, turnId: turn.id }, node)));
        card.append(actions);
      }
      cards.push(card);
    }
    if (!turnPages.has(interview.id)) turnPages.set(interview.id, { index: 0 });
    if (cards.length) pagedItems(turnHost, cards, { key: 'online-interview-turn-pages', state: turnPages.get(interview.id), label: '段原话', beforeChange: releaseAudio });
    root.append(taskPanels([{ label: '访谈原话', node: turnHost, tone: 'red' }, { label: '原音与导出', node: exportHost, tone: 'blue' }, { label: '提纲', node: outlineHost }], { key: 'online-interview-detail-faces' }).element);
  }
  function voiceprints() {
    const heading = element('header', { className: 'online-interview-heading' }); heading.append(element('h3', { text: '团队声纹档案' }), button('返回列表', 'online-interview-back', node => navigate(null, node))); root.append(heading);
    const newPane = element('div'), profilesPane = element('div'), cards = [];
    newPane.append(note('声纹服务尚未接通。待登记档案不会上传音频，不代表完成云端注册。无关人员仅在本次访谈记住。'));
    const identity = select('准备登记的团队成员', 'online-voiceprint-new-identity', identityChoices(false)); newPane.append(identity.element);
    const preparedIds = new Map();
    newPane.append(button('保存待登记档案', 'online-voiceprint-prepare', async () => {
      const person = parseIdentity(identity.input.value); if (!person) throw Error('请选择具体观察员或学生。');
      const key = canonical(person); if (!preparedIds.has(key)) preparedIds.set(key, crypto.randomUUID());
      await command('voiceprint', { classId: classroom.id, profileId: preparedIds.get(key), expectedVersion: 0, operation: 'prepare', identity: person }); await refresh();
    }));
    for (const profile of profiles) {
      const card = element('article', { className: 'online-card online-interview-card', testId: 'online-voiceprint-' + profile.id });
      const statePane = element('div'), operationPane = element('div'), correctionPane = element('div'), historyPane = element('div');
      card.append(element('h4', { text: identityName(profile.identity) }));
      statePane.append(note(profileLabel(profile.state)), note(profile.providerRegistered ? '供应商登记状态需核对' : '尚未在供应商登记'));
      if (profile.state !== 'deleted') {
        for (const [operation, title] of [['disable', '停用'], ['enable', '重新启用待登记档案'], ['recollect', '停用并重新采集']]) {
          if (operation === 'enable' && !['disabled', 'awaiting_recollection'].includes(profile.state) || operation === 'disable' && profile.state === 'disabled') continue;
          operationPane.append(button(title, `online-voiceprint-${operation}-${profile.id}`, async () => { await command('voiceprint', { classId: classroom.id, profileId: profile.id, expectedVersion: profile.version, operation }); await refresh(); }));
        }
        const correction = select('修正登记身份', 'online-voiceprint-identity-' + profile.id, identityChoices(false), identityValue(profile.identity)); correctionPane.append(correction.element,
          button('保存档案身份修正', 'online-voiceprint-correct-' + profile.id, async () => { const person = parseIdentity(correction.input.value); if (!person) throw Error('请选择具体人员。');
            await command('voiceprint', { classId: classroom.id, profileId: profile.id, expectedVersion: profile.version, operation: 'identity', identity: person }); await refresh(); }));
        let confirmed = false; statePane.append(button('删除声纹档案', 'online-voiceprint-delete-' + profile.id, async node => {
          if (!confirmed) { confirmed = true; node.textContent = '确认删除档案（保留原始访谈）'; return; }
          await command('voiceprint', { classId: classroom.id, profileId: profile.id, expectedVersion: profile.version, operation: 'delete' }); await refresh();
        }));
      }
      historyPane.append(readingPages((profile.history || []).map(item => `${memberName(item.actor)} · ${new Date(item.at).toLocaleString('zh-CN')} · ${item.operation}`).join('\n') || '暂无操作记录。', { key: 'online-voiceprint-history-' + profile.id }));
      if (profile.state === 'deleted') { correctionPane.append(note('此档案已删除，原始访谈仍保留。')); operationPane.append(note('已删除档案无法启用。')); }
      card.append(taskPanels([{ label: '状态', node: statePane, tone: 'blue' }, { label: '启停', node: operationPane }, { label: '身份', node: correctionPane, tone: 'red' }, { label: '历史', node: historyPane, tone: 'blue' }], { key: 'online-voiceprint-faces-' + profile.id }).element); cards.push(card);
    }
    if (cards.length) pagedItems(profilesPane, cards, { key: 'online-voiceprint-pages', state: profilePage, label: '份档案' });
    else profilesPane.append(note('暂无团队声纹档案，可在“新增档案”保存待登记信息。'));
    root.append(taskPanels([{ label: '已有档案', node: profilesPane, tone: 'blue' }, { label: '新增档案', node: newPane }], { key: 'online-voiceprint-sections' }).element);
  }
  function baseOutline() {
    root.append(button('返回访谈列表', 'online-interview-back', node => navigate(null, node)), element('h3', { text: '团队基础访谈提纲' }),
      note('仅用于之后新建的访谈；已建立的访谈保留各自提纲。每行填写一个中立问题。'));
    const input = element('textarea', { rows: 8, testId: 'online-interview-base-outline' }); input.value = (outline?.questions || []).map(item => item.question).join('\n'); root.append(input);
    root.append(button('保存基础提纲', 'online-interview-base-outline-save', async () => {
      const questions = input.value.split('\n').map(text => text.trim()).filter(Boolean).map((question, index) => ({ id: outline?.questions[index]?.id || crypto.randomUUID(),
        question, indicatorIds: outline?.questions[index]?.indicatorIds || [] }));
      await command('saveBaseOutline', { classId: classroom.id, expectedVersion: outline?.version ?? 0, questions }); await refresh(); navigate(null);
    }));
  }
  function render() {
    releaseAudio(); root.replaceChildren();
    root.dataset.page = page?.kind || 'list';
    if (!classroom) return;
    if (embedded && !page) return;
    if (page?.kind === 'voiceprints') { voiceprints(); return; }
    if (page?.kind === 'baseOutline' && member.role === 'admin') { baseOutline(); return; }
    if (page) {
      const interview = interviews.find(item => item.id === page.id), turn = interview?.turns.find(item => item.id === page.turnId);
      if (!interview) { page = null; }
      else if (page.kind === 'detail') { detail(interview); return; }
      else if (turn && page.kind === 'source') { const batch = page.batchRevision ? turn.evidence.history.find(item => item.revision === page.batchRevision) : turn.evidence.current;
        sourceView(interview, turn, page.unitId ? batch : null, batch?.units.find(unit => unit.id === page.unitId)); return; }
      else if (turn && canWrite(interview)) { editTurn(interview, turn, page.kind); return; }
    }
    const listPane = element('div'), toolsPane = element('div', { className: 'online-interview-tools' }), cards = [];
    toolsPane.append(note('同课成员可查看原音与文字；采集者和管理员可修订。实时转写与声纹服务暂未接通；已保存原话的指标候选在提取状态中查看。'),
      button('刷新访谈', 'online-interviews-refresh', refresh), button('团队声纹档案', 'online-interviews-voiceprints', node => navigate({ kind: 'voiceprints' }, node)));
    if (member.role === 'admin') toolsPane.append(button('维护基础提纲', 'online-interviews-base-outline', node => navigate({ kind: 'baseOutline' }, node)));
    if (!interviews.length) listPane.append(note('暂无共享访谈。本机已保存的访谈可以稍后补传。'));
    for (const interview of interviews) {
      const card = element('article', { className: 'online-card online-interview-card', testId: 'online-interview-' + interview.id });
      card.dataset.selected = String(selectedInterviewId === interview.id);
      card.append(element('h3', { text: memberName(interview.authorId) + ' · ' + new Date(interview.createdAt).toLocaleString('zh-CN') }),
        note(`${stateLabel(interview.state)} · ${durationLabel(interview.durationMs)} · ${audioStatusLabel(interview)} · ${interview.turns.length}段原话`),
        button('查看访谈', 'online-interview-open-' + interview.id, node => navigate({ kind: 'detail', id: interview.id }, node))); cards.push(card);
    }
    if (cards.length) pagedItems(listPane, cards, { key: 'online-interviews-pages', state: interviewPage, label: '次访谈' });
    root.append(taskPanels([{ label: '同课访谈', node: listPane, tone: 'red' }, { label: '访谈管理', node: toolsPane, tone: 'blue' }], { key: 'online-interviews-sections' }).element);
  }
  return { element: root, async activate(nextClassroom) { if (classroom?.id !== nextClassroom.id) generation++; classroom = nextClassroom; await refresh(); },
    get records() { return interviews; }, get currentPage() { return page; },
    open(id, trigger, extra = {}) { entryKind = extra.kind || 'detail'; navigate({ kind: 'detail', id, ...extra }, trigger); },
    openTools(kind, trigger) { navigate({ kind }, trigger); },
    back() { if (!page) return false; navigate(page.id && page.kind !== 'detail' && page.kind !== entryKind ? { kind: 'detail', id: page.id } : null); return true; },
    get autoRefreshBlocked() { return pending || Boolean(page) || [...playback].some(item => !item.audio.paused); },
    deactivate() { releaseAudio(); }, clear() { generation++; releaseAudio(); interviews = []; profiles = []; outline = null; page = null; selectedInterviewId = null; selectedTurnId = null;
      viewPositions.clear(); root.replaceChildren(); pendingOperations.clear(); },
    destroy() { alive = false; generation++; releaseAudio(); root.replaceChildren(); },
  };
}
