import test from 'node:test';
import assert from 'node:assert/strict';
import { acquireMediaOwnership, createMediaOwner, bindMediaPlayback, runOwnedMediaCheck } from '../frontend-pilot/src/services/media-ownership.ts';
import { createPreparedMicrophone } from '../frontend-pilot/src/services/recording/prepared-microphone.ts';
import { MEDIA_OWNER_LOCK } from '../recording/media-owner-protocol.mjs';
import { createMicrophoneCheck } from '../diagnostics/microphone-check.js';
import { createDiagnosticPlayback } from '../diagnostics/diagnostic-playback.js';

const next = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve; const promise = new Promise(yes => { resolve = yes; }); return { promise, resolve }; };
function lockDomain() {
  const held = new Set(), requests = [];
  const realm = () => ({ async request(name, options, callback) {
    requests.push({ name, options });
    if (held.has(name)) return callback(null);
    held.add(name);
    try { return await callback({ name, mode: 'exclusive' }); } finally { held.delete(name); }
  } });
  return { locks: realm(), realm, held, requests };
}
test('all scene owners use one browser lock, reject another same-page owner and release idempotently', async () => {
  const d = lockDomain(), capture = createMediaOwner({ kind: 'observation', locks: d.locks }), interview = createMediaOwner({ kind: 'interview', locks: d.locks });
  const lease = await capture.acquire();
  assert.equal(await capture.acquire(), lease, 'only the same explicitly created owner reuses its lease');
  await assert.rejects(interview.acquire({ yieldWarm: true }), { code: 'MEDIA_OWNED' });
  assert.equal(d.requests.length, 1); assert.equal(d.requests[0].name, MEDIA_OWNER_LOCK);
  assert.deepEqual(d.requests[0].options, { mode: 'exclusive', ifAvailable: true });
  await Promise.all([lease.release(), lease.release()]);
  const other = await interview.acquire(); assert.equal(other.held, true); await interview.release(); assert.equal(d.held.size, 0);
});
test('cross-page ownership is native, has no warm steal and does not expire', async () => {
  const d = lockDomain(), one = createMediaOwner({ kind: 'observation', locks: d.locks }), peer = createMediaOwner({ kind: 'selfcheck', locks: d.realm() });
  let yielded = false; await one.acquire(); one.setYieldable(async () => { yielded = true; await one.release(); });
  await assert.rejects(peer.acquire({ yieldWarm: true }), { code: 'MEDIA_OWNED' });
  await next(); await assert.rejects(peer.acquire(), { code: 'MEDIA_OWNED' }); assert.equal(yielded, false);
  await one.release(); await peer.acquire(); await peer.release();
});
test('an explicit same-page handoff waits until the idle warm source is closed and native release settles', async () => {
  const d = lockDomain(), warm = createMediaOwner({ kind: 'observation', locks: d.locks }), playback = createMediaOwner({ kind: 'playback', locks: d.locks });
  const closed = deferred(), events = []; await warm.acquire();
  warm.setYieldable(async () => { events.push('closing'); await closed.promise; events.push('closed'); await warm.release(); });
  const acquiring = playback.acquire({ yieldWarm: true }); await next(); assert.deepEqual(events, ['closing']); assert.equal(playback.held, false);
  closed.resolve(); await acquiring; assert.deepEqual(events, ['closing', 'closed']); assert.equal(warm.held, false); await playback.release();
});
test('a failed warm handoff never steals or silently makes the source yieldable again', async () => {
  const d = lockDomain(), warm = createMediaOwner({ kind: 'observation', locks: d.locks }), peer = createMediaOwner({ kind: 'interview', locks: d.locks });
  await warm.acquire(); warm.setYieldable(() => { throw Error('source did not close'); });
  await assert.rejects(peer.acquire({ yieldWarm: true }), /source did not close/); assert(warm.held);
  await assert.rejects(peer.acquire({ yieldWarm: true }), { code: 'MEDIA_OWNED' }); await warm.release();
});
test('missing WebLocks and native lock failure stop before any device action', async () => {
  let actions = 0;
  await assert.rejects(runOwnedMediaCheck(() => { actions++; return { done: Promise.resolve(), stop() {} }; }, { owner: createMediaOwner({ kind: 'selfcheck', locks: null }) }), { code: 'MEDIA_LOCKS_UNAVAILABLE' });
  await assert.rejects(acquireMediaOwnership({ kind: 'interview', locks: { request() { throw Error('denied'); } } }), { code: 'MEDIA_LOCK_FAILED' });
  assert.equal(actions, 0);
});
test('cancelling while the native lock request is pending releases its late grant without granting ownership', async () => {
  const grant = deferred(); let released = false;
  const locks = { async request(name, options, callback) { await grant.promise; await callback({ name }); released = true; } };
  const owner = createMediaOwner({ kind: 'interview', locks }), acquiring = owner.acquire();
  const rejected = assert.rejects(acquiring, { code: 'MEDIA_CANCELLED' }), releasing = owner.release();
  grant.resolve(); await rejected; await releasing; assert.equal(owner.held, false); assert.equal(released, true);
});

