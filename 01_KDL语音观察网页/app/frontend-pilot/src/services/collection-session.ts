import { DataError, requireState as need } from '../../../data/value.mjs';
import { object } from '../contracts.ts';
import { checkNavigation } from './navigation-contract.ts';
import type { ObservationService, ObservationSnapshot } from './observation-types.ts';
import type { NavigationIntent, NavigationRepository, NavigationValue } from './storage-repository-types.ts';

export interface SessionSummary {
  id: string; status: string; observer: string; target: string;
  recordCount: number; activeRecordCount: number; pendingCount: number; issueCount: number;
  recorderReadinessStatus: string; canEnd: boolean; startedAt: string | null; endedAt: string | null;
}
export type SessionLocation = { kind: 'ambiguous' | 'empty' } | { kind: 'session'; session: SessionSummary } | { kind: 'intent'; intent: NavigationIntent };
export function sessionSummary(snapshot: ObservationSnapshot): SessionSummary {
  const s = snapshot.session, context = snapshot.observationContext, end = s.endEligibility;
  need(object(context) && typeof context.observer === 'string' && typeof context.observationTarget === 'string'
    && Array.isArray(s.activeIssues) && object(end) && typeof end.canEnd === 'boolean'
    && typeof s.recorderReadinessStatus === 'string' && (s.endedAt === null || typeof s.endedAt === 'string'), 'LOCATION_SESSION_INVALID');
  const drafts = [...s.pendingCaptures, ...(s.activeCapture ? [s.activeCapture] : [])];
  let issueCount = s.activeIssues.length;
  for (const draft of drafts) { need(Array.isArray(draft.activeIssues), 'LOCATION_SESSION_INVALID'); issueCount += draft.activeIssues.length; }
  return { id: s.sessionId, status: s.sessionStatus, observer: context.observer, target: context.observationTarget,
    recordCount: snapshot.records.length, activeRecordCount: snapshot.records.filter(r => !r.revoked).length,
    pendingCount: drafts.length, issueCount, recorderReadinessStatus: s.recorderReadinessStatus, canEnd: end.canEnd,
    startedAt: s.startedAt, endedAt: s.endedAt };
}
const code = (value: unknown) => object(value) && typeof value.code === 'string' ? value.code : '';

/** Navigation has its original four-read CAS inspection and operation identities.
 * Merely locating a classroom never recovers capture or submits a task. */
export function createCollectionSessions({ data, navigation }: { data: ObservationService; navigation: NavigationRepository }) {
  let observedRevision: number | null = null;
  async function sessionSnapshot(id: string) {
    const metadata = await data.readMetadata(id);
    return metadata.session.sessionStatus === 'ended' ? metadata : data.read(id);
  }
  async function inspect() {
    for (let attempt = 0; attempt < 4; attempt++) {
      const nav = checkNavigation(await navigation.read());
      const sessions = await Promise.all((await data.listSessionIds()).map(async id => sessionSummary(await sessionSnapshot(id))));
      if ((await navigation.read()).revision === nav.revision) return { nav, sessions };
    }
    throw new DataError('LOCATION_CHANGED');
  }
  function select({ nav, sessions }: { nav: NavigationValue; sessions: SessionSummary[] }): SessionLocation {
    const unfinished = sessions.filter(s => s.status !== 'ended'), pointed = sessions.find(s => s.id === nav.currentId);
    if (unfinished.length > 1 || (!pointed && nav.currentId && unfinished.some(s => s.id !== nav.currentId))) return { kind: 'ambiguous' };
    if (unfinished.length === 1) return { kind: 'session', session: unfinished[0]! };
    if (nav.currentId && !pointed) {
      need(nav.intent && !nav.intent.resumed && !nav.intent.created, 'LOCATION_SESSION_MISSING');
      return { kind: 'intent', intent: structuredClone(nav.intent) };
    }
    if (pointed) return { kind: 'session', session: pointed };
    return sessions.length > 1 ? { kind: 'ambiguous' } : sessions.length ? { kind: 'session', session: sessions[0]! } : { kind: 'empty' };
  }
  return {
    durableIntent: true as const,
    async locate() {
      const inspection = await inspect(); observedRevision = inspection.nav.revision;
      const result = select(inspection), intent = inspection.nav.intent;
      if (result.kind === 'session' && result.session.id === intent?.id)
        need(result.session.observer === intent.fields.observer && result.session.target === intent.fields.target, 'LOCATION_CONTEXT_MISMATCH');
      return result;
    },
    async prepareStart(proposed: NavigationIntent): Promise<NavigationIntent> {
      const inspection = await inspect(), { nav } = inspection, found = select(inspection);
      need(observedRevision !== null && nav.revision === observedRevision && found.kind !== 'ambiguous', 'LOCATION_CHANGED');
      if (found.kind === 'intent' || found.kind === 'session' && found.session.status !== 'ended') {
        const id = found.kind === 'intent' ? found.intent.id : found.session.id;
        const fields = found.kind === 'intent' ? found.intent.fields : { observer: found.session.observer, target: found.session.target };
        need(id === proposed.id && fields.observer === proposed.fields.observer && fields.target === proposed.fields.target, 'LOCATION_CHANGED');
        if (nav.intent?.id === id) return structuredClone(nav.intent);
      }
      const intent = { id: proposed.id, fields: proposed.fields, createOperation: proposed.createOperation, startOperation: proposed.startOperation, resumed: proposed.resumed };
      const saved = await navigation.claim(nav.revision, intent); observedRevision = saved.revision;
      need(saved.intent, 'LOCATION_INVALID'); return structuredClone(saved.intent);
    },
    async create(id: string, fields: NavigationIntent['fields'], operationId: string) {
      const result = await data.create(id, { observer: fields.observer, observationTarget: fields.target }, operationId);
      observedRevision = (await navigation.markCreated(id)).revision; return result;
    },
    async start(id: string, operationId: string) {
      if ((await data.read(id)).session.sessionStatus !== 'not_started') return;
      return data.execute(id, { type: 'start', operationId });
    },
    async read(id: string) { try { return sessionSummary(await sessionSnapshot(id)); } catch (error) { if (code(error) === 'SESSION_NOT_FOUND') return null; throw error; } },
    async end(id: string) { return data.execute(id, { type: 'endEmpty', operationId: `end-empty-${id}` }); },
  };
}
export type CollectionSessions = ReturnType<typeof createCollectionSessions>;
