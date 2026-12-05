import { syncObject, syncError, withSyncOwner } from './sync-types.ts';
import type { FusionSyncOptions, FusionBinding } from './sync-types.ts';
import { identifier, requireState as need, same } from '../../../data/value.mjs';
import { sourceEventHistory, sourceEvents } from '../../../fusion/source-event.mjs';

// The committed observation ledger is the durable outbox. A missing receipt
// causes the same event ID to be submitted again after reload or network loss;
// the server must enforce event-ID idempotency before this transport goes live.
export function createFusionSync({ observation, derived, transport, batchSize = 32, isCurrent = () => true, locks }: FusionSyncOptions) {
  need(typeof observation?.read === 'function' && typeof derived?.readBinding === 'function' && typeof derived?.acknowledged === 'function' && typeof derived?.acknowledge === 'function'
    && typeof transport?.postRecordEvents === 'function', 'FUSION_DEPENDENCY_REQUIRED');
  need(Number.isInteger(batchSize) && batchSize >= 1 && batchSize <= 100, 'FUSION_BATCH_SIZE_INVALID');

  const current = () => { if (!isCurrent()) throw syncError('FUSION_SCOPE_CHANGED', '当前账号或课堂已变化，同步已暂停，原文仍保存在本机。'); };
  const owned = <T>(id: string, action: () => Promise<T>) => withSyncOwner(JSON.stringify(['fusion',id]), { locks }, current, action);
  async function bindingFor(sessionId: string) {
    current(); const binding = await derived.readBinding(identifier(sessionId)); current();
    if (!binding?.enabled) return null;
    need(binding.dataClass === 'fictional', 'FUSION_REAL_DATA_NOT_AUTHORIZED');
    need(binding.localSessionId === sessionId, 'CLASS_BINDING_MISMATCH');
    return binding;
  }
  async function pendingFor(sessionId: string, { includePaused = false } = {}) {
    current();
    const binding = includePaused ? await derived.readBinding(identifier(sessionId)) : await bindingFor(sessionId);
    current();
    if (!binding) return { binding: null, pending: [], total: 0 };
    need(binding.dataClass === 'fictional', 'FUSION_REAL_DATA_NOT_AUTHORIZED');
    const snapshot = await observation.read(sessionId); current();
    const events = await sourceEventHistory(snapshot, { ...binding, enabled: true });
    const acknowledged = await derived.acknowledged(events.map(event => event.event_id)); current();
    return { binding, pending: events.filter(event => !acknowledged.has(event.event_id)), total: events.length };
  }
  return {
    async enable(binding: FusionBinding) {
      current();
      need(binding?.enabled === true && binding.dataClass === 'fictional', 'FUSION_REAL_DATA_NOT_AUTHORIZED');
      identifier(binding.localSessionId);
      const existing = await derived.readBinding(binding.localSessionId);
      current();
      if (existing) {
        need(same(existing, binding), 'FUSION_CLASS_ALREADY_BOUND');
        return false;
      }
      const snapshot = await observation.read(binding.localSessionId);
      current();
      need(snapshot.session.sessionStatus === 'observing' && snapshot.records.length === 0,
        'FUSION_ENABLE_REQUIRES_NEW_CLASS');
      return owned(binding.localSessionId, async () => { current(); return derived.putBinding(binding); });
    },
    async setEnabled(sessionId: string, enabled: boolean) { current(); return owned(sessionId, () => derived.setEnabled(identifier(sessionId), enabled)); },
    async status(sessionId: string) {
      const { binding, pending, total } = await pendingFor(sessionId, { includePaused: true });
      return { enabled: Boolean(binding?.enabled), pending: pending.length, total };
    },
    async currentSource(sessionId: string) {
      const binding = await bindingFor(sessionId);
      if (!binding) return [];
      const snapshot = await observation.read(sessionId); current();
      const events = await sourceEvents(snapshot, binding); current(); return events;
    },
    async flush(sessionId: string) { return owned(sessionId, async () => {
      const { binding, pending, total } = await pendingFor(sessionId);
      if (!binding) return { enabled: false, delivered: 0, pending: 0, total: 0 };
      let delivered = 0;
      for (let start = 0; start < pending.length; start += batchSize) {
        const batch = pending.slice(start, start + batchSize);
        // Disabling while a request is in flight cannot retract that request,
        // but it prevents later batches and local receipt writes.
        need((await bindingFor(sessionId))?.classId === binding.classId, 'FUSION_NOT_ENABLED');
        const response = await transport.postRecordEvents({ classId: binding.classId, events: batch });
        const expected = new Set(batch.map(event => event.event_id));
        current(); const receipts = syncObject(response) ? response.receipts : undefined;
        need(Array.isArray(receipts) && receipts.length === batch.length
          && new Set(receipts.map(r => syncObject(r) ? r.event_id : undefined)).size === batch.length
          && receipts.every(r => syncObject(r) && r.accepted === true && typeof r.event_id === 'string' && expected.has(r.event_id)), 'FUSION_RECEIPT_MISMATCH');
        current(); await derived.acknowledge(sessionId, binding.classId, batch.map(event => event.event_id)); current();
        delivered += batch.length;
      }
      return { enabled: true, delivered, pending: pending.length - delivered, total };
    }); },
  };
}
