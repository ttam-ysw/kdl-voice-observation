import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createJobManager } from '../../backend/asr/jobs.mjs';
import { AsrError } from '../../backend/asr/contract.mjs';
import { ASR_LIMITS } from '../../config/asr.mjs';
import { config, metadata, until, delay, KEY } from './helpers.mjs';

const bytes = Buffer.alloc(32, 7);
function manager(t, options = {}) {
  const value = createJobManager({ configuration: config(),
    validateAudio: async (input) => ({ bytes: Buffer.from(input), evidence: { converted: false } }),
    transcribe: async () => ({ text: '未做改写。', providerRequestId: 'test-id', usageDurationSeconds: null }), ...options });
  t.after(() => value.close()); return value;
}
const completed = (value, ticket) => until(() => {
  const job = value.query(ticket); return ['succeeded', 'failed', 'cancelled'].includes(job.state) ? job : false;
});

test('same reserved/processing/completed identity is deduplicated; changed bytes/parameters or alias ID fail', async (t) => {
  let calls = 0;
  const value = manager(t, { transcribe: async () => { calls++; await delay(30); return { text: ' 黄三没有传球。\n' }; } });
  const input = metadata(value.instanceId, bytes);
  const first = value.reserve(input);
  assert.equal(value.reserve(input).ticket, first.ticket);
  for (const patch of [{ durationMs: 1300 }, { sourceSha256: '0'.repeat(64) }, { retryNumber: 1 },
    { expectedAsrGeneration: 1 }, { mimeType: 'audio/mp4' }, { asrJobId: randomUUID() }]) {
    assert.throws(() => value.reserve({ ...input, ...patch }), { code: 'IDENTITY_CONFLICT' });
  }
  await Promise.all(Array.from({ length: 15 }, async () => value.submit(first.ticket, bytes)));
  const result = await completed(value, first.ticket);
  assert.equal(result.result.text, ' 黄三没有传球。\n');
  value.submit(first.ticket, bytes);
  assert.equal(calls, 1);
  assert.throws(() => value.submit(first.ticket, Buffer.alloc(32, 8)), { code: 'HASH_MISMATCH' });
});
test('cancelled late completion cannot overwrite cancellation or another generation; audio copies released', async (t) => {
  const releases = [];
  const held = [];
  const value = manager(t, { transcribe: async (audio) => {
    held.push(audio.bytes); return new Promise((resolve) => releases.push(resolve));
  } });
  const input = metadata(value.instanceId, bytes);
  const old = value.reserve(input); value.submit(old.ticket, bytes);
  await until(() => releases.length === 1);
  const cancelled = value.cancel(old.ticket);
  assert.equal(cancelled.outcome, 'unknown');
  const next = value.reserve({ ...input, expectedAsrGeneration: 1, retryNumber: 1, asrJobId: randomUUID() });
  value.submit(next.ticket, bytes);
  await until(() => releases.length === 2);
  releases[1]({ text: '新代原文' });
  await completed(value, next.ticket);
  releases[0]({ text: '迟到旧代原文' });
  await until(() => value.stats().active === 0);
  assert.equal(value.query(old.ticket).state, 'cancelled');
  assert.equal(value.query(old.ticket).result, undefined);
  assert.equal(value.query(next.ticket).expectedAsrGeneration, 1);
  assert.equal(value.query(next.ticket).result.text, '新代原文');
  assert.ok(held.every((buffer) => buffer.every((byte) => byte === 0)));
  assert.ok(bytes.every((byte) => byte === 7));
});
test('bounded queue, queue timeout and reserved cancellation send no audio upstream', async (t) => {
  let release;
  let calls = 0;
  const value = manager(t, { limits: { ...ASR_LIMITS, concurrency: 1, queueLength: 1, queueTimeoutMs: 30 },
    transcribe: async () => { calls++; return new Promise((resolve) => { release = resolve; }); } });
  const tickets = Array.from({ length: 4 }, () => value.reserve(metadata(value.instanceId, bytes)).ticket);
  value.submit(tickets[0], bytes); value.submit(tickets[1], bytes);
  assert.throws(() => value.submit(tickets[2], bytes), { code: 'BUSY' });
  assert.equal(value.cancel(tickets[3]).outcome, 'not_sent');
  const queued = await completed(value, tickets[1]);
  assert.equal(queued.error.code, 'QUEUE_TIMEOUT');
  assert.equal(queued.outcome, 'not_sent');
  assert.equal(calls, 1);
  release({ text: '结束' }); await completed(value, tickets[0]);
});
test('expiry removes text and tickets; old upload cannot recreate job and restart requires new instance', async (t) => {
  let time = 100;
  const value = manager(t, { now: () => time, limits: { ...ASR_LIMITS, resultTtlMs: 100 } });
  const input = metadata(value.instanceId, bytes);
  const item = value.reserve(input); value.submit(item.ticket, bytes);
  await completed(value, item.ticket);
  time = 201;
  assert.throws(() => value.query(item.ticket), { code: 'JOB_UNKNOWN_OR_EXPIRED', outcome: 'unknown' });
  assert.throws(() => value.submit(item.ticket, bytes), { code: 'JOB_UNKNOWN_OR_EXPIRED' });
  assert.equal(value.stats().retainedJobs, 0);
  const restarted = manager(t);
  assert.throws(() => restarted.reserve(input), { code: 'INSTANCE_CHANGED' });
  assert.throws(() => restarted.query(item.ticket), { code: 'JOB_UNKNOWN_OR_EXPIRED' });
});
test('capacity never evicts a retained result; upstream errors preserve unknown/no-retry semantics and wipe audio', async (t) => {
  let held;
  const value = manager(t, { limits: { ...ASR_LIMITS, maxJobs: 1 }, transcribe: async (audio) => {
    held = audio.bytes; throw new AsrError('UPSTREAM_TIMEOUT', 'unknown');
  } });
  const item = value.reserve(metadata(value.instanceId, bytes)); value.submit(item.ticket, bytes);
  const result = await completed(value, item.ticket);
  assert.equal(result.error.code, 'UPSTREAM_TIMEOUT');
  assert.equal(result.outcome, 'unknown');
  assert.equal(result.automaticRetry, false);
  assert.ok(held.every((byte) => byte === 0));
  assert.throws(() => value.reserve(metadata(value.instanceId, bytes)), { code: 'CAPACITY_REACHED' });
  assert.equal(value.query(item.ticket).state, 'failed');
});
test('internal exceptions are sanitized and known secrets cannot be returned as a transcript', async (t) => {
  for (const transcribe of [async () => { throw new Error(KEY); }, async () => ({ text: KEY })]) {
    const value = manager(t, { transcribe });
    const item = value.reserve(metadata(value.instanceId, bytes)); value.submit(item.ticket, bytes);
    const result = await completed(value, item.ticket);
    assert.equal(result.state, 'failed');
    assert.equal(result.result, undefined);
    assert.ok(!JSON.stringify(result).includes(KEY));
  }
});
