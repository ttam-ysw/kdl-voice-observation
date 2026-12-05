import test from 'node:test';
import assert from 'node:assert/strict';
import { harness } from './m010/scenarios.mjs';
import { createFusionSync } from '../fusion/sync-coordinator.mjs';
import { createFusionApi } from '../fusion/api-client.mjs';
import { sourceEventHistory } from '../fusion/source-event.mjs';

function observationStore() {
  const envelopes = new Map(), bytes = new Map();
  return {
    async read(id) { return { envelope: structuredClone(envelopes.get(id) ?? null),
      blobs: new Map([...bytes].filter(([, row]) => row.sessionId === id).map(([key, row]) => [key, structuredClone(row)])) }; },
    async commit(id, version, next, additions = []) {
      if ((envelopes.get(id)?.version ?? 0) !== version) return false;
      envelopes.set(id, structuredClone(next));
      for (const row of additions) bytes.set(row.key, structuredClone(row));
      return true;
    },
  };
}
function derivedStore() {
  const bindings = new Map(), acknowledgments = new Set();
  return {
    async readBinding(id) { return structuredClone(bindings.get(id) ?? null); },
    async putBinding(binding) { if (bindings.has(binding.localSessionId)) throw Error('already bound'); bindings.set(binding.localSessionId, structuredClone(binding)); return true; },
    async setEnabled(id, enabled) { const row = bindings.get(id); row.enabled = enabled; return structuredClone(row); },
    async acknowledged(ids) { return new Set(ids.filter(id => acknowledgments.has(id))); },
    async acknowledge(id, classId, ids) {
      const binding = bindings.get(id); assert.equal(binding.enabled, true); assert.equal(binding.classId, classId);
      for (const eventId of ids) acknowledgments.add(eventId);
    },
  };
}
const binding = localSessionId => ({ enabled: true, classId: 'fictional-class', localSessionId,
  contextVersion: 'context-1', ruleHash: 'a'.repeat(64), dataClass: 'fictional' });
async function setup(name) {
  const h = harness(observationStore(), name); await h.start();
  const derived = derivedStore(), calls = [];
  const transport = { async postRecordEvents({ classId, events }) {
    calls.push({ classId, events: structuredClone(events) });
    return { receipts: events.map(event => ({ event_id: event.event_id, accepted: true })) };
  } };
  const sync = createFusionSync({ observation: h.service, derived, transport });
  return { h, derived, calls, transport, sync, binding: binding(h.sid) };
}
async function record(h, text = '虚构蓝07继续比赛') {
  const capture = await h.capture(); await h.command('asrResult', { ...capture, text });
  return (await h.service.read(h.sid)).records.at(-1).recordId;
}

test('fusion is opt-in before the first observation; old classes and real data are blocked', async () => {
  const x = await setup('m027-sync-optin');
  assert.deepEqual(await x.sync.flush(x.h.sid), { enabled: false, delivered: 0, pending: 0, total: 0 });
  assert.equal(x.calls.length, 0);
  await assert.rejects(x.sync.enable({ ...x.binding, dataClass: 'real' }), { code: 'FUSION_REAL_DATA_NOT_AUTHORIZED' });
  await record(x.h);
  await assert.rejects(x.sync.enable(x.binding), { code: 'FUSION_ENABLE_REQUIRES_NEW_CLASS' });
  assert.equal(x.calls.length, 0);
});

test('a committed record is delivered once; restarting reuses the durable receipt', async () => {
  const x = await setup('m027-sync-once');
  assert.equal(await x.sync.enable(x.binding), true);
  assert.equal(await x.sync.enable(x.binding), false);
  await record(x.h);
  assert.deepEqual(await x.sync.status(x.h.sid), { enabled: true, pending: 1, total: 1 });
  assert.equal((await x.sync.flush(x.h.sid)).delivered, 1);
  const restarted = createFusionSync({ observation: x.h.service, derived: x.derived, transport: x.transport });
  assert.deepEqual(await restarted.status(x.h.sid), { enabled: true, pending: 0, total: 1 });
  assert.equal((await restarted.flush(x.h.sid)).delivered, 0);
  assert.equal(x.calls.length, 1);
});

test('offline failure leaves the formal source intact and the same event pending after restart', async () => {
  const x = await setup('m027-sync-offline'); await x.sync.enable(x.binding); await record(x.h);
  const original = await x.h.service.read(x.h.sid);
  const expected = (await sourceEventHistory(original, x.binding))[0].event_id;
  const failing = createFusionSync({ observation: x.h.service, derived: x.derived,
    transport: { async postRecordEvents() { throw Error('offline'); } } });
  await assert.rejects(failing.flush(x.h.sid), /offline/);
  assert.equal((await x.sync.status(x.h.sid)).pending, 1);
  assert.deepEqual(await x.h.service.read(x.h.sid), original);
  await x.sync.flush(x.h.sid);
  assert.equal(x.calls[0].events[0].event_id, expected);
});

test('offline edit, revoke and restore replay every revision in order without losing the original', async () => {
  const x = await setup('m027-sync-history'); await x.sync.enable(x.binding);
  const recordId = await record(x.h, ' 虚构蓝07\n');
  await x.h.command('edit', { recordId, expectedRevisionCount: 0, text: '虚构蓝07修订😀' });
  await x.h.command('revoke', { recordId, expectedRevisionCount: 1 });
  await x.h.command('restore', { recordId, expectedRevisionCount: 2 });
  assert.equal((await x.sync.status(x.h.sid)).pending, 4);
  assert.equal((await x.sync.flush(x.h.sid)).delivered, 4);
  const events = x.calls.flatMap(call => call.events);
  assert.deepEqual(events.map(event => event.source_revision), [1, 2, 3, 4]);
  assert.deepEqual(events.map(event => event.revoked), [false, false, true, false]);
  assert.equal(events[0].effective_text, ' 虚构蓝07\n');
  assert.equal(events[3].effective_text, '虚构蓝07修订😀');
  assert.equal(new Set(events.map(event => event.original_text_sha256)).size, 1);
  assert.equal((await x.sync.currentSource(x.h.sid))[0].event_id, events[3].event_id);
});

