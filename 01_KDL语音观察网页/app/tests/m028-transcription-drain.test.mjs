import test from 'node:test';
import assert from 'node:assert/strict';
import { memoryStore } from './helpers/m017-memory.mjs';
import { createObservationService } from '../data/observation-service.mjs';
import { createTranscriptionCoordinator } from '../transcription/coordinator.mjs';
import { createM021RealController } from '../frontend/m021-real-controller.js';

const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const nextTurn = () => new Promise(done => setTimeout(done, 0));
async function until(condition) {
  for (let i = 0; i < 500; i++) { if (await condition()) return; await new Promise(done => setTimeout(done, 2)); }
  throw Error('DRAIN_TEST_CONDITION_TIMEOUT');
}
const metadata = { durationMs: 1200, endReason: 'released', audioIntegrity: 'complete', mimeType: 'audio/webm', fileExtension: 'webm' };
function memoryTasks() {
  let row;
  return { read: async sessionId => structuredClone(row ?? { sessionId, revision: 0, tasks: [] }),
    async write(next, expected) { if ((row?.revision ?? 0) !== expected) return false; row = structuredClone(next); return true; } };
}
function slowClient({ firstFails = false } = {}) {
  const instanceId = crypto.randomUUID(), grantId = crypto.randomUUID(), jobs = new Map(), gates = [];
  let uploads = 0, queries = 0, cancels = 0, pass = false;
  return {
    get uploads() { return uploads; }, get queries() { return queries; }, get cancels() { return cancels; },
    release(index) { gates[index]?.resolve(); },
    releaseAll() { pass = true; for (const gate of gates) gate.resolve(); },
    connect: async sessionId => ({ ready: true, instanceId, grantId, sessionId }),
    async reserve(input) { const value = { ...input, ticket: crypto.randomUUID(), state: 'reserved', outcome: 'not_sent' }; jobs.set(value.ticket, value); return value; },
    async upload(ticket) { const job = jobs.get(ticket); job.ordinal = uploads++; gates[job.ordinal] = deferred(); return { ...job, state: 'processing' }; },
    async query(ticket) {
      queries++; const job = jobs.get(ticket);
      if (!pass) await gates[job.ordinal].promise;
      if (firstFails && job.ordinal === 0) return { ...job, state: 'failed', outcome: 'responded', error: { code: 'UPSTREAM_ERROR' } };
      return { ...job, state: 'succeeded', result: { text: `虚构原文${job.ordinal + 1}` } };
    },
    async cancel() { cancels++; },
  };
}
async function setup({ client = slowClient(), onChange = () => {}, beforeExecute = async () => {} } = {}) {
  const original = createObservationService(memoryStore(), { schemaVersion: '1.4' }), tasks = memoryTasks(), sessionId = crypto.randomUUID();
  const data = { ...original, async execute(session, command) { await beforeExecute(command); return original.execute(session, command); } };
  const run = (type, rest = {}) => data.execute(sessionId, { type, operationId: crypto.randomUUID(), ...rest });
  await data.create(sessionId, { observer: '虚构观察员', observationTarget: '虚构学生' }, crypto.randomUUID()); await run('start');
  const options = { data, tasks, client, sessionId, pollMs: 1, pollLimit: 4, onChange };
  const engine = createTranscriptionCoordinator(options); await engine.start();
  return { data, tasks, client, sessionId, run, options, engine };
}
async function capture(c) {
  const started = await c.run('beginCapture'); await c.engine.observe(started.snapshot);
  await c.run('stageCapturedAudio', { ...started.result, metadata, bytes: new Uint8Array([1, 2, 3, 4]) });
  await c.run('verifyAudio', started.result); await c.engine.observe(await c.data.read(c.sessionId));
  return started.result;
}

test('drain keeps four-record queue, persists both paid results, and resumes unsent tasks only in a new controller', async () => {
  const saving = deferred(); let savingEntered = false;
  const c = await setup({ beforeExecute: async command => {
    if (command.type === 'asrResult' && command.text === '虚构原文1') { savingEntered = true; await saving.promise; }
  } });
  let resumed;
  try {
    for (let i = 0; i < 4; i++) await capture(c);
    await until(() => c.client.queries === 2);
    let settled = false; const drain = c.engine.drain(); assert.equal(c.engine.drain(), drain);
    void drain.then(() => { settled = true; });
    c.client.release(0); c.client.release(1); await until(() => savingEntered); await nextTurn();
    assert.equal(settled, false, 'drain must wait for ledger persistence after ASR response');
    assert.equal(c.client.uploads, 2); assert.equal(c.client.cancels, 0);
    saving.resolve(); await drain;
    const snapshot = await c.data.read(c.sessionId);
    assert.deepEqual(snapshot.records.map(record => record.rawText), ['虚构原文1', '虚构原文2']);
    assert.equal(snapshot.session.pendingCaptures.length, 2);
    assert.equal((await c.tasks.read(c.sessionId)).tasks.filter(task => task.state === 'eligible').length, 2);
    await c.engine.observe(snapshot); await c.engine.start(); c.engine.reconnect(); await nextTurn();
    assert.equal(c.client.uploads, 2, 'drained instance cannot silently resume admission');
    c.engine.destroy(); c.client.releaseAll();
    resumed = createTranscriptionCoordinator(c.options); await resumed.start();
    await until(async () => (await c.data.read(c.sessionId)).records.length === 4);
    await resumed.drain(); assert.equal(c.client.uploads, 4);
    assert.equal(c.client.cancels, 0);
  } finally { saving.resolve(); c.client.releaseAll(); c.engine.destroy(); resumed?.destroy(); }
});

