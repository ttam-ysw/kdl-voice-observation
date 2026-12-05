import { canonical, digest, same } from '../data/value.mjs';
import { projectOnlineMaterials } from '../fusion/online-material-source.mjs';

const PROTOCOL = 'kdl.shared.v1';
const failure = (code, message) => Object.assign(Error(message), { code });

// The original local ledger is the durable outbox. Every flush reconciles the
// server's authenticated receipt, so losing a response or reloading cannot make
// an unacknowledged upload disappear. This module has no ASR dependency.
export function createOnlineMaterialSync({ classId, memberId, sessionId, deviceId, runtime,
  readContexts, fetcher = globalThis.fetch, getCsrfToken, onChange = () => {}, timeoutMs = 15000 }) {
  if (!classId || !memberId || !sessionId || !deviceId || !runtime?.data?.readCaptures
    || !runtime.data.readAttemptAudio || typeof readContexts !== 'function' || typeof getCsrfToken !== 'function')
    throw failure('SHARED_DEPENDENCY_REQUIRED', '课堂材料同步尚未准备好。');
  let stopped = false, running = null, rerun = false;
  const requests = new Set();
  // Receipts only live for this synchronizer. A new page must reconcile again.
  // The complete original source, captured assignment and first-text value form
  // the key; acquiring text later or changing any claim invalidates the receipt.
  const receipts = new Map();
  const receiptKey = item => canonical({ classId, memberId, id: item.id, deviceId: item.deviceId,
    studentIds: [...item.studentIds].sort(), source: item.source, firstTranscript: item.firstTranscript });
  let state = { scope: 'local_saved_materials', known: false, busy: false, stopped: false, totalCount: null, pendingCount: null,
    syncedCount: 0, waitingTranscriptCount: null, awaitingLocalCount: null, error: '', issues: [], lastSyncedAt: null };
  const snapshot = () => structuredClone(state);
  const emit = () => { try { onChange(snapshot()); } catch { /* UI failure must not alter evidence or transport. */ } };
  const live = () => { if (stopped) throw failure('SHARED_SYNC_STOPPED', '材料补传已暂停，原音仍保存在本机。'); };

  async function request(path, method = 'GET', body, mimeType) {
    live();
    const controller = new AbortController(); requests.add(controller);
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const csrfToken = method === 'GET' ? '' : await getCsrfToken(); live();
      if (method !== 'GET' && !csrfToken) throw failure('SHARED_SESSION_UNAVAILABLE', '请重新连接课堂后补传材料。');
      const response = await fetcher(path, { method, credentials: 'same-origin', redirect: 'error', cache: 'no-store',
        signal: controller.signal, headers: { 'x-kdl-request': '1', ...(method === 'GET' ? {} : {
          'x-csrf-token': csrfToken, 'content-type': mimeType || 'application/json' }) },
        ...(body === undefined ? {} : { body: mimeType ? body : JSON.stringify(body) }) });
      live();
      let value;
      try { value = await response.json(); } catch { throw failure('SHARED_RESPONSE_INVALID', '共享服务的保存回执不完整，请稍后补传。'); }
      if (!response.ok) {
        if (response.status === 404 && method === 'GET' && value?.error?.code === 'ONLINE_MATERIAL_NOT_FOUND') return null;
        throw failure(value?.error?.code || 'SHARED_REQUEST_FAILED', value?.error?.message || '共享暂未完成，原音与文字仍保存在本机。');
      }
      if (value?.protocol !== PROTOCOL) throw failure('SHARED_RESPONSE_INVALID', '共享服务的保存回执不完整，请稍后补传。');
      return value.material;
    } catch (error) {
      if (controller.signal.aborted) throw failure(stopped ? 'SHARED_SYNC_STOPPED' : 'SHARED_REQUEST_TIMEOUT',
        stopped ? '材料补传已暂停，原音仍保存在本机。' : '材料补传暂未收到回执，联网后可继续补传。');
      throw error;
    } finally { clearTimeout(timeout); requests.delete(controller); }
  }
  function verify(material, item, { requireAudio = false, requireText = false } = {}) {
    if (!material || material.id !== item.id || material.classId !== classId || material.authorId !== memberId
      || material.deviceId !== item.deviceId || !Array.isArray(material.studentIds)
      || !same([...material.studentIds].sort(), [...item.studentIds].sort()) || !same(material.source, item.source)
      || !Number.isSafeInteger(material.version) || material.version < 1 || typeof material.audioReady !== 'boolean'
      || requireAudio && !material.audioReady)
      throw failure('SHARED_RECEIPT_MISMATCH', '共享回执与本机原始材料不一致，已停止这条材料的补传。');
    if (material.firstTranscript && item.firstTranscript
      && (material.firstTranscript.text !== item.firstTranscript.text || material.firstTranscript.textSource !== item.firstTranscript.textSource))
      throw failure('SHARED_FIRST_TEXT_CONFLICT', '共享端的首次文字与本机不一致，原文已保留，请核对。');
    if (requireText && !material.firstTranscript)
      throw failure('SHARED_RECEIPT_MISMATCH', '共享文字尚未得到保存确认。');
    return material;
  }
  async function upload(item) {
    // Read-back is mandatory even if a matching remote receipt already exists.
    // Metadata alone must never claim that missing/corrupt local audio is safe.
    const saved = await runtime.data.readAttemptAudio(sessionId, item.source.draftId, item.source.attemptId); live();
    if (!(saved.bytes instanceof Uint8Array) || saved.bytes.byteLength !== item.source.audio.byteLength
      || (await digest(saved.bytes)).value !== item.source.audio.sha256)
      throw failure('SHARED_LOCAL_AUDIO_MISMATCH', '本机原音校验未通过，暂未共享这条材料。');
    const path = '/api/online/materials/' + encodeURIComponent(item.id);
    let material = await request(path);
    if (!material) material = await request(path + '/source', 'PUT', { classId, deviceId: item.deviceId, source: item.source });
    verify(material, item);
    if (!material.audioReady) material = verify(await request(path + '/audio', 'PUT', saved.bytes, item.source.audio.mimeType), item, { requireAudio: true });
    if (item.firstTranscript && !material.firstTranscript)
      material = verify(await request(path + '/transcript', 'PUT', item.firstTranscript), item, { requireAudio: true, requireText: true });
    verify(material, item, { requireAudio: true, requireText: Boolean(item.firstTranscript) });
  }
  async function scan() {
    live();
    let projected;
    try {
      const [{ snapshot: source, captures }, contexts] = await Promise.all([runtime.data.readCaptures(sessionId), readContexts()]); live();
      projected = projectOnlineMaterials({ sessionId, snapshot: source, captures, contexts });
    } catch (error) {
      if (!stopped) { state = { ...state, known: false, totalCount: null, pendingCount: null, waitingTranscriptCount: null,
        awaitingLocalCount: null, syncedCount: 0, error: error.message || '本机材料尚未核对完成。',
        issues: [{ id: sessionId, code: error.code || 'SHARED_SCAN_FAILED', message: error.message }] }; emit(); }
      return;
    }
    const { items, issues, awaitingLocalCount } = projected;
    state = { ...state, known: true, totalCount: items.length + issues.length, pendingCount: items.length + issues.length,
      syncedCount: 0, waitingTranscriptCount: items.filter(item => item.awaitingTranscript).length,
      awaitingLocalCount, error: issues[0]?.message || '', issues: [...issues] }; emit();
    for (const item of items) {
      if (stopped) break;
      try {
        const key = receiptKey(item);
        if (receipts.get(item.id) !== key) { await upload(item); live(); receipts.set(item.id, key); }
        state.syncedCount++; state.pendingCount--;
      }
      catch (error) {
        if (stopped) break;
        state.issues.push({ id: item.id, code: error.code || 'SHARED_UPLOAD_FAILED', message: error.message || '材料暂未完成补传。' });
        state.error ||= error.message || '材料暂未完成补传。';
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
      do { rerun = false; await scan(); } while (rerun && !stopped);
    })().finally(() => { running = null; state.busy = false; emit(); }).then(snapshot);
    emit(); return running;
  }
  emit();
  return { flush, snapshot, idle: () => running ?? Promise.resolve(snapshot()),
    stop() { stopped = true; rerun = false; state.stopped = true; receipts.clear(); for (const request of requests) request.abort(); emit(); } };
}