class Player extends EventTarget {
  paused = true; ended = false; plays = 0;
  async play() { this.paused = false; this.plays++; this.dispatchEvent(new Event('play')); }
  pause() { if (!this.paused) { this.paused = true; queueMicrotask(() => this.dispatchEvent(new Event('pause'))); } }
}
test('programmatic playback waits for device ownership and pause releases it', async () => {
  const d = lockDomain(), player = new Player(), binding = bindMediaPlayback(player, { owner: createMediaOwner({ kind: 'playback', locks: d.locks }) });
  await binding.play(); assert.equal(player.paused, false); assert.equal(d.held.size, 1);
  player.pause(); await next(); assert.equal(d.held.size, 0); await binding.dispose();
});
test('native controls cannot play over a recording and report the blocking reason', async () => {
  const d = lockDomain(), recording = createMediaOwner({ kind: 'interview', locks: d.locks }), player = new Player(), errors = [];
  await recording.acquire(); const binding = bindMediaPlayback(player, { owner: createMediaOwner({ kind: 'playback', locks: d.locks }), onBlocked: error => errors.push(error.code) });
  await player.play(); await next(); assert.equal(player.paused, true); assert.deepEqual(errors, ['MEDIA_OWNED']); assert.equal(recording.held, true);
  await recording.release(); await player.play(); await next(); assert.equal(player.paused, false); assert.equal(d.held.size, 1);
  player.ended = true; player.dispatchEvent(new Event('ended')); await next(); assert.equal(d.held.size, 0); await binding.dispose();
});
test('disposal invalidates a pending playback grant and never resumes the destroyed player', async () => {
  const grant = deferred(); const locks = { async request(name, options, callback) { await grant.promise; await callback({ name }); } };
  const player = new Player(), binding = bindMediaPlayback(player, { owner: createMediaOwner({ kind: 'playback', locks }) });
  const playing = binding.play(), rejected = assert.rejects(playing, { code: 'MEDIA_CANCELLED' }), disposing = binding.dispose();
  grant.resolve(); await rejected; await disposing; assert.equal(player.plays, 0); assert.equal(player.paused, true);
});
test('a disposed binding late play result cannot pause the same element rebound to a new owner', async () => {
  const d = lockDomain(), completion = deferred();
  class LatePlayer extends Player { async play() { await super.play(); if (this.plays === 1) await completion.promise; } }
  const player = new LatePlayer(), old = bindMediaPlayback(player, { owner: createMediaOwner({ kind: 'playback', locks: d.locks }) });
  const oldPlay = old.play(); await next(); await old.dispose();
  const owner = createMediaOwner({ kind: 'playback', locks: d.locks }), replacement = bindMediaPlayback(player, { owner });
  await replacement.play(); completion.resolve(); await oldPlay; await next(); assert.equal(player.paused, false); assert(owner.held); await replacement.dispose();
});
test('native playback AbortError with numeric DOMException code is reported without a second unhandled error', async () => {
  const d = lockDomain(), errors = [], aborted = new DOMException('native play was interrupted by pause', 'AbortError');
  assert.equal(aborted.code, 20);
  const player = new Player(); player.play = async () => { throw aborted; };
  const binding = bindMediaPlayback(player, { owner: createMediaOwner({ kind: 'playback', locks: d.locks }), onBlocked: error => errors.push(error) });
  player.paused = false; player.dispatchEvent(new Event('play')); await next();
  assert.equal(errors.length, 1); assert.equal(errors[0].code, 'MEDIA_LOCK_FAILED'); assert.equal(player.paused, true); assert.equal(d.held.size, 0); await binding.dispose();
});
test('self-check keeps ownership through cleanup and starts nothing when the request was cancelled', async () => {
  const d = lockDomain(), done = deferred(), cleanup = deferred(), owner = createMediaOwner({ kind: 'selfcheck', locks: d.locks });
  let created = 0; const running = runOwnedMediaCheck(() => ({ done: done.promise, async stop() { await cleanup.promise; } }), { owner });
  await next(); done.resolve('checked'); await next(); assert(owner.held); cleanup.resolve(); assert.equal(await running, 'checked'); assert(!owner.held);
  await assert.rejects(runOwnedMediaCheck(() => { created++; return { done: Promise.resolve(), stop() {} }; }, { owner, isCurrent: () => false }), { code: 'MEDIA_CANCELLED' }); assert.equal(created, 0);
});