test('drain invoked during completion emission stops the finally pump before a third paid dispatch', async () => {
  let engine, drain;
  const c = await setup({ onChange() {
    if (engine && !drain && !engine.view.draining && engine.view.tasks.some(task => task.state === 'completed')) drain = engine.drain();
  } });
  engine = c.engine;
  try {
    for (let i = 0; i < 4; i++) await capture(c);
    await until(() => c.client.queries === 2);
    c.client.release(0); await until(() => Boolean(drain));
    c.client.release(1); await drain; await nextTurn();
    assert.equal(c.client.uploads, 2); assert.equal(c.engine.view.running, 0);
    assert.equal((await c.data.read(c.sessionId)).records.length, 2);
    assert.equal((await c.tasks.read(c.sessionId)).tasks.filter(task => task.state === 'eligible').length, 2);
  } finally { c.client.releaseAll(); c.engine.destroy(); }
});

test('draining saves explicit charged failure without retry or cancellation and leaves later queue untouched', async () => {
  const c = await setup({ client: slowClient({ firstFails: true }) });
  try {
    for (let i = 0; i < 3; i++) await capture(c);
    await until(() => c.client.queries === 2);
    const drain = c.engine.drain(); c.client.releaseAll(); await drain;
    assert.equal(c.client.uploads, 2); assert.equal(c.client.cancels, 0);
    const tasks = (await c.tasks.read(c.sessionId)).tasks;
    assert.deepEqual(tasks.map(task => task.state), ['failed', 'completed', 'eligible']);
    assert.ok((await c.data.read(c.sessionId)).session.pendingCaptures[0].errorHistory.some(error => error.code === 'ASR_REQUEST_FAILED'));
    await assert.rejects(c.engine.retry(tasks[0].draftId), { code: 'TRANSCRIPTION_UNAVAILABLE' });
    assert.equal(c.client.uploads, 2);
  } finally { c.client.releaseAll(); c.engine.destroy(); }
});

test('real-controller drain freezes ASR before waiting for final audio save, exposes same drain promise, and retains all originals', async () => {
  const original = Object.getOwnPropertyDescriptor(navigator, 'locks');
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: async (_name, _options, callback) => callback({}) } });
  const data = createObservationService(memoryStore(), { schemaVersion: '1.4' }), sessionId = crypto.randomUUID();
  await data.create(sessionId, { observer: '虚构观察员', observationTarget: '虚构学生' }, crypto.randomUUID());
  await data.execute(sessionId, { type: 'start', operationId: crypto.randomUUID() });
  const client = slowClient(), finalAudio = deferred(); let stopped = 0, fourthSaveEntered = false;
  const recorder = { prepare: async () => ({}), open: async () => ({}), closeStream() {}, cancelPreparation() {},
    start: () => ({ active: true, startedAt: Date.now(), monotonicStartedAt: 0, ready: Promise.resolve(), elapsed: () => 1200, duration: () => 1200,
      async stop() { stopped++; if (stopped === 4) { fourthSaveEntered = true; await finalAudio.promise; }
        return { metadata, bytes: new Uint8Array([1, 2, 3, 4]) }; } }) };
  const controller = createM021RealController({ data, tasks: memoryTasks(), sessionId, context: {}, exports: {}, recorder, client });
  try {
    await controller.recover(); await controller.capture.prepare();
    assert.equal(controller.snapshot().captureOwned, true);
    assert.equal(controller.snapshot().sourceRecoveryNeeded, false);
    for (let i = 0; i < 3; i++) { await controller.capture.begin(); await controller.capture.finish(null, 1200, 'normal'); }
    await until(() => client.queries === 2);
    await controller.capture.begin(); const saving = controller.capture.finish(null, 1200, 'normal'); await until(() => fourthSaveEntered);
    let settled = false; const drain = controller.drain(); assert.equal(controller.drain(), drain);
    void drain.then(() => { settled = true; }); client.releaseAll();
    await until(async () => (await data.read(sessionId)).records.length === 2);
    assert.equal(settled, false); assert.equal(client.uploads, 2, 'waiting on capture saving must not admit queued ASR');
    finalAudio.resolve(); await saving; await drain; await nextTurn();
    assert.equal(client.uploads, 2); assert.equal(client.cancels, 0);
    const captures = await data.readCaptures(sessionId);
    assert.equal(captures.captures.length, 4);
    for (const capture of captures.captures) {
      const attempt = capture.attempts[0];
      assert.deepEqual((await data.readAttemptAudio(sessionId, capture.draftId, attempt.attemptId)).bytes, new Uint8Array([1, 2, 3, 4]));
    }
  } finally {
    finalAudio.resolve(); client.releaseAll(); controller.destroy();
    if (original) Object.defineProperty(navigator, 'locks', original); else delete navigator.locks;
  }
});
