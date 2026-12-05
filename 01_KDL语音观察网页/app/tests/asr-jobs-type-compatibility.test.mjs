import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createJobManager } from '../backend/asr/jobs.mjs';
import { createFairGate } from '../backend/asr/fair-gate.mjs';
import { createProgressLog } from '../backend/asr/progress-log.mjs';
import { AsrError, sha256 } from '../backend/asr/contract.mjs';
import { ASR_LIMITS } from '../config/asr.mjs';

const baselines = {
  jobs: ['KDL_ASR_JOBS_PRE_TYPES_SOURCE', 'fd5616e6fe49c2b51b7b7c3217fd0d82d56e7601edde385269ded555569575a7'],
  gate: ['KDL_ASR_GATE_PRE_TYPES_SOURCE', '7ceb415dc5e4dcebd12f6c1e0222e84ddaadf4cba54e07f76a67894615b1fbd9'],
  progress: ['KDL_ASR_PROGRESS_PRE_TYPES_SOURCE', '85849f20793b07768bfbc3d651c054c9585c0f1dd2934de1bdd2cdb9302f0728'],
};
const required = key => ({ skip: !process.env[baselines[key][0]] && `Set ${baselines[key][0]} to the verified pre-types source.` });
async function baseline(key) {
  const [env, hash] = baselines[key], bytes = readFileSync(process.env[env]);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), hash);
  let source = bytes.toString('utf8');
  for (const [relative, target] of [
    ['../../config/asr.mjs', '../config/asr.mjs'],
    ['./fair-gate.mjs', '../backend/asr/fair-gate.mjs'],
    ['./contract.mjs', '../backend/asr/contract.mjs'],
  ]) source = source.replaceAll(`'${relative}'`, JSON.stringify(new URL(target, import.meta.url).href));
  return import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
}
const pause = () => new Promise(resolve => setImmediate(resolve));
async function until(predicate) {
  for (let i = 0; i < 200; i++) { if (predicate()) return; await pause(); }
  throw new Error('fictional ASR scenario did not settle');
}
function metadata(instanceId, bytes, id = '1') {
  return { version: 'kdl.asr.v1', instanceId, sessionId: 'fictional-session', draftId: `fictional-draft-${id}`,
    sourceAttemptId: `fictional-source-${id}`, asrJobId: `fictional-job-${id}`, retryNumber: 0, expectedAsrGeneration: 0,
    sourceSha256: sha256(bytes), mimeType: 'audio/webm;codecs=opus', durationMs: 1200, byteLength: bytes.length,
    captureState: 'saved-valid', stopReason: 'user-release' };
}
const config = { apiKey: 'fictional-asr-api-key-for-filter', clientToken: 'fictional-client-capability-for-filter' };
const cleanSnapshot = snapshot => ({ ...snapshot, instanceId: '<instance>', ticket: '<ticket>' });
function errorCode(operation) {
  try { operation(); return null; }
  catch (error) { return { code: error.code, outcome: error.outcome, status: error.status }; }
}

