import test from 'node:test';
import assert from 'node:assert/strict';
import { createCaptureController } from '../frontend/capture-controller.js';
import { createMockCaptureAdapter } from '../frontend/mock-capture-adapter.js';
const wait = () => new Promise(done => setTimeout(done, 20));
function setup(scenario = 'prepare') { let time = 1000; const setup = createMockCaptureAdapter({ scenario, delay: 1 }); const controller = createCaptureController({ ...setup, now: () => time }); return { controller, ...setup, advance: n => { time += n; } }; }
test('permission completion never begins a released interaction; cancelled preparation stays unready', async () => {
  const { controller: c } = setup();
  try { assert.equal(c.begin(), false); await c.prepare(); assert.equal(c.snapshot().captures.length, 0); assert.equal(c.snapshot().readiness, 'ready');
    c.interrupt(); await c.recover(); const pending = c.prepare(); c.interrupt(); await pending; assert.equal(c.snapshot().readiness, 'not_checked'); assert.equal(c.snapshot().captures.length, 0);
  } finally { c.destroy(); }
});
test('release and duplicate stops save once, keep pending metadata, and permit the next capture', async () => {
  const { controller: c, adapter, advance } = setup(); let saves = 0; const original = adapter.save; adapter.save = (...args) => { saves++; return original(...args); };
  try { await c.prepare(); assert(c.begin()); assert(!c.begin()); advance(1200); assert(c.stop()); assert(!c.stop()); assert(!c.canBegin()); await wait();
    const first = c.snapshot().captures[0]; assert.equal(saves, 1); assert.equal(first.attempts[0].status, 'pending'); assert.equal(first.attempts[0].durationMs, 1200); assert(c.canBegin()); assert(c.endReason().includes('待转写'));
    c.begin(); advance(1300); c.stop(); await wait(); assert.deepEqual(c.snapshot().captures.map(x => x.captureOrder), [1, 2]); assert.equal(c.snapshot().captures[0].capturedAt, first.capturedAt);
  } finally { c.destroy(); }
});
test('short, interrupted and maximum captures require a choice; rerecord appends without replacing evidence', async () => {
  for (const [duration, reason, status] of [[200, 'release', 'short'], [1400, 'interrupted', 'interrupted'], [25018, 'max-duration', 'max-duration']]) {
    const { controller: c, advance } = setup(); try { await c.prepare(); c.begin(); advance(duration); c.stop(reason); await wait(); const first = c.snapshot().captures[0]; assert.equal(first.attempts[0].status, status); assert(!c.canBegin());
      assert(c.selectRerecord(first.id)); assert(c.begin()); advance(1000); c.stop(); await wait(); const next = c.snapshot().captures[0]; assert.equal(next.attempts.length, 2); assert.deepEqual(next.attempts[0], first.attempts[0]); assert.equal(next.captureOrder, first.captureOrder); assert.equal(next.capturedAt, first.capturedAt);
    } finally { c.destroy(); }
  }
});
test('unknown save result is verified before any repeat write, with stable attempt identity', async () => {
  const { controller: c, adapter, advance } = setup(); let writes = 0, checks = 0; const save = adapter.save, verify = adapter.verify;
  adapter.save = a => { writes++; return save(a); }; adapter.verify = a => { checks++; if (checks === 1) throw Object.assign(new Error('unknown'), { code: 'unconfirmed' }); return verify(a); };
  try { await c.prepare(); c.begin(); advance(1000); c.stop(); await wait(); const first = c.snapshot().captures[0]; assert.equal(first.attempts[0].status, 'unconfirmed'); await c.retry(first.id); assert.equal(writes, 1); assert.equal(c.snapshot().captures[0].attempts[0].id, first.attempts[0].id); assert.equal(c.snapshot().captures[0].attempts[0].status, 'pending'); } finally { c.destroy(); }
});
test('occupied and corrupt scenarios cannot capture, recover over another page, play, or end', async () => {
  for (const scenario of ['other-page', 'unknown-owner', 'storage-fault']) { const { controller: c } = setup(scenario); try { await c.prepare(); assert.notEqual(c.snapshot().readiness, 'ready'); assert(!c.begin()); assert(c.endReason()); const before = c.snapshot().captures; await c.recover(); if (scenario !== 'storage-fault') assert.deepEqual(c.snapshot().captures, before); } finally { c.destroy(); } }
});
test('the 25 second controller timer stops an un-released hold and retains actual elapsed time', async () => {
  const { controller: c, advance } = setup(); try { await c.prepare(); c.begin(); advance(25034);
    for (let n = 0; n < 50 && c.snapshot().captures[0].attempts[0].status !== 'max-duration'; n++) await new Promise(done => setTimeout(done, 20));
    const a = c.snapshot().captures[0].attempts[0]; assert.equal(a.status, 'max-duration'); assert.equal(a.durationMs, 25034); assert(!c.stop()); assert.equal(c.snapshot().captures.length, 1);
  } finally { c.destroy(); }
});
test('simulated reopen keeps confirmed attempts and resets preparation; unsaved evidence is not invented', async () => {
  const { controller: c, advance } = setup(); try { await c.prepare(); c.begin(); advance(1000); c.stop(); await wait(); const before = c.snapshot().captures; await c.recover(); assert.deepEqual(c.snapshot().captures, before); assert.equal(c.snapshot().readiness, 'not_checked'); } finally { c.destroy(); }
  const bad = setup('save-error'); try { await bad.controller.recover(); const a = bad.controller.snapshot().captures[0].attempts[0]; assert.equal(a.status, 'unavailable'); assert.equal(a.hasAudio, false); } finally { bad.controller.destroy(); }
});
