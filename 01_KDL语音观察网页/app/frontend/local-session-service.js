import { openObservationStore } from '../data/indexeddb-store.mjs';
import { createObservationService } from '../data/observation-service.mjs';
import { openSessionNavigation, checkNavigation } from '../data/session-navigation.mjs';
import { DataError, requireState as need } from '../data/value.mjs';

export function sessionSummary(snapshot) {
  const s = snapshot.session, drafts = [...s.pendingCaptures, ...(s.activeCapture ? [s.activeCapture] : [])];
  return {
    id: s.sessionId, status: s.sessionStatus,
    observer: snapshot.observationContext.observer, target: snapshot.observationContext.observationTarget,
    recordCount: snapshot.records.length, activeRecordCount: snapshot.records.filter(r => !r.revoked).length,
    pendingCount: drafts.length, issueCount: s.activeIssues.length + drafts.reduce((n, d) => n + d.activeIssues.length, 0),
    recorderReadinessStatus: s.recorderReadinessStatus, canEnd: s.endEligibility.canEnd,
    startedAt: s.startedAt, endedAt: s.endedAt,
  };
}

/** All classroom reads/commands use M010. locate never runs the capture-recovery command. */
export function createLocalSessionService({ data, navigation }) {
  let observedRevision = null;
  const sessionSnapshot = async id => {
    const metadata = typeof data.readMetadata === 'function' ? await data.readMetadata(id) : await data.read(id);
    // Active classrooms keep the accepted full byte-integrity recovery check.
    // An ended classroom summary does not need to read any original audio bytes.
    return metadata.session.sessionStatus === 'ended' ? metadata : data.read(id);
  };
  const read = async id => {
    try { return sessionSummary(await sessionSnapshot(id)); }
    catch (e) { if (e.code === 'SESSION_NOT_FOUND') return null; throw e; }
  };
  async function inspect() {
    for (let attempt = 0; attempt < 4; attempt++) {
      const nav = checkNavigation(await navigation.read());
      const sessions = await Promise.all((await data.listSessionIds()).map(async id => sessionSummary(await sessionSnapshot(id))));
      if ((await navigation.read()).revision !== nav.revision) continue;
      return { nav, sessions };
    }
    throw new DataError('LOCATION_CHANGED');
  }
  function select({ nav, sessions }) {
    const unfinished = sessions.filter(s => s.status !== 'ended');
    const pointed = sessions.find(s => s.id === nav.currentId);
    if (unfinished.length > 1 || (!pointed && nav.currentId && unfinished.some(s => s.id !== nav.currentId))) return { kind: 'ambiguous' };
    if (unfinished.length === 1) return { kind: 'session', session: unfinished[0] };
    if (nav.currentId && !pointed) {
      // Only an explicitly journaled create may legitimately precede the session row.
      need(!nav.intent.resumed && !nav.intent.created, 'LOCATION_SESSION_MISSING');
      return { kind: 'intent', intent: structuredClone(nav.intent) };
    }
    if (pointed) return { kind: 'session', session: pointed };
    if (sessions.length > 1) return { kind: 'ambiguous' };
    return sessions.length ? { kind: 'session', session: sessions[0] } : { kind: 'empty' };
  }
  return {
    durableIntent: true,
    async locate() {
      const inspection = await inspect(); observedRevision = inspection.nav.revision;
      const result = select(inspection);
      if (result.kind === 'session' && result.session.id === inspection.nav.intent?.id) {
        need(result.session.observer === inspection.nav.intent.fields.observer && result.session.target === inspection.nav.intent.fields.target, 'LOCATION_CONTEXT_MISMATCH');
      }
      return result;
    },
    async prepareStart(proposed) {
      const inspection = await inspect(), { nav } = inspection, found = select(inspection);
      need(observedRevision !== null && nav.revision === observedRevision, 'LOCATION_CHANGED');
      need(found.kind !== 'ambiguous', 'LOCATION_CHANGED');
      if (found.kind === 'intent' || (found.kind === 'session' && found.session.status !== 'ended')) {
        const id = found.intent?.id || found.session.id;
        need(id === proposed.id, 'LOCATION_CHANGED');
        const fields = found.intent?.fields || { observer: found.session.observer, target: found.session.target };
        need(fields.observer === proposed.fields.observer && fields.target === proposed.fields.target, 'LOCATION_CHANGED');
        if (nav.intent?.id === id) return structuredClone(nav.intent);
      }
      const intent = { id: proposed.id, fields: proposed.fields, createOperation: proposed.createOperation, startOperation: proposed.startOperation, resumed: proposed.resumed };
      const saved = await navigation.claim(nav.revision, intent);
      observedRevision = saved.revision;
      return structuredClone(saved.intent);
    },
    async create(id, fields, op) {
      const result = await data.create(id, { observer: fields.observer, observationTarget: fields.target }, op);
      observedRevision = (await navigation.markCreated(id)).revision;
      return result;
    },
    async start(id, op) {
      const current = await data.read(id);
      if (current.session.sessionStatus !== 'not_started') return;
      return data.execute(id, { type: 'start', operationId: op });
    },
    read,
    async end(id) { return data.execute(id, { type: 'endEmpty', operationId: `end-empty-${id}` }); },
  };
}

/** Lazy open makes a failed database open retryable without dropping the page inputs. */
export function openLocalSessionService() {
  let pending;
  const get = () => pending ||= (async () => {
    need(globalThis.crypto?.subtle, 'SECURE_CONTEXT_REQUIRED');
    const store = await openObservationStore();
    try { return createLocalSessionService({ data: createObservationService(store), navigation: await openSessionNavigation() }); }
    catch (e) { store.close(); throw e; }
  })().catch(e => { pending = null; throw e; });
  const wrapper = { durableIntent: true };
  for (const method of ['locate', 'prepareStart', 'create', 'start', 'read', 'end']) wrapper[method] = async (...args) => (await get())[method](...args);
  return wrapper;
}
