import { identifier, requireState as need, same } from '../data/value.mjs';
import { sourceEventHistory, sourceEvents } from './source-event.mjs';

// The committed observation ledger is the durable outbox. A missing receipt
// causes the same event ID to be submitted again after reload or network loss;
// the server must enforce event-ID idempotency before this transport goes live.
export function createFusionSync({ observation, derived, transport, batchSize = 32 }) {
  need(observation?.read && derived?.readBinding && derived?.acknowledged && derived?.acknowledge
    && transport?.postRecordEvents, 'FUSION_DEPENDENCY_REQUIRED');
  need(Number.isInteger(batchSize) && batchSize >= 1 && batchSize <= 100, 'FUSION_BATCH_SIZE_INVALID');

  async function bindingFor(sessionId) {
    const binding = await derived.readBinding(identifier(sessionId));
    if (!binding?.enabled) return null;
    need(binding.dataClass === 'fictional', 'FUSION_REAL_DATA_NOT_AUTHORIZED');
    need(binding.localSessionId === sessionId, 'CLASS_BINDING_MISMATCH');
    return binding;
  }
  async function pendingFor(sessionId, { includePaused = false } = {}) {
    const binding = includePaused ? await derived.readBinding(identifier(sessionId)) : await bindingFor(sessionId);
    if (!binding) return { binding: null, pending: [], total: 0 };
    need(binding.dataClass === 'fictional', 'FUSION_REAL_DATA_NOT_AUTHORIZED');
    const snapshot = await observation.read(sessionId);
    const events = await sourceEventHistory(snapshot, { ...binding, enabled: true });
    const acknowledged = await derived.acknowledged(events.map(event => event.event_id));
    return { binding, pending: events.filter(event => !acknowledged.has(event.event_id)), total: events.length };
  }
  return {
    async enable(binding) {
      need(binding?.enabled === true && binding.dataClass === 'fictional', 'FUSION_REAL_DATA_NOT_AUTHORIZED');
      identifier(binding.localSessionId);
      const existing = await derived.readBinding(binding.localSessionId);
      if (existing) {
        need(same(existing, binding), 'FUSION_CLASS_ALREADY_BOUND');
        return false;
      }
      const snapshot = await observation.read(binding.localSessionId);
      need(snapshot.session.sessionStatus === 'observing' && snapshot.records.length === 0,
        'FUSION_ENABLE_REQUIRES_NEW_CLASS');
      return derived.putBinding(binding);
    },
    async setEnabled(sessionId, enabled) { return derived.setEnabled(identifier(sessionId), enabled); },
    async status(sessionId) {
      const { binding, pending, total } = await pendingFor(sessionId, { includePaused: true });
      return { enabled: Boolean(binding?.enabled), pending: pending.length, total };
    },
    async currentSource(sessionId) {
      const binding = await bindingFor(sessionId);
      if (!binding) return [];
      return sourceEvents(await observation.read(sessionId), binding);
    },
    async flush(sessionId) {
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
        const receipts = response?.receipts;
        need(Array.isArray(receipts) && receipts.length === batch.length
          && new Set(receipts.map(r => r?.event_id)).size === batch.length
          && receipts.every(r => r?.accepted === true && expected.has(r.event_id)), 'FUSION_RECEIPT_MISMATCH');
        await derived.acknowledge(sessionId, binding.classId, batch.map(event => event.event_id));
        delivered += batch.length;
      }
      return { enabled: true, delivered, pending: pending.length - delivered, total };
    },
  };
}
