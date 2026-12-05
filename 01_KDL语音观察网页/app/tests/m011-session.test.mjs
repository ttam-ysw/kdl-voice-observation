import test from 'node:test';
import assert from 'node:assert/strict';
import { createSessionController } from '../frontend/session-controller.js';
import { createMockSessionService, fixtureFields as fields } from '../frontend/mock-session-service.js';

async function setup(scenario = 'empty', decorate = value => value) {
  const store = createMockSessionService({ scenario, delay: 0 }), states = [];
  let sequence = 0;
  const controller = createSessionController({ service: decorate(store), makeId: () => `op-${++sequence}`, onChange: state => states.push(state) });
  await controller.recover();
  return { store, states, controller, state: controller.snapshot };
}
test('M011: blank inputs never create a classroom', async () => {
  const { controller, store, state } = await setup();
  await controller.start({ observer: ' ', target: 'x' });
  assert.equal(store.describe().sessions.length, 0); assert.equal(state().screen, 'home');
});
test('M011: repeated Go waits for readback and creates and starts once', async () => {
  const { controller, store, states, state } = await setup();
  await Promise.all([controller.start(fields), controller.start(fields), controller.start(fields)]);
  assert.equal(store.describe().sessions.length, 1); assert.equal(store.describe().receiptCount, 2);
  assert.equal(state().session.recorderReadinessStatus, 'not_checked');
  assert.deepEqual(state().fields, fields); assert.equal(state().session.status, 'observing');
  assert.equal(states.filter(value => value.screen === 'observation').length, 1);
  assert.ok(states.some(value => value.phase === 'saving' && value.locked && value.busy));
});
test('M011: a definite abort retains input and a same-operation retry succeeds', async () => {
  const { controller, store, state } = await setup('start-error');
  await controller.start(fields); assert.equal(state().phase, 'start-error');
  assert.deepEqual(state().fields, fields); assert.equal(store.describe().sessions.length, 0);
  await controller.retry(); assert.equal(state().session.status, 'observing');
  assert.equal(store.describe().sessions.length, 1);
});
test('M011: changed input after a confirmed absent write gets a fresh identity', async () => {
  const { controller, store } = await setup('start-error');
  await controller.start(fields); await controller.start({ ...fields, target: '虚构黄2' });
  assert.equal(store.describe().sessions.length, 1); assert.equal(store.describe().sessions[0].target, '虚构黄2');
});
test('M011: an uncertain committed start cannot show success or create a duplicate', async () => {
  const { controller, store, state } = await setup('unconfirmed');
  await controller.start(fields); assert.equal(state().phase, 'unconfirmed'); assert.equal(state().screen, 'home');
  const id = store.describe().sessions[0].id;
  await controller.start({ ...fields, target: 'changed' }); assert.equal(state().phase, 'unconfirmed');
  await controller.retry(); assert.equal(state().session.id, id); assert.equal(state().session.status, 'observing');
  assert.equal(store.describe().sessions.length, 1); assert.equal(store.describe().receiptCount, 2);
});
test('M011: a created but unstarted session is retained and started with the same identity', async () => {
  let fail = true;
  const { controller, store, state } = await setup('empty', service => ({ ...service, async start(...args) { if (fail) { fail = false; throw new Error('abort'); } return service.start(...args); } }));
  await controller.start(fields); assert.equal(state().session.status, 'not_started'); assert.equal(state().locked, true);
  const id = state().session.id; await controller.retry(); assert.equal(state().session.id, id);
  assert.equal(store.describe().sessions.length, 1);
});
test('M011: recovered unstarted context is locked and not recreated', async () => {
  const { controller, store, state } = await setup('resumed');
  const id = state().session.id;
  await controller.start({ ...fields, target: 'changed' }); assert.equal(state().phase, 'resumed');
  await controller.start(fields); assert.equal(state().session.id, id); assert.equal(store.describe().receiptCount, 1);
});
test('M011: recovery uses a stable page and end plus next class preserve independent sessions', async () => {
  const { controller, store, state } = await setup('observing');
  const original = state().session.id;
  assert.equal(state().transition, false); await controller.end(); assert.equal(state().session.status, 'ended');
  await controller.recover(); assert.equal(state().session.status, 'ended'); assert.equal(state().transition, false);
  controller.newClass(); await controller.start({ ...fields, target: '虚构红5' });
  assert.notEqual(state().session.id, original); await controller.recover(); assert.equal(state().session.target, '虚构红5');
  assert.equal(store.describe().sessions.find(value => value.id === original).status, 'ended');
});
test('M011: failed end remains active until retry commits and is read back', async () => {
  const { controller, state, states } = await setup('end-error');
  await controller.end(); assert.equal(state().phase, 'end-error'); assert.equal(state().session.status, 'observing');
  assert.ok(!states.some(value => value.session?.status === 'ended'));
  await controller.retry(); assert.equal(state().session.status, 'ended');
});
test('M011: unknown end result is checked before exposing the next class', async () => {
  const { controller, state, store } = await setup('end-unconfirmed');
  await controller.end(); assert.equal(state().phase, 'end-unconfirmed');
  controller.newClass(); assert.equal(state().screen, 'observation');
  await controller.retry(); assert.equal(state().session.status, 'ended'); assert.equal(store.describe().sessions.length, 1);
});
for (const scenario of ['records', 'pending', 'issues']) test(`M011: ${scenario} is preserved and cannot be ended by this page`, async () => {
  const { controller, store, state } = await setup(scenario), before = store.describe();
  await controller.end(); assert.deepEqual(store.describe(), before); assert.equal(state().session.status, 'observing');
});
for (const scenario of ['recovery-error', 'ambiguous']) test(`M011: ${scenario} blocks new class creation without changing stored sessions`, async () => {
  const { controller, store, state } = await setup(scenario), before = store.describe();
  await controller.start(fields); await controller.retry(); assert.equal(state().blocked, true); assert.deepEqual(store.describe(), before);
});
test('M011: inconsistent readback cannot become a successful session', async () => {
  const { controller, state } = await setup('empty', service => ({ ...service, async read(id) { return { ...(await service.read(id)), target: 'wrong classroom' }; } }));
  await controller.start(fields); assert.equal(state().screen, 'home'); assert.equal(state().phase, 'unconfirmed');
});
test('M011: newly discovered records during an end attempt update the blocking state', async () => {
  let changed = false;
  const { controller, state } = await setup('observing', service => ({ ...service, async end() { changed = true; throw new Error('new record'); }, async read(id) { return { ...(await service.read(id)), recordCount: changed ? 1 : 0 }; } }));
  await controller.end(); assert.equal(state().session.recordCount, 1); assert.equal(state().session.status, 'observing');
});
test('M011: replacing the page ignores late callbacks and does not proceed to start', async () => {
  const { controller, states, store } = await setup();
  const work = controller.start(fields), count = states.length; controller.destroy(); await work;
  assert.equal(states.length, count); assert.equal(store.describe().sessions[0].status, 'not_started');
});