test('partial or mismatched server receipts never mark a batch delivered', async () => {
  const x = await setup('m027-sync-bad-ack'); await x.sync.enable(x.binding); await record(x.h);
  const bad = createFusionSync({ observation: x.h.service, derived: x.derived,
    transport: { async postRecordEvents() { return { receipts: [{ event_id: 'fe-' + '0'.repeat(64), accepted: true }] }; } } });
  await assert.rejects(bad.flush(x.h.sid), { code: 'FUSION_RECEIPT_MISMATCH' });
  assert.equal((await x.sync.status(x.h.sid)).pending, 1);
});

test('a successful first batch survives a later network failure; paused classes send nothing', async () => {
  const x = await setup('m027-sync-batches'); await x.sync.enable(x.binding);
  await record(x.h); await record(x.h, '虚构第二条');
  let attempt = 0;
  const firstThenFail = createFusionSync({ observation: x.h.service, derived: x.derived, batchSize: 1,
    transport: { async postRecordEvents({ events }) {
      attempt++;
      if (attempt === 2) throw Error('offline');
      return { receipts: [{ event_id: events[0].event_id, accepted: true }] };
    } } });
  await assert.rejects(firstThenFail.flush(x.h.sid), /offline/);
  assert.equal((await x.sync.status(x.h.sid)).pending, 1);
  await x.sync.setEnabled(x.h.sid, false);
  assert.deepEqual(await x.sync.status(x.h.sid), { enabled: false, pending: 1, total: 2 });
  assert.equal((await x.sync.flush(x.h.sid)).delivered, 0);
  assert.equal(x.calls.length, 0);
  await x.sync.setEnabled(x.h.sid, true);
  assert.equal((await x.sync.flush(x.h.sid)).delivered, 1);
  assert.equal((await x.sync.status(x.h.sid)).pending, 0);
});

test('the optional API client uses only an authenticated relative route and fictional source text', async () => {
  const x = await setup('m027-sync-client'); await x.sync.enable(x.binding); await record(x.h);
  const events = await sourceEventHistory(await x.h.service.read(x.h.sid), x.binding);
  const requests = [];
  const api = createFusionApi({ csrfToken: () => 'fictional-csrf', fetcher: async (url, options) => {
    requests.push({ url, options });
    return { ok: true, json: async () => ({ receipts: events.map(event => ({ event_id: event.event_id, accepted: true })) }) };
  } });
  assert.equal(requests.length, 0);
  await api.postRecordEvents({ classId: x.binding.classId, events });
  assert.equal(requests[0].url, '/api/fusion/classes/fictional-class/record-events');
  assert.equal(requests[0].options.credentials, 'same-origin');
  assert.equal(requests[0].options.redirect, 'error');
  assert.equal(requests[0].options.headers['x-csrf-token'], 'fictional-csrf');
  const payload = JSON.parse(requests[0].options.body);
  assert.equal(payload.events[0].effective_text, '虚构蓝07继续比赛');
  assert.equal('audio' in payload.events[0], false);
  await assert.rejects(api.postRecordEvents({ classId: x.binding.classId,
    events: [{ ...events[0], data_class: 'real' }] }), { code: 'FUSION_EVENT_BATCH_INVALID' });
  await assert.rejects(api.postRecordEvents({ classId: x.binding.classId,
    events: [{ ...events[0], api_key: 'never-send' }] }), { code: 'FUSION_EVENT_BATCH_INVALID' });
  assert.equal(requests.length, 1);
});

test('the optional API client binds a fictional class and reads a guarded change cursor', async () => {
  const requests = [];
  const api = createFusionApi({ csrfToken: () => 'fictional-csrf', fetcher: async (url, options) => {
    requests.push({ url, options });
    const payload = url === '/api/fusion/session' ? { csrfToken: 'a'.repeat(64), memberId: 'member-test' }
      : url === '/api/fusion/classes' ? { enabled: true, classId: 'fc-fictional',
        localSessionId: 'local-fictional', contextVersion: 'cv-fictional',
        ruleHash: 'b'.repeat(64), dataClass: 'fictional' }
        : { protocol: 'kdl.fusion.v1', changes: [], next_cursor: 0, has_more: false };
    return { ok: true, json: async () => payload };
  } });
  assert.equal((await api.session()).csrfToken, 'a'.repeat(64));
  const binding = await api.createClass({ localSessionId: 'local-fictional',
    context: { subject_ids: ['blue-07'], boundary_status: 'clear' }, ruleHash: 'b'.repeat(64) });
  assert.equal(binding.classId, 'fc-fictional');
  assert.equal(requests[1].options.headers['x-csrf-token'], 'fictional-csrf');
  assert.equal((await api.changes({ classId: binding.classId })).next_cursor, 0);
  assert.equal(requests[2].url, '/api/fusion/classes/fc-fictional/changes?after=0&limit=100');
  await assert.rejects(api.createClass({ localSessionId: 'local-fictional',
    context: { subject_ids: ['blue-07'], boundary_status: 'clear' }, ruleHash: 'bad' }),
  { code: 'FUSION_RULE_HASH_INVALID' });
  await assert.rejects(api.changes({ classId: binding.classId, after: -1 }),
    { code: 'FUSION_CHANGE_CURSOR_INVALID' });
  assert.equal(requests.length, 3);
});