test('typed manager preserves deduplication, measured evidence, progress allowlist, byte cleanup and result expiry against pre-types source', required('jobs'), async () => {
  const old = await baseline('jobs');
  const scenario = async create => {
    let clock = 0, calls = 0, validatedBytes, uploadBytes;
    const events = [], input = Buffer.alloc(32, 7);
    const manager = create({ configuration: config, now: () => clock, onProgress: event => events.push(event),
      limits: { ...ASR_LIMITS, resultTtlMs: 100 },
      validateAudio: async bytes => { validatedBytes = bytes; uploadBytes = Buffer.from(bytes); clock = 40;
        return { bytes: uploadBytes, mimeType: 'audio/webm', format: 'webm', evidence: { converted: false, measuredDurationMs: 1190 } }; },
      transcribe: async () => { calls++; clock = 80; return { text: ' 虚构😀。\n', providerRequestId: 'fictional-request', usageDurationSeconds: null, upstreamLatencyMs: 40 }; } });
    try {
      const source = metadata(manager.instanceId, input), first = manager.reserve(source);
      const deduplicated = manager.reserve(source).ticket === first.ticket;
      clock = 10; manager.uploadStarted(first.ticket); clock = 20; manager.submit(first.ticket, input);
      await until(() => manager.query(first.ticket).state === 'succeeded');
      const finished = cleanSnapshot(manager.query(first.ticket)), replay = cleanSnapshot(manager.submit(first.ticket, input));
      const changedInput = errorCode(() => manager.submit(first.ticket, Buffer.alloc(32, 8)));
      const forbidden = errorCode(() => manager.assertOwner(first.ticket, 'other-owner'));
      clock = 181;
      const expired = errorCode(() => manager.query(first.ticket));
      return { deduplicated, finished, replay, calls, events, changedInput, forbidden, expired, stats: manager.stats(),
        sourcePreserved: input.every(byte => byte === 7), inputCopyWiped: validatedBytes.every(byte => byte === 0), uploadWiped: uploadBytes.every(byte => byte === 0) };
    } finally { manager.close(); }
  };
  const current = await scenario(createJobManager);
  assert.deepEqual(current, await scenario(old.createJobManager));
  assert.equal(current.calls, 1);
  assert.equal(current.finished.automaticRetry, false);
  assert.equal(current.finished.result.text, ' 虚构😀。\n');
  assert.ok(current.sourcePreserved && current.inputCopyWiped && current.uploadWiped);
  assert.equal(current.events.at(-1).outputCharacters, 4);
  assert.equal(current.expired.outcome, 'unknown');
  for (const secret of [config.apiKey, config.clientToken, 'fictional-session', 'fictional-request', '虚构😀']) assert.ok(!JSON.stringify(current.events).includes(secret));
});

test('typed manager preserves team fairness, processing cancellation unknown outcome, late-result rejection and explicit next generation', required('jobs'), async () => {
  const old = await baseline('jobs');
  const scenario = async create => {
    const input = Buffer.alloc(32, 3), waiters = [], dispatched = [], events = [];
    const manager = create({ configuration: config, team: true, now: () => 0,
      limits: { ...ASR_LIMITS, concurrency: 1, queueLength: 8 }, onProgress: event => events.push(event),
      validateAudio: async bytes => ({ bytes: Buffer.from(bytes), evidence: {} }),
      transcribe: async (audio, signal, { owner }) => { dispatched.push(owner); return new Promise(resolve => waiters.push(resolve)); } });
    try {
      const a1 = manager.reserve(metadata(manager.instanceId, input, 'a1'), 'A');
      const a2 = manager.reserve(metadata(manager.instanceId, input, 'a2'), 'A');
      const b = manager.reserve(metadata(manager.instanceId, input, 'b'), 'B');
      manager.submit(a1.ticket, input); manager.submit(a2.ticket, input); manager.submit(b.ticket, input);
      await until(() => waiters.length === 1);
      const cancelled = cleanSnapshot(manager.cancel(a1.ticket));
      waiters[0]({ text: '迟到虚构结果' });
      await until(() => waiters.length === 2);
      waiters[1]({ text: 'B虚构结果' });
      await until(() => waiters.length === 3);
      waiters[2]({ text: 'A第二条虚构结果' });
      await until(() => manager.stats().active === 0);
      const next = manager.reserve({ ...metadata(manager.instanceId, input, 'a1'), asrJobId: 'fictional-job-retry', retryNumber: 1, expectedAsrGeneration: 1 }, 'A');
      const neverSent = cleanSnapshot(manager.cancel(next.ticket));
      return { cancelled, neverSent, dispatched, events, snapshots: [a1, a2, b].map(job => cleanSnapshot(manager.query(job.ticket))), stats: manager.stats() };
    } finally { manager.close(); }
  };
  const current = await scenario(createJobManager);
  assert.deepEqual(current, await scenario(old.createJobManager));
  assert.deepEqual(current.dispatched, ['A', 'B', 'A']);
  assert.equal(current.cancelled.outcome, 'unknown');
  assert.equal(current.neverSent.outcome, 'not_sent');
  assert.equal(current.snapshots[0].result, undefined);
  assert.ok(!current.events.some(event => event.sequence === 1 && event.stage === 'succeeded'));
});

