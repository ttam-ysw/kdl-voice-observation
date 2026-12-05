import type { OnlineRequestContext, OnlineStorePort } from '../types/collection-api.ts';
import type { SelectionChanges } from '../../contracts/selection-sync-contracts.ts';
import { selectionRoute } from './online-classroom-api.mjs';

export interface SelectionStreamPort {
  begin(): void;
  /** false means the bounded native socket buffer is full; reconnect from the applied cursor. */
  write(event: string, value: unknown, id?: string): boolean;
  end(): void;
  onClose(listener: () => void): () => void;
  assertAdmitted(): void;
}
export async function executeSelectionStream(store: OnlineStorePort, request: OnlineRequestContext, port: SelectionStreamPort): Promise<void> {
  const route = selectionRoute(request.target, request.method);
  if (!route || route.kind !== 'events' || !store.selectionChanges) throw Object.assign(Error('选卡实时同步尚未配置。'), { code: 'ONLINE_UNAVAILABLE', status: 503 });
  port.assertAdmitted();
  let cursor = route.after;
  // Validate permission and cursor before starting the streaming response.
  const first = store.selectionChanges(request.actor, route.classId, route.generation, cursor);
  await new Promise<void>(resolve => {
    let closed = false, scheduled = false, heartbeatAt = Date.now();
    let timer: ReturnType<typeof setInterval> | undefined, unsubscribe: (() => void) | undefined, offClose: (() => void) | undefined;
    function close() { if (closed) return; closed = true; if (timer) clearInterval(timer); unsubscribe?.(); offClose?.(); port.end(); resolve(); }
    function write(event: string, data: unknown, id?: string) { if (closed) return false; if (!port.write(event, data, id)) { close(); return false; } return true; }
    function deliver(value: SelectionChanges) {
      if (value.reset) { write('reset-required', { ...value, patches: undefined }); close(); return; }
      for (const patch of value.patches) { if (!write('selection.patch', patch, patch.streamGeneration + ':' + patch.cursor)) return; cursor = patch.cursor; }
      // Polling the durable journal catches cross-process commits and wakeups
      // lost between the catch-up read and registration of the local listener.
      if (value.more) wake();
      else if (Date.now() - heartbeatAt >= 5000) {
        heartbeatAt = Date.now();
        write('ready', { protocol: value.protocol, classId: value.classId, streamGeneration: value.streamGeneration,
          cursor, selectionRevision: value.selectionRevision, workspaceRevision: value.workspaceRevision });
      }
    }
    function pump() {
      scheduled = false; if (closed) return;
      try { port.assertAdmitted(); deliver(store.selectionChanges!(request.actor, route!.classId, route!.generation, cursor)); }
      catch (error) {
        const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
        if (['UNAUTHORIZED', 'ONLINE_FORBIDDEN', 'ONLINE_NOT_FOUND'].includes(code)) write('access-lost', { protocol: 'kdl.online.selection-sync.v1', classId: route!.classId, reason: 'access-lost' });
        else write('reset-required', { protocol: 'kdl.online.selection-sync.v1', classId: route!.classId, reason: code === 'COLLECTION_MAINTENANCE_BUSY' ? 'maintenance' : 'unavailable' });
        close();
      }
    }
    function wake() { if (!closed && !scheduled) { scheduled = true; queueMicrotask(pump); } }
    offClose = port.onClose(close);
    port.begin();
    if (!write('ready', { protocol: first.protocol, classId: first.classId, streamGeneration: first.streamGeneration,
      cursor, selectionRevision: first.selectionRevision, workspaceRevision: first.workspaceRevision })) return;
    deliver(first); if (closed) return;
    unsubscribe = store.subscribeSelection?.(wake);
    timer = setInterval(pump, 1000);
    wake();
  });
}
