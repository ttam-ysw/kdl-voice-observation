import { watch } from 'vue';
import { ApiError, object } from '../contracts.ts';
import { selectionClock } from './selection-state.ts';
import type { SelectionSnapshot, SelectionSyncStatus } from '../../../contracts/selection-sync-contracts.ts';

interface Scope { epoch: number; actorId: string; role: string; classId: string }
export interface SelectionSyncStore {
  selectionScope(): Scope;
  selectionSnapshots: Record<string, SelectionSnapshot>;
  readSelectionSnapshot(id: string, signal?: AbortSignal): Promise<unknown>;
  fetchSelectionStream(path: string, signal: AbortSignal): Promise<Response>;
  applySelectionSnapshot(value: unknown, id: string): SelectionSnapshot;
  applySelectionPatch(value: unknown, id: string): SelectionSnapshot;
  setSelectionStatus(id: string, status: SelectionSyncStatus, notice: string): void;
  getClass(id: string): Promise<unknown>;
  invalidateClass(id: string): void;
}
const scopeKey = (scope: Scope) => JSON.stringify(scope);
const protocol = 'kdl.online.selection-sync.v1';
const maxEvent = 2 * 1024 * 1024;

/** A bounded incremental SSE decoder. IDs are acknowledged only after the
 * corresponding payload has validated and been applied by the store. */