test('typed manager preserves error sanitization, secret rejection, unknown timeouts and no automatic retry', required('jobs'), async () => {
  const old = await baseline('jobs');
  const scenario = async create => {
    const outcomes = [];
    for (const transcribe of [async () => { throw Error(config.apiKey); }, async () => ({ text: config.clientToken }),
      async () => { throw new AsrError('UPSTREAM_TIMEOUT', 'unknown'); }, async () => ({ text: ' ' })]) {
      const input = Buffer.alloc(32, 1), manager = create({ configuration: config, now: () => 0,
        validateAudio: async bytes => ({ bytes: Buffer.from(bytes), evidence: {} }), transcribe });
      try {
        const job = manager.reserve(metadata(manager.instanceId, input)); manager.submit(job.ticket, input);
        await until(() => manager.query(job.ticket).state === 'failed');
        outcomes.push(cleanSnapshot(manager.query(job.ticket)));
      } finally { manager.close(); }
    }
    return outcomes;
  };
  const current = await scenario(createJobManager);
  assert.deepEqual(current, await scenario(old.createJobManager));
  assert.deepEqual(current.map(job => job.error.code), ['INTERNAL_ERROR', 'SENSITIVE_RESPONSE', 'UPSTREAM_TIMEOUT', 'UPSTREAM_INVALID']);
  assert.ok(current.every(job => job.automaticRetry === false && !job.result));
  assert.equal(current[2].outcome, 'unknown');
  assert.ok(!JSON.stringify(current).includes(config.apiKey)); assert.ok(!JSON.stringify(current).includes(config.clientToken));
});

test('typed gate preserves round robin, capacity, deadlines, abort and close behavior against pre-types source', required('gate'), async () => {
  const old = await baseline('gate');
  const scenario = async create => {
    const gate = create({ concurrency: 1, queueLength: 4 }), order = [];
    const blocker = await gate.take('block');
    const waiting = ['A', 'A', 'B'].map(owner => gate.take(owner).then(release => { order.push(owner); release(); }));
    const controller = new AbortController(), aborted = gate.take('abort', controller.signal);
    await assert.rejects(gate.take('full'), { code: 'BUSY' });
    controller.abort(); await assert.rejects(aborted, { code: 'CANCELLED' });
    await assert.rejects(gate.take('expired', undefined, 0), { code: 'UPSTREAM_TIMEOUT', outcome: 'unknown' });
    const pending = gate.stats(); blocker(); await Promise.all(waiting);
    const release = await gate.take('hold'), closed = gate.take('closed'); gate.close();
    await assert.rejects(closed, { code: 'CANCELLED' }); release();
    await assert.rejects(gate.take('after-close'), { code: 'CANCELLED' });
    return { order, pending, final: gate.stats() };
  };
  const current = await scenario(createFairGate);
  assert.deepEqual(current, await scenario(old.createFairGate));
  assert.deepEqual(current.order, ['A', 'B', 'A']);
  assert.deepEqual(current.final, { active: 0, pending: 0 });
});

test('typed progress log preserves startup and allowlisted metric fields with flushed append-only records', required('progress'), async () => {
  const old = await baseline('progress'), directory = await mkdtemp(join(tmpdir(), 'kdl-asr-progress-types-'));
  const scenario = async (create, name) => {
    const path = join(directory, name);
    for (let i = 0; i < 2; i++) {
      const log = create(path);
      log.observer('fictional-entry')({ sequence: 1, stage: 'failed', elapsedMs: 10, timings: { processing: 10 }, inputDurationMs: 1200,
        inputBytes: 32, measuredDurationMs: null, outputCharacters: null, usageDurationSeconds: null, code: 'UPSTREAM_TIMEOUT' });
      await log.close();
    }
    return (await readFile(path, 'utf8')).trim().split('\n').map(line => {
      const { at, run, ...record } = JSON.parse(line);
      assert.ok(Number.isFinite(Date.parse(at))); assert.match(run, /^[a-f0-9-]{8}$/);
      return record;
    });
  };
  const current = await scenario(createProgressLog, 'current.jsonl');
  assert.deepEqual(current, await scenario(old.createProgressLog, 'old.jsonl'));
  assert.equal(current.length, 4); assert.equal(current[0].stage, 'monitor-started');
  assert.equal(current[1].code, 'UPSTREAM_TIMEOUT');
});
