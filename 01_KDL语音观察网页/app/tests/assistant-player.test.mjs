import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { assistantClips, createAssistantPlayer } from '../frontend-pilot/src/motion/assistant-player.ts';

function harness() {
  const pending = new Map(), emitted = [];
  let sequence = 0;
  const player = createAssistantPlayer(frame => emitted.push(frame), {
    schedule(callback, delay) { const id = ++sequence; pending.set(id, { callback, delay }); return id; },
    cancel(id) { pending.delete(id); },
  });
  return { player, pending, emitted,
    get frame() { return emitted.at(-1); },
    step() { const [id, timer] = [...pending][0] ?? []; assert.ok(timer, 'one scheduled frame'); pending.delete(id); timer.callback(); },
    environment(options = {}) { player.setEnvironment({ ready: true, hidden: false, reduced: false, ...options }); },
  };
}

test('confirmed phase selects its motion and settles without changing the phase', () => {
  for (const [action, motion] of Object.entries({ P1: 'warmup', P2: 'work', P3: 'jump', P4: 'wave', P6: 'review' })) {
    const h = harness(); h.player.setAction(action); h.environment();
    assert.equal(h.frame.motion, motion);
    for (let i = 0; i < assistantClips[motion].durations.length * 2; i++) h.step();
    assert.equal(h.frame.motion, 'idle'); assert.equal(h.frame.action, action);
    const count = h.emitted.length; h.player.setAction(action); assert.equal(h.emitted.length, count);
    assert.equal(h.pending.size, 1); h.player.dispose();
  }
});

test('a rapid new phase invalidates even an already queued old callback', () => {
  const h = harness(); h.environment(); h.player.setAction('P1');
  const stale = [...h.pending.values()][0].callback;
  h.player.setAction('listen'); const before = h.frame; stale();
  assert.equal(h.frame, before); assert.equal(h.pending.size, 1);
  h.step(); assert.equal(h.frame.motion, 'listen'); assert.equal(h.frame.index, 1);
});

test('hidden pages freeze rather than accumulating a catch-up sequence', () => {
  const h = harness(); h.environment(); h.player.setAction('listen'); h.step();
  h.environment({ hidden: true }); const still = h.frame;
  assert.equal(h.pending.size, 0); assert.equal(still.playing, false);
  h.environment(); assert.equal(h.frame.index, still.index); assert.equal(h.pending.size, 1);
  h.step(); assert.equal(h.frame.index, still.index + 1);
});

test('reduced motion uses a grounded jump pose and stays static across updates', () => {
  const h = harness(); h.environment({ reduced: true }); h.player.setAction('P3');
  assert.equal(h.frame.index, 4); assert.equal(h.frame.motion, 'jump'); assert.equal(h.pending.size, 0);
  h.player.setAction('listen'); assert.equal(h.frame.motion, 'listen'); assert.equal(h.frame.playing, false);
  h.environment(); assert.equal(h.pending.size, 1); h.step(); assert.equal(h.frame.index, 1);
});

test('loading cannot animate, and a completed load plays the latest action only', () => {
  const h = harness(); h.player.setAction('P1'); h.player.setAction('P4');
  assert.equal(h.pending.size, 0); assert.equal(h.frame.playing, false);
  h.environment(); assert.equal(h.frame.motion, 'wave'); assert.equal(h.pending.size, 1);
});

test('paused interview remains still; disposal prevents late updates and timers', () => {
  const h = harness(); h.environment(); h.player.setAction('listen');
  const stale = [...h.pending.values()][0].callback;
  h.player.setAction('paused'); assert.equal(h.pending.size, 0); assert.equal(h.frame.motion, 'idle');
  const count = h.emitted.length; h.player.dispose(); stale(); h.environment(); h.player.setAction('listen');
  assert.equal(h.emitted.length, count); assert.equal(h.pending.size, 0);
});

test('continuous listening keeps its identity while the end-of-class idle slows down', () => {
  const h = harness(); h.environment(); h.player.setAction('listen');
  for (let i = 0; i < 20; i++) h.step();
  assert.equal(h.frame.motion, 'listen'); h.player.setAction('P5');
  assert.equal([...h.pending.values()][0].delay, assistantClips.idle.durations[0] * 1.4);
});

test('every shipped frame is an approved transparent 192 by 208 asset with recorded provenance', async () => {
  const app = new URL('../', import.meta.url);
  const manifest = JSON.parse(await readFile(new URL('evidence/assistant-pet-20261018/robot-v3-left-kdl/qa/app-delivery/manifest.json', app), 'utf8'));
  assert.deepEqual(Object.keys(manifest.clips).sort(), Object.keys(assistantClips).sort());
  let count = 0;
  for (const [name, clip] of Object.entries(manifest.clips)) {
    assert.deepEqual(clip.durations, assistantClips[name].durations);
    for (const frame of clip.frames) {
      const bytes = await readFile(new URL(frame.output, app));
      assert.equal(createHash('sha256').update(bytes).digest('hex'), frame.sha256);
      assert.equal(bytes.readUInt32BE(16), 192); assert.equal(bytes.readUInt32BE(20), 208);
      assert.equal(bytes[25], 6, 'PNG has an alpha channel'); assert.equal(frame.despillPasses, 1); count++;
    }
  }
  assert.equal(count, 39); assert.ok(manifest.excluded['running-right']);
});
