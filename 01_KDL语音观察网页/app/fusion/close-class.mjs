import { createFusionApi } from './api-client.mjs';
import { createFusionSync } from './sync-coordinator.mjs';
import { openFusionStore } from './derived-store.mjs';

// Closing the source classroom never waits for model work. A failed delivery
// can be retried from the ended page because the original ledger is durable.
export async function closeFusionClass({ data, sessionId, derived: suppliedDerived, createSync = createFusionSync, isCurrent = () => true, memberId }) {
  const derived = suppliedDerived ?? await openFusionStore();
  try {
    const binding = await derived.readBinding(sessionId);
    if (!binding) return null;
    if (!binding.enabled) return { paused: true };
    let csrf = '';
    const api = createFusionApi({ csrfToken: () => csrf });
    const session = await api.session();
    if (!isCurrent() || memberId && session.memberId !== memberId) throw Error('FUSION_SCOPE_CHANGED');
    csrf = session.csrfToken;
    const config = await api.config();
    if (config.ruleHash !== binding.ruleHash) throw Error('FUSION_RULE_CHANGED');
    if (!isCurrent()) throw Error('FUSION_SCOPE_CHANGED');
    const sync = createSync({ observation: data, derived, transport: api, isCurrent });
    await sync.flush(sessionId);
    const latest = await sync.currentSource(sessionId);
    const details = await api.classDetails({ classId: binding.classId });
    if (details.localSessionId !== sessionId) throw Error('FUSION_CLASS_BINDING_MISMATCH');
    if (details.role === 'observer') return { observerFinished: true, analysisPending: null };
    const remote = await api.currentSources({ classId: binding.classId });
    const own = remote.sources.filter(item => item.localSessionId === sessionId);
    const expectedOwn = new Map(latest.map(event => [event.record_id,
      `${event.event_id}|${event.source_revision}`]));
    if (own.length !== expectedOwn.size || own.some(item =>
      expectedOwn.get(item.recordId) !== `${item.eventId}|${item.sourceRevision}`)
      || remote.sources.some(item => !item.historyComplete))
      throw Error('FUSION_CLOSE_SOURCE_MISMATCH');
    if (!isCurrent()) throw Error('FUSION_SCOPE_CHANGED');
    return api.close({ classId: binding.classId, expectedSources: remote.sources.map(item => ({
      recordId: item.recordId, eventId: item.eventId,
      sourceRevision: item.sourceRevision,
    })) });
  } finally { if (!suppliedDerived) derived.close(); }
}
