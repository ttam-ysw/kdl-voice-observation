import test from 'node:test';
import assert from 'node:assert/strict';
import { createObservationService } from '../data/observation-service.mjs';
import { checkSnapshot } from '../data/contract.mjs';
import { createSessionController } from '../frontend/session-controller.js';
import { createLocalSessionService } from '../frontend/local-session-service.js';
import { DataError } from '../data/value.mjs';

const fields = { observer: '虚构观察员', target: '虚构蓝3' };
const clone = v => structuredClone(v);
function setup() {
  const rows = new Map(); let nav = { revision: 0, currentId: null, intent: null };
  const store = {
    async listSessionIds() { return [...rows.keys()]; },
    async read(id) { return { envelope: clone(rows.get(id) || null), blobs: new Map() }; },
    async commit(id, version, next) {
      const old = rows.get(id); if ((old?.version || 0) !== version) return false;
      checkSnapshot(next.snapshot, old?.snapshot); rows.set(id, clone(next)); return true;
    },
  };
  const navigation = {
    async read() { return clone(nav); },
    async claim(version, intent) {
      if (nav.revision !== version) throw new DataError('LOCATION_CHANGED');
      nav = { revision: version + 1, currentId: intent.id, intent: clone(intent) }; return clone(nav);
    },
    async markCreated(id) {
      if (nav.currentId !== id) throw new DataError('LOCATION_CHANGED');
      if (!nav.intent.created) nav = { ...nav, revision: nav.revision + 1, intent: { ...nav.intent, created: true } };
      return clone(nav);
    },
  };
  const data = createObservationService(store);
  const service = () => createLocalSessionService({ data, navigation });
  return { rows, data, store, navigation, service, setNav: v => { nav = v; } };
}
async function controllerFor(s, service = s.service()) {
  const controller = createSessionController({ service }); await controller.recover(); return controller;
}

test('durable intent survives controller replacement before any classroom commit', async () => {
  const s = setup(), firstService = s.service();
  const first = await controllerFor(s, { ...firstService, async create() { throw new Error('abort'); } });
  await first.start(fields); assert.equal(first.snapshot().locked, true); assert.equal(s.rows.size, 0);
  const id = (await s.navigation.read()).currentId;
  const second = await controllerFor(s); assert.deepEqual(second.snapshot().fields, fields);
  await second.retry(); assert.equal(second.snapshot().session.id, id); assert.equal(s.rows.size, 1);
  assert.equal([...s.rows.values()][0].receipts.length, 2);
});
test('committed but unstarted classroom survives controller replacement and reuses operation IDs', async () => {
  const s = setup(), adapter = s.service();
  const first = await controllerFor(s, { ...adapter, async start() { throw new Error('start abort'); } });
  await first.start(fields); assert.equal(first.snapshot().session.status, 'not_started');
  const second = await controllerFor(s), id = first.snapshot().session.id;
  await second.start(fields); assert.equal(second.snapshot().session.id, id); assert.equal(s.rows.size, 1);
  assert.equal((await s.data.read(id)).session.recorderReadinessStatus, 'not_checked');
});
test('two initially empty pages cannot create two classrooms', async () => {
  const s = setup(), a = await controllerFor(s), b = await controllerFor(s);
  await Promise.all([a.start(fields), b.start({ ...fields, target: '另一虚构对象' })]);
  assert.equal(s.rows.size, 1); assert.equal([...s.rows.values()][0].receipts.length, 2);
  await b.recover(); assert.equal(a.snapshot().session.id, b.snapshot().session.id);
});
test('ended class is sealed and new class gets its own journal and identity', async () => {
  const s = setup(), c = await controllerFor(s); await c.start(fields); const id = c.snapshot().session.id;
  await c.end(); const before = clone(s.rows.get(id));
  c.newClass(); await c.start({ ...fields, target: '虚构红5' });
  assert.notEqual(c.snapshot().session.id, id); assert.deepEqual(s.rows.get(id), before);
  assert.equal((await (await controllerFor(s)).snapshot()).session.id, c.snapshot().session.id);
});
test('active class takes priority over an old ended pointer; multiple candidates block', async () => {
  const s = setup(), c = await controllerFor(s); await c.start(fields); await c.end();
  await s.data.create('other', { observer: fields.observer, observationTarget: fields.target }, 'create-other');
  await s.data.execute('other', { type: 'start', operationId: 'start-other' });
  const other = await controllerFor(s); assert.equal(other.snapshot().session.id, 'other');
  await s.data.create('third', { observer: fields.observer, observationTarget: fields.target }, 'create-third');
  await other.recover(); assert.equal(other.snapshot().blocked, true);
  const before = clone([...s.rows]); await other.start(fields); assert.deepEqual([...s.rows], before);
});
test('missing acknowledged session and corrupt navigation do not become a new empty classroom', async () => {
  const s = setup(), c = await controllerFor(s); await c.start(fields); s.rows.clear();
  await c.recover(); assert.equal(c.snapshot().phase, 'recovery-error'); assert.equal(c.snapshot().blocked, true);
  s.setNav({ revision: 9, currentId: 'missing', intent: null });
  await c.recover(); assert.equal(c.snapshot().blocked, true);
});
test('read-only page recovery preserves pending capture and does not terminate another page task', async () => {
  const s = setup(), c = await controllerFor(s); await c.start(fields); const id = c.snapshot().session.id;
  await s.data.execute(id, { type: 'beginCapture', operationId: 'pending' }); const before = clone(s.rows.get(id));
  await c.recover(); assert.equal(c.snapshot().session.pendingCount, 1);
  await c.end(); assert.deepEqual(s.rows.get(id), before);
});
test('endEmpty rechecks emptiness after a concurrent committed record', async () => {
  const s = setup(), c = await controllerFor(s); await c.start(fields); const id = c.snapshot().session.id;
  const original = s.store.commit; let inject = true;
  s.store.commit = async (sid, version, next) => {
    if (inject && next.snapshot.session.sessionStatus === 'ended') {
      inject = false;
      const { result } = await s.data.execute(id, { type: 'beginCapture', operationId: 'draft-race' });
      await s.data.execute(id, { type: 'captureUnavailable', ...result, endReason: 'start_failed', operationId: 'unavailable-race' });
      await s.data.execute(id, { type: 'manualText', ...result, text: '虚构并发记录', confirmed: true, operationId: 'manual-race' });
    }
    return original(sid, version, next);
  };
  await c.end(); const snapshot = await s.data.read(id);
  assert.equal(snapshot.records.length, 1); assert.equal(snapshot.session.sessionStatus, 'observing');
  assert.equal(c.snapshot().session.recordCount, 1);
});