function microphoneRig(d, request) {
  const streams = []; let calls = 0;
  const stream = () => { const track = new EventTarget(); Object.assign(track, { readyState: 'live', muted: false, label: 'fictional', stop() { this.readyState = 'ended'; } });
    const value = { getTracks: () => [track], getAudioTracks: () => [track], clone: stream }; streams.push(value); return value; };
  class Encoder extends EventTarget {
    static isTypeSupported() { return true; }
    constructor() { super(); this.state = 'inactive'; this.mimeType = 'audio/webm'; }
    start() { this.state = 'recording'; queueMicrotask(() => this.dispatchEvent(new Event('start'))); }
    stop() { if (this.state === 'inactive') return; this.state = 'inactive'; queueMicrotask(() => { const event = new Event('dataavailable'); event.data = new Blob(['fictional-audio']); this.dispatchEvent(event); this.dispatchEvent(new Event('stop')); }); }
  }
  const owner = createMediaOwner({ kind: 'observation', locks: d.locks });
  const microphone = createPreparedMicrophone({ mediaOwner: owner, Recorder: Encoder, secure: true, inputPreference: () => null,
    mediaDevices: { getUserMedia() { calls++; return request ? request(stream) : Promise.resolve(stream()); } }, inspect: async () => ({ playable: true }) });
  return { microphone, owner, streams, calls: () => calls };
}
test('prepared self-check and the retained warm source hold one owner; an explicit handoff closes every source', async () => {
  const d = lockDomain(), f = microphoneRig(d), other = createMediaOwner({ kind: 'interview', locks: d.locks });
  const preparing = f.microphone.prepare(); await next(); assert(f.owner.held);
  await assert.rejects(other.acquire({ yieldWarm: true }), { code: 'MEDIA_OWNED' }); await preparing;
  assert(f.microphone.isPrepared()); await other.acquire({ yieldWarm: true }); assert(!f.microphone.isPrepared());
  assert(f.streams.every(value => value.getTracks().every(track => track.readyState === 'ended'))); await other.release();
});
test('the encoder and unconfirmed save cannot yield a prepared microphone; confirmed save returns it to warm idle', async () => {
  const d = lockDomain(), f = microphoneRig(d), other = createMediaOwner({ kind: 'playback', locks: d.locks });
  await f.microphone.prepare(); f.microphone.setCaptureBusy(true);
  const active = f.microphone.start(await f.microphone.open(), { waitForStart: true }); await active.ready;
  await assert.rejects(other.acquire({ yieldWarm: true }), { code: 'MEDIA_OWNED' }); await active.stop();
  await assert.rejects(other.acquire({ yieldWarm: true }), { code: 'MEDIA_OWNED' });
  f.microphone.setCaptureBusy(false); await other.acquire({ yieldWarm: true }); assert(!f.owner.held); await other.release();
});
test('a cancelled microphone permission closes its late stream and cannot replace the next owner', async () => {
  const d = lockDomain(), permission = deferred(), f = microphoneRig(d, stream => permission.promise.then(stream));
  const preparing = f.microphone.prepare(), rejected = assert.rejects(preparing, { code: 'CANCELLED' });
  await next(); assert.equal(f.calls(), 1); f.microphone.release(); await next();
  const other = createMediaOwner({ kind: 'selfcheck', locks: d.locks }); await other.acquire(); permission.resolve(); await rejected;
  assert(f.streams.every(value => value.getTracks().every(track => track.readyState === 'ended'))); assert(other.held); await other.release();
});

