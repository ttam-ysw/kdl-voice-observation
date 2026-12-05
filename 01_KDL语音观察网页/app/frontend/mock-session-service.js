const clone = value => structuredClone(value);
export const fixtureFields = { observer: '虚构观察者', target: '虚构蓝3' };
const emptyView = (id, fields) => ({ id, ...fields, status: 'not_started', recordCount: 0, pendingCount: 0, issueCount: 0, recorderReadinessStatus: 'not_checked' });

/** Fictitious memory-only adapter for the M011 UI preview. */
export function createMockSessionService({ scenario = 'empty', delay = 180 } = {}) {
  const sessions = new Map(), receipts = new Map();
  let currentId = null, failCreate = scenario === 'start-error', failStart = scenario === 'unconfirmed', failRead = 0;
  let failEnd = scenario === 'end-error', failEndAfter = scenario === 'end-unconfirmed';
  const pause = () => new Promise(resolve => setTimeout(resolve, delay));
  const remembered = (id, operation, type, fields) => {
    const key = `${id}:${operation}`, content = JSON.stringify({ type, fields });
    if (receipts.has(key)) { if (receipts.get(key) !== content) throw new Error('OPERATION_INPUT_CHANGED'); return true; }
    return false;
  };
  const receipt = (id, operation, type, fields) => receipts.set(`${id}:${operation}`, JSON.stringify({ type, fields }));
  if (['resumed', 'observing', 'ended', 'records', 'pending', 'issues', 'end-error', 'end-unconfirmed', 'ambiguous'].includes(scenario)) {
    const session = emptyView('fictional-class-1', fixtureFields);
    session.status = scenario === 'resumed' ? 'not_started' : scenario === 'ended' ? 'ended' : 'observing';
    if (scenario === 'records') session.recordCount = 3;
    if (scenario === 'pending') session.pendingCount = 2;
    if (scenario === 'issues') session.issueCount = 1;
    sessions.set(session.id, session); currentId = session.id;
    if (scenario === 'ambiguous') sessions.set('fictional-class-2', { ...session, id: 'fictional-class-2', target: '虚构黄2' });
  }
  return {
    async locate() {
      await pause();
      if (scenario === 'recovery-error') throw new Error('FICTIONAL_READ_ERROR');
      const open = [...sessions.values()].filter(session => session.status !== 'ended');
      if (open.length > 1) return { kind: 'ambiguous', count: open.length };
      const selected = open[0] || sessions.get(currentId);
      return selected ? { kind: 'session', session: clone(selected) } : { kind: 'empty' };
    },
    async create(id, fields, operation) {
      await pause();
      if (remembered(id, operation, 'create', fields)) return;
      if (failCreate) { failCreate = false; throw new Error('FICTIONAL_SAVE_ABORT'); }
      if (sessions.has(id)) throw new Error('SESSION_EXISTS');
      if ([...sessions.values()].some(session => session.status !== 'ended')) throw new Error('OPEN_SESSION_EXISTS');
      sessions.set(id, emptyView(id, fields)); currentId = id;
      receipt(id, operation, 'create', fields);
    },
    async start(id, operation) {
      await pause();
      if (remembered(id, operation, 'start')) return;
      const session = sessions.get(id); if (!session || session.status === 'ended') throw new Error('START_BLOCKED');
      session.status = 'observing'; receipt(id, operation, 'start');
      if (failStart) { failStart = false; failRead = 1; throw new Error('FICTIONAL_RESULT_UNCONFIRMED'); }
    },
    async read(id) {
      await pause();
      if (failRead > 0) { failRead--; throw new Error('FICTIONAL_READ_ERROR'); }
      return clone(sessions.get(id) || null);
    },
    async end(id, operation) {
      await pause();
      if (remembered(id, operation, 'end')) return;
      const session = sessions.get(id);
      if (!session || session.status !== 'observing' || session.recordCount || session.pendingCount || session.issueCount) throw new Error('END_BLOCKED');
      if (failEnd) { failEnd = false; throw new Error('FICTIONAL_END_ABORT'); }
      session.status = 'ended'; receipt(id, operation, 'end');
      if (failEndAfter) { failEndAfter = false; failRead = 1; throw new Error('FICTIONAL_RESULT_UNCONFIRMED'); }
    },
    describe() { return { sessions: clone([...sessions.values()]), receiptCount: receipts.size }; },
  };
}
