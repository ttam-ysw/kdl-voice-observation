import { createDurableFusionApi } from './fusion-commands.ts';
import type { CloseControllerClassOptions } from './controller-types.ts';
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
interface Source { recordId: string; eventId: string; sourceRevision: number; localSessionId: string; historyComplete: boolean }
function sources(value: unknown): Source[] {
  if (!Array.isArray(value)) throw Error('FUSION_RESPONSE_INVALID');
  return value.map(row => {
    if (!object(row) || typeof row.recordId !== 'string' || typeof row.eventId !== 'string' || typeof row.localSessionId !== 'string'
      || typeof row.sourceRevision !== 'number' || !Number.isSafeInteger(row.sourceRevision) || row.sourceRevision < 1 || typeof row.historyComplete !== 'boolean') throw Error('FUSION_RESPONSE_INVALID');
    return { recordId: row.recordId, eventId: row.eventId, sourceRevision: row.sourceRevision, localSessionId: row.localSessionId, historyComplete: row.historyComplete };
  });
}
/** Framework-free close settlement. Source synchronization retains its ledger
 * owner; closing uses the common command journal and never waits for a model. */
export async function closeCollectionClass({ data, sessionId, derived, createSync, isCurrent, memberId, memberRole }: CloseControllerClassOptions & { memberRole?: string }) {
  const current = () => { if (!isCurrent()) throw Error('FUSION_SCOPE_CHANGED'); };
  current(); const binding = await derived.readBinding(sessionId); current();
  if (!binding) return null; if (!binding.enabled) return { paused: true };
  if (!memberId) throw Error('FUSION_ACTOR_REQUIRED');
  let csrf = '';
  const api = createDurableFusionApi({ actorId: memberId, role: memberRole ?? 'member', csrfToken: () => csrf, isCurrent });
  const session = await api.session(); current(); if (session.memberId !== memberId) throw Error('FUSION_SCOPE_CHANGED'); csrf = session.csrfToken;
  const config = await api.config(); current(); if (config.ruleHash !== binding.ruleHash) throw Error('FUSION_RULE_CHANGED');
  const sync = createSync({ observation: data, derived, transport: api, isCurrent });
  await sync.flush(sessionId); current(); const latest = await sync.currentSource(sessionId); current();
  const details = await api.classDetails({ classId: binding.classId }); current();
  if (details.localSessionId !== sessionId) throw Error('FUSION_CLASS_BINDING_MISMATCH');
  if (details.role === 'observer') return { observerFinished: true, analysisPending: null };
  const remote = sources((await api.currentSources({ classId: binding.classId })).sources); current();
  const own = remote.filter(row => row.localSessionId === sessionId), expected = new Map(latest.map(event => [event.record_id, event.event_id + '|' + event.source_revision]));
  if (own.length !== expected.size || own.some(row => expected.get(row.recordId) !== row.eventId + '|' + row.sourceRevision) || remote.some(row => !row.historyComplete)) throw Error('FUSION_CLOSE_SOURCE_MISMATCH');
  current(); return api.close({ classId: binding.classId, expectedSources: remote.map(({ recordId, eventId, sourceRevision }) => ({ recordId, eventId, sourceRevision })) });
}
