import { createHttpTransport, HttpTransportError } from './http-transport.ts';
import { syncObject, syncError, syncMessage, syncCode, withSyncOwner } from './sync-types.ts';
import type { MaterialSyncOptions, MaterialSyncState, MaterialItem, MaterialReceipt, MaterialProjection } from './sync-types.ts';
import { canonical, digest, same } from '../../../data/value.mjs';
import { projectOnlineMaterials } from '../../../fusion/online-material-source.mjs';
import { createFirstTextServerConfirmation } from './first-text-server-confirmation.ts';

const PROTOCOL = 'kdl.shared.v1';
const failure = syncError;

// The original local ledger is the durable outbox. Every flush reconciles the
// server's authenticated receipt, so losing a response or reloading cannot make
// an unacknowledged upload disappear. This module has no ASR dependency.
export function createOnlineMaterialSync({ classId, memberId, sessionId, deviceId, runtime,
  readContexts, fetcher = globalThis.fetch, getCsrfToken, onChange = () => {}, timeoutMs = 15000, isCurrent = () => true, locks }: MaterialSyncOptions) {
  if (!classId || !memberId || !sessionId || !deviceId || typeof runtime?.data?.readCaptures !== 'function'
    || typeof runtime.data.readAttemptAudio !== 'function' || typeof readContexts !== 'function' || typeof getCsrfToken !== 'function')
    throw failure('SHARED_DEPENDENCY_REQUIRED', '课堂材料同步尚未准备好。');
  const transport = createHttpTransport({ fetcher, timeoutMs });
  const confirmation = runtime.tasks && runtime.data.readOperation && runtime.data.execute ? createFirstTextServerConfirmation({
    tasks: runtime.tasks, data: { readCaptures: runtime.data.readCaptures.bind(runtime.data),
      readAttemptAudio: runtime.data.readAttemptAudio.bind(runtime.data), readOperation: runtime.data.readOperation.bind(runtime.data), execute: runtime.data.execute.bind(runtime.data) },
    sessionId, memberId, classId, fetcher, isCurrent, timeoutMs }) : null;
  let stopped = false, running: Promise<MaterialSyncState> | null = null, rerun = false;
  const requests = new Set<AbortController>();
  // Receipts only live for this synchronizer. A new page must reconcile again.
  // The complete original source, captured assignment and first-text value form
  // the key; acquiring text later or changing any claim invalidates the receipt.
  const receipts = new Map<string, string | undefined>();
  const receiptKey = (item: MaterialItem) => canonical({ classId, memberId, id: item.id, deviceId: item.deviceId,
    studentIds: [...item.studentIds].sort(), source: item.source, firstTranscript: item.firstTranscript });
  let state: MaterialSyncState = { scope: 'local_saved_materials', known: false, busy: false, stopped: false, totalCount: null, pendingCount: null,
    syncedCount: 0, waitingTranscriptCount: null, awaitingLocalCount: null, error: '', issues: [], lastSyncedAt: null };
  const snapshot = () => structuredClone(state);
  const emit = () => { try { if (isCurrent()) onChange(snapshot()); } catch { /* UI failure must not alter evidence or transport. */ } };
  const live = () => { if (!isCurrent()) throw failure('SHARED_SCOPE_CHANGED', '当前账号或课堂已变化，本次补传已暂停，原始资料保留。'); if (stopped) throw failure('SHARED_SYNC_STOPPED', '材料补传已暂停，原音仍保存在本机。'); };

  async function request(path: string, method = 'GET', body?: unknown, mimeType?: string): Promise<unknown> {
    live(); const controller = new AbortController(); requests.add(controller);
    try {
      const response = await transport.request({ path, method, signal: controller.signal, isCurrent: () => { live(); return true; },
        ...(method === 'GET' ? {} : { csrfToken: async () => { const token = await getCsrfToken(); live(); if (!token) throw failure('SHARED_SESSION_UNAVAILABLE', '请重新连接课堂后补传材料。'); return token; } }),
        ...(mimeType ? { body: body as Uint8Array<ArrayBuffer>, mimeType } : { json: body }) });
      live(); const value = response.value;
      if (!syncObject(value)) throw failure('SHARED_RESPONSE_INVALID', '共享服务的保存回执不完整，请稍后补传。');
      if (!response.ok) {
        if (response.status === 404 && method === 'GET' && (syncObject(value.error) ? value.error.code : undefined) === 'ONLINE_MATERIAL_NOT_FOUND') return null;
        const error = syncObject(value.error) ? value.error : {};
        throw Object.assign(failure(typeof error.code === 'string' ? error.code : 'SHARED_REQUEST_FAILED', typeof error.message === 'string' ? error.message : '共享暂未完成，原音与文字仍保存在本机。', response.status),
          { outcome: typeof error.outcome === 'string' ? error.outcome : '', uncertain: response.status >= 500 || ['unknown','outcome_unknown','result_unknown'].includes(String(error.outcome)) });
      }
      if (value.protocol !== PROTOCOL) throw failure('SHARED_RESPONSE_INVALID', '共享服务的保存回执不完整，请稍后补传。');
      return value.material;
    } catch (error) {
      live();
      if (error instanceof HttpTransportError) throw Object.assign(failure(error.kind === 'timeout' ? 'SHARED_REQUEST_TIMEOUT' : 'SHARED_RESPONSE_INVALID', error.kind === 'network' && error.cause instanceof Error ? error.cause.message : '材料补传暂未收到完整回执，联网后可继续核对补传。', error.status), { uncertain: error.uncertain, outcome: error.outcome });
      throw error;
    } finally { requests.delete(controller); }
  }
  function verify(material: unknown, item: MaterialItem, { requireAudio = false, requireText = false } = {}): MaterialReceipt {
    if (!syncObject(material) || material.id !== item.id || material.classId !== classId || material.authorId !== memberId
      || material.deviceId !== item.deviceId || !Array.isArray(material.studentIds)
      || !same([...material.studentIds].sort(), [...item.studentIds].sort()) || !same(material.source, item.source)
      || !Number.isSafeInteger(material.version) || Number(material.version) < 1 || typeof material.audioReady !== 'boolean'
      || requireAudio && !material.audioReady)
      throw failure('SHARED_RECEIPT_MISMATCH', '共享回执与本机原始材料不一致，已停止这条材料的补传。');
    if (material.firstTranscript && item.firstTranscript
      && (!syncObject(material.firstTranscript) || (material.firstTranscript.text !== item.firstTranscript.text || material.firstTranscript.textSource !== item.firstTranscript.textSource)))
      throw failure('SHARED_FIRST_TEXT_CONFLICT', '共享端的首次文字与本机不一致，原文已保留，请核对。');
    if (requireText && !material.firstTranscript)
      throw failure('SHARED_RECEIPT_MISMATCH', '共享文字尚未得到保存确认。');
    return material as unknown as MaterialReceipt;
  }
  async function upload(item: MaterialItem) {
    // Read-back is mandatory even if a matching remote receipt already exists.
    // Metadata alone must never claim that missing/corrupt local audio is safe.
    const saved = await runtime.data.readAttemptAudio(sessionId, item.source.draftId, item.source.attemptId); live();
    if (!(saved.bytes instanceof Uint8Array) || saved.bytes.byteLength !== item.source.audio.byteLength
      || (await digest(saved.bytes)).value !== item.source.audio.sha256)
      throw failure('SHARED_LOCAL_AUDIO_MISMATCH', '本机原音校验未通过，暂未共享这条材料。');
    const path = '/api/online/materials/' + encodeURIComponent(item.id);
    let raw = await request(path);
    if (!raw) raw = await request(path + '/source', 'PUT', { classId, deviceId: item.deviceId, source: item.source });
    let material = verify(raw, item);
    if (!material.audioReady) material = verify(await request(path + '/audio', 'PUT', saved.bytes, item.source.audio.mimeType), item, { requireAudio: true });
    if (item.firstTranscript && !material.firstTranscript)
      material = verify(await request(path + '/transcript', 'PUT', item.firstTranscript), item, { requireAudio: true, requireText: true });
    verify(material, item, { requireAudio: true, requireText: Boolean(item.firstTranscript) });
  }
  async function scan() {
    live();
    let projected: MaterialProjection;
    try {
      const [{ snapshot: source, captures }, contexts] = await Promise.all([runtime.data.readCaptures(sessionId), readContexts()]); live();
      projected = projectOnlineMaterials({ sessionId, snapshot: source, captures, contexts });
    } catch (error) {
      if (!stopped) { state = { ...state, known: false, totalCount: null, pendingCount: null, waitingTranscriptCount: null,
        awaitingLocalCount: null, syncedCount: 0, error: syncMessage(error, '本机材料尚未核对完成。'),
        issues: [{ id: sessionId, code: syncCode(error, 'SHARED_SCAN_FAILED'), message: syncMessage(error, '本机材料尚未核对完成。') }] }; emit(); }
      return;
    }
    const { items, issues, awaitingLocalCount } = projected;
    state = { ...state, known: true, totalCount: items.length + issues.length, pendingCount: items.length + issues.length,
      syncedCount: 0, waitingTranscriptCount: items.filter(item => item.awaitingTranscript).length,
      awaitingLocalCount, error: issues[0]?.message || '', issues: [...issues], serverConfirmationPendingCount: 0, serverConfirmationError: '' }; emit();
    for (const item of items) {
      if (stopped) break;
      try {
        const key = receiptKey(item);
        if (receipts.get(item.id) !== key) { await upload(item); live(); receipts.set(item.id, key); }
        if (confirmation && runtime.tasks && item.firstTranscript?.textSource === 'asr') {
          const row = await runtime.tasks.read(sessionId); live();
          const task = row.tasks.find(task => task.state === 'completed' && task.draftId === item.source.draftId && task.attemptId === item.source.attemptId
            && task.command?.type === 'asrResult' && task.command.text === item.firstTranscript?.text);
          if (task) {
            const result = await confirmation.confirm({ task, materialId: item.id }); live();
            if (result.status === 'unconfirmed') { state.serverConfirmationPendingCount = (state.serverConfirmationPendingCount ?? 0) + 1; state.serverConfirmationError ||= result.code; }
          }
        }
        state.syncedCount++; state.pendingCount = Math.max(0, (state.pendingCount ?? 0) - 1);
      }
      catch (error) {
        if (stopped) break;
        state.issues.push({ id: item.id, code: syncCode(error, 'SHARED_UPLOAD_FAILED'), message: syncMessage(error, '材料暂未完成补传。') });
        state.error ||= syncMessage(error, '材料暂未完成补传。');
      }
      emit();
    }
    if (!stopped && state.pendingCount === 0) state.lastSyncedAt = new Date().toISOString();
    emit();
  }
  function flush() {
    if (stopped) return Promise.resolve(snapshot());
    if (running) { rerun = true; return running; }
    state.busy = true;
    running = (async () => {
      do { rerun = false; try { await withSyncOwner(JSON.stringify(['materials', classId, memberId, sessionId]), { locks }, live, scan); } catch (error) { state = { ...state, known: false, pendingCount: null, totalCount: null, error: syncMessage(error, '同步占用尚未核对。') }; emit(); } } while (rerun && !stopped);
    })().finally(() => { running = null; state.busy = false; emit(); }).then(snapshot);
    emit(); return running;
  }
  emit();
  return { flush, snapshot, idle: () => running ?? Promise.resolve(snapshot()),
    stop() { stopped = true; rerun = false; state.stopped = true; receipts.clear(); for (const request of requests) request.abort(); emit(); } };
}