function diagnosticRig(d, { permission, locks = d.locks } = {}) {
  let requests = 0; const tracks = [], contexts = [];
  const stream = () => { const track = { readyState: 'live', enabled: true, muted: false, label: 'fictional-input', stop() { this.readyState = 'ended'; }, getSettings: () => ({ sampleRate: 48000 }) }; tracks.push(track); return { getTracks: () => [track], getAudioTracks: () => [track] }; };
  class Context {
    state = 'running'; constructor() { contexts.push(this); }
    async resume() {} async close() { this.state = 'closed'; }
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    createAnalyser() { return { fftSize: 2048, disconnect() {}, getFloatTimeDomainData(buffer) { buffer.fill(.1); } }; }
  }
  const check = createMicrophoneCheck({ locks, AudioContext: Context, durationMs: 10000,
    mediaDevices: { getUserMedia() { requests++; return permission ? permission.then(stream) : Promise.resolve(stream()); }, enumerateDevices: async () => [] } });
  return { check, tracks, contexts, requests: () => requests };
}
test('the independent diagnostic page obeys the same native lock held by a TypeScript recorder', async () => {
  const d = lockDomain(), owner = createMediaOwner({ kind: 'interview', locks: d.locks }); await owner.acquire();
  const f = diagnosticRig(d), outcome = await f.check.done;
  assert.match(outcome.error, /占用/); assert.equal(f.requests(), 0); assert(owner.held); await owner.release();
});
test('a running independent microphone check blocks TS capture, then closes its track and context before release', async () => {
  const d = lockDomain(), f = diagnosticRig(d), owner = createMediaOwner({ kind: 'observation', locks: d.locks });
  await next(); assert.equal(f.requests(), 1); await assert.rejects(owner.acquire(), { code: 'MEDIA_OWNED' });
  await f.check.stop(); await next(); await owner.acquire(); assert(f.tracks.every(track => track.readyState === 'ended')); assert(f.contexts.every(context => context.state === 'closed')); await owner.release();
});
test('independent diagnostics have no memory-only fallback when WebLocks are absent', async () => {
  const d = lockDomain(), f = diagnosticRig(d, { locks: null }), result = await f.check.done;
  assert.match(result.error, /设备占用/); assert.equal(f.requests(), 0); assert.equal(f.contexts.length, 0);
});
test('cancelling diagnostics during permission wait stops its late stream without disturbing a new recording owner', async () => {
  const d = lockDomain(), permission = deferred(), f = diagnosticRig(d, { permission: permission.promise });
  await next(); assert.equal(f.requests(), 1); await f.check.stop(); await next();
  const owner = createMediaOwner({ kind: 'interview', locks: d.locks }); await owner.acquire(); permission.resolve(); await next();
  assert(f.tracks.every(track => track.readyState === 'ended')); assert.equal(f.contexts.length, 0); assert(owner.held); await owner.release();
});
test('cancelling diagnostics before a delayed native grant requests no microphone and releases the late grant', async () => {
  const d = lockDomain(), grant = deferred(); let released = false;
  const locks = { async request(name, options, callback) { await grant.promise; await callback({ name }); released = true; } };
  const f = diagnosticRig(d, { locks }); await f.check.stop(); assert.equal((await f.check.done).cancelled, true);
  grant.resolve(); await next(); assert.equal(f.requests(), 0); assert.equal(released, true);
});
test('standalone diagnostic tone and original playback are blocked by a TS recorder before audio starts', async () => {
  const d = lockDomain(), owner = createMediaOwner({ kind: 'interview', locks: d.locks }), player = new Player(); await owner.acquire();
  const binding = createDiagnosticPlayback(player, { locks: d.locks });
  await assert.rejects(binding.play(), { code: 'MEDIA_OWNED' }); assert.equal(player.plays, 0); assert(owner.held);
  await owner.release(); await binding.play(); assert.equal(player.paused, false);
  const peer = createMediaOwner({ kind: 'observation', locks: d.locks }); await assert.rejects(peer.acquire(), { code: 'MEDIA_OWNED' });
  player.pause(); await next(); await peer.acquire(); await peer.release(); await binding.dispose();
});
test('standalone diagnostic native audio controls cannot bypass an active microphone check', async () => {
  const d = lockDomain(), f = diagnosticRig(d), player = new Player(), errors = [];
  const binding = createDiagnosticPlayback(player, { locks: d.locks, onBlocked: error => errors.push(error.code) }); await next();
  await player.play(); await next(); assert.equal(player.paused, true); assert.deepEqual(errors, ['MEDIA_OWNED']);
  await f.check.stop(); await next(); await player.play(); await next(); assert.equal(player.paused, false); await binding.dispose();
});
test('standalone diagnostic playback fails closed without native locks', async () => {
  const player = new Player(), binding = createDiagnosticPlayback(player, { locks: null });
  await assert.rejects(binding.play(), { code: 'MEDIA_LOCKS_UNAVAILABLE' }); assert.equal(player.plays, 0); await binding.dispose();
});
test('standalone native-lock SecurityError with numeric DOMException code remains a handled typed failure', async () => {
  const denied = new DOMException('native lock is unavailable in this context', 'SecurityError'); assert.equal(denied.code, 18);
  const player = new Player(), binding = createDiagnosticPlayback(player, { locks: { request() { throw denied; } } });
  await assert.rejects(binding.play(), { code: 'MEDIA_LOCK_FAILED' }); assert.equal(player.plays, 0); await binding.dispose();
});
test('standalone diagnostic cancellation rejects a late native grant without starting the player', async () => {
  const grant = deferred(); let released = false;
  const locks = { async request(name, options, callback) { await grant.promise; await callback({ name }); released = true; } };
  const player = new Player(), binding = createDiagnosticPlayback(player, { locks });
  const playing = binding.play(), rejected = assert.rejects(playing, { code: 'MEDIA_CANCELLED' }), stopping = binding.stop();
  grant.resolve(); await rejected; await stopping; assert.equal(player.plays, 0); assert.equal(released, true); await binding.dispose();
});
test('late standalone diagnostic playback completion cannot pause or unlock a newer binding on the same player', async () => {
  const d = lockDomain(), completion = deferred();
  class LatePlayer extends Player { async play() { await super.play(); if (this.plays === 1) await completion.promise; } }
  const player = new LatePlayer(), old = createDiagnosticPlayback(player, { locks: d.locks }), first = old.play();
  await next(); await old.dispose(); const nextBinding = createDiagnosticPlayback(player, { locks: d.locks }); await nextBinding.play();
  completion.resolve(); await first; await next(); assert.equal(player.paused, false); assert(d.held.has(MEDIA_OWNER_LOCK)); await nextBinding.dispose();
});
test('a queued emptied event from old diagnostic audio cannot cancel a new source awaiting playback', async () => {
  const d = lockDomain(), player = new Player(); player.readyState = 0; player.getAttribute = () => 'blob:fictional-new-source';
  const binding = createDiagnosticPlayback(player, { locks: d.locks }), playing = binding.play(); player.dispatchEvent(new Event('emptied'));
  await playing; assert.equal(player.paused, false); assert(d.held.has(MEDIA_OWNER_LOCK)); await binding.dispose();
});