export async function consumeSelectionEvents(response: Response, signal: AbortSignal,
  receive: (event: string, value: unknown, id: string) => void): Promise<void> {
  if (!response.body || !/^text\/event-stream(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')) throw new ApiError('实时更新响应格式无效。', 0, 'SELECTION_STREAM_INVALID');
  const reader = response.body.getReader(), decoder = new TextDecoder('utf-8', { fatal: true });
  let buffer = '';
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    while (!signal.aborted) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      if (buffer.length > maxEvent * 2) throw Error('SELECTION_STREAM_BUFFER_LIMIT');
      let match: RegExpExecArray | null;
      while ((match = /\r?\n\r?\n/.exec(buffer))) {
        const frame = buffer.slice(0, match.index); buffer = buffer.slice(match.index + match[0].length);
        if (frame.length > maxEvent) throw Error('SELECTION_STREAM_EVENT_LIMIT');
        let event = 'message', id = ''; const data: string[] = [];
        for (const line of frame.split(/\r?\n/)) {
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('id:')) id = line.slice(3).trim();
          else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
        }
        if (data.length) receive(event, JSON.parse(data.join('\n')) as unknown, id);
        if (signal.aborted) return;
      }
    }
  } finally { signal.removeEventListener('abort', cancel); await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

/** Install once at the workspace owner, never once per assignment dialog. */
export function createSelectionSync(store: SelectionSyncStore) {
  let disposed = false, ticket = 0, controller: AbortController | null = null;
  let waiting: (() => void) | null = null;
  const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;
  async function wait(ms: number) { await new Promise<void>(resolve => { const timer = setTimeout(done, ms); function done() { clearTimeout(timer); if (waiting === done) waiting = null; resolve(); } waiting = done; }); }
  async function run(scope: Scope, own: number) {
    const current = () => !disposed && own === ticket && scopeKey(store.selectionScope()) === scopeKey(scope);
    let retries = 0, legacy = false, needsSnapshot = true;
    while (current()) {
      controller = new AbortController(); const request = controller; let readConfirmed = false;
      try {
        if (isOffline()) throw new ApiError('离线，分工待核对。', 0, 'NETWORK_UNCERTAIN');
        if (needsSnapshot || legacy || !store.selectionSnapshots[scope.classId]) {
          store.setSelectionStatus(scope.classId, 'checking', retries ? '正在重新核对学生分工' : '正在核对学生分工');
          if (legacy) await store.getClass(scope.classId);
          else {
            try { const value = await store.readSelectionSnapshot(scope.classId, request.signal); if (!current()) return; store.applySelectionSnapshot(value, scope.classId); }
            catch (error) {
              // Only a recognized missing route can select legacy mode; an
              // authorization failure or arbitrary invalid JSON never can.
              if (!(error instanceof ApiError) || error.status !== 404 || error.code !== 'NOT_FOUND') throw error;
              await store.getClass(scope.classId); if (!current()) return; legacy = true;
            }
          }
          if (!current()) return; needsSnapshot = false; readConfirmed = true;
        }
        else readConfirmed = true;
        if (legacy) { store.setSelectionStatus(scope.classId, 'polling', '当前服务使用定时核对，选择会保留'); await wait(5000); continue; }
        if (retries) store.setSelectionStatus(scope.classId, 'polling', '实时更新暂不可用，正在定时核对');
        const snapshot = store.selectionSnapshots[scope.classId]!;
        const path = `/api/online/classes/${scope.classId}/selection-sync/events?generation=${snapshot.streamGeneration}&after=${snapshot.cursor}`;
        const connectTimeout = setTimeout(() => request.abort(), 10000);
        let response: Response;
        try { response = await store.fetchSelectionStream(path, request.signal); } finally { clearTimeout(connectTimeout); }
        if (!current()) { await response.body?.cancel(); return; }
        if (!response.ok) {
          let code = ''; try { const value: unknown = await response.json(); if (object(value) && object(value.error) && typeof value.error.code === 'string') code = value.error.code; } catch {}
          throw new ApiError('实时更新暂不可用。', response.status, code || 'SELECTION_STREAM_UNAVAILABLE');
        }
        retries = 0;
        let announcedRevision = snapshot.selectionRevision;
        const publishStatus = () => {
          const caughtUp = store.selectionSnapshots[scope.classId]!.selectionRevision >= announcedRevision;
          store.setSelectionStatus(scope.classId, caughtUp ? 'live' : 'checking', caughtUp ? '学生分工已同步' : '正在补齐学生分工变化');
        };
        // Calibrate periodically, and whenever returning to the foreground.
        // This also detects a legal older writer that bypasses the journal.
        const calibration = setTimeout(() => { needsSnapshot = true; request.abort(); }, 30000);
        try {
          await consumeSelectionEvents(response, request.signal, (event, value, id) => {
            if (!current()) { request.abort(); return; }
            if (!object(value) || value.protocol !== protocol || value.classId !== scope.classId) throw Error('SELECTION_STREAM_SOURCE_MISMATCH');
            if (event === 'selection.patch') {
              const clock = selectionClock(value, scope.classId);
              if (id !== clock.streamGeneration + ':' + clock.cursor) throw Error('SELECTION_STREAM_ID_MISMATCH');
              store.applySelectionPatch(value, scope.classId);
              publishStatus();
            } else if (event === 'ready') {
              const clock = selectionClock(value, scope.classId), applied = store.selectionSnapshots[scope.classId]!;
              if (clock.streamGeneration !== applied.streamGeneration) { needsSnapshot = true; request.abort(); return; }
              announcedRevision = Math.max(announcedRevision, clock.selectionRevision);
              publishStatus();
            } else if (event === 'reset-required') { needsSnapshot = true; request.abort(); }
            else if (event === 'access-lost') throw new ApiError('本课访问权限已变化。', 403, 'ONLINE_FORBIDDEN');
            else throw Error('SELECTION_STREAM_EVENT_UNKNOWN');
          });
        } finally { clearTimeout(calibration); }
        if (!current()) return;
        if (needsSnapshot) continue;
        throw new ApiError('实时连接已中断，正在核对分工。', 0, 'NETWORK_UNCERTAIN');
      } catch (error) {
        if (!current()) return;
        if (error instanceof ApiError && [401,403].includes(error.status) || error instanceof ApiError && error.status === 404 && error.code !== 'NOT_FOUND') {
          store.invalidateClass(scope.classId); store.setSelectionStatus(scope.classId, 'denied', '本课访问权限已变化，请返回课堂列表核对。'); return;
        }
        needsSnapshot = true; retries++;
        store.setSelectionStatus(scope.classId, isOffline() ? 'offline' : readConfirmed ? 'polling' : 'error', isOffline() ? '离线，分工待核对；当前选择已保留' : readConfirmed ? '实时更新暂不可用，正在定时核对' : '最新学生分工尚未核对，当前选择已保留');
        await wait(Math.min(15000, 1000 * 2 ** Math.min(4, retries - 1)));
      } finally { if (controller === request) controller = null; request.abort(); }
    }
  }
  function refresh() {
    if (disposed) return; const scope = store.selectionScope(), own = ++ticket; controller?.abort(); waiting?.();
    if (!scope.actorId || !scope.classId) return;
    void run(scope, own);
  }
  const stop = watch(() => scopeKey(store.selectionScope()), refresh, { immediate: true });
  const visible = () => { if (typeof document === 'undefined' || !document.hidden) refresh(); };
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', visible);
  if (typeof window !== 'undefined') { window.addEventListener('online', refresh); window.addEventListener('offline', refresh); }
  return { refresh, destroy() { if (disposed) return; disposed = true; ticket++; stop(); controller?.abort(); waiting?.();
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', visible);
    if (typeof window !== 'undefined') { window.removeEventListener('online', refresh); window.removeEventListener('offline', refresh); } } };
}
