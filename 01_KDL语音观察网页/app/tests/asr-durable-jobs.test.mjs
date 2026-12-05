import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { openAsrJournal } from '../backend/core/asr-journal.mjs';
import { createJobManager } from '../backend/core/asr-jobs.mjs';
import { AsrError, sha256 } from '../backend/core/asr-contract.mjs';
import { ASR_LIMITS } from '../config/asr.mjs';
import { config, metadata, KEY, TOKEN } from './m013/helpers.mjs';

const bytes = Buffer.from('FICTIONAL_PRIVATE_SOURCE_AUDIO_BYTES_NOT_TO_BE_JOURNALED');
const result = { text: '虚构原始首文，不可重复提交。', providerRequestId: 'fictional-original-request', usageDurationSeconds: 1.2, upstreamLatencyMs: 1 };
async function until(check) { for (let i = 0; i < 500; i++) { const value = check(); if (value) return value; await new Promise(done => setTimeout(done, 5)); } assert.fail('Fictional durable job did not settle'); }
const code = (fn, expected, outcome) => assert.throws(fn, error => error.code === expected && (outcome === undefined || error.outcome === outcome));
function manager(journal, options = {}) {
  return createJobManager({ configuration: { ...config(), ready: true, code: null }, journal,
    validateAudio: async (input, metadata) => ({ bytes: Buffer.from(input), mimeType: metadata.mimeType, format: 'webm',
      evidence: { sourceSha256: metadata.sourceSha256, sourceBytes: metadata.byteLength, sourceMimeType: metadata.mimeType,
        codec: 'opus', measuredDurationMs: 1200, durationDeltaMs: 0, durationToleranceMs: 150, converted: false,
        uploadSha256: sha256(input), uploadBytes: input.length, uploadFormat: 'webm' } }),
    transcribe: async () => structuredClone(result), ...options });
}
async function fixture(t, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'kdl-asr-journal-fictional-'));
  const journal = await openAsrJournal({ directory, ...options }), runtime = manager(journal);
  t.after(() => { runtime.close(); journal.close(); });
  return { directory, journal, runtime };
}
async function succeeded(runtime, fields = {}) {
  const input = metadata(runtime.instanceId, bytes, fields), reserved = runtime.reserve(input, 'alice');
  runtime.submit(reserved.ticket, bytes); await until(() => runtime.stats().active === 0);
  const job = runtime.query(reserved.ticket); assert.equal(job.state, 'succeeded'); return { input, job };
}

test('successful response is durable before it is observable and restarts retain original metadata, identity and first text', async t => {
  const f = await fixture(t); const stored = await succeeded(f.runtime);
  const oldInstance = f.runtime.instanceId;
  assert.deepEqual(f.journal.readAll()[0].result, result); await f.runtime.drain(); f.runtime.close();
  const journal = await openAsrJournal({ directory: f.directory }), fresh = manager(journal, { transcribe: async () => assert.fail('No restart provider') });
  t.after(() => fresh.close());
  assert.notEqual(fresh.instanceId, oldInstance); assert.equal(fresh.query(stored.job.ticket).instanceId, oldInstance);
  assert.deepEqual(fresh.uploadMetadata(stored.job.ticket), stored.input); assert.deepEqual(fresh.query(stored.job.ticket).result, result);
  fresh.assertOwner(stored.job.ticket, 'alice'); code(() => fresh.assertOwner(stored.job.ticket, 'bob'), 'UNAUTHORIZED');
  code(() => fresh.reserve({ ...stored.input, instanceId: fresh.instanceId }, 'alice'), 'IDENTITY_CONFLICT');
});

test('queued and processing durable fences have been committed before decoder and provider callbacks run', async t => {
  const f = await fixture(t); f.runtime.close(); const journal = await openAsrJournal({ directory: f.directory });
  let ticket, providerCalls = 0;
  const runtime = manager(journal, {
    validateAudio: async (input, fields, configuration, signal) => {
      assert.equal(journal.readAll().find(row => row.ticket === ticket).state, 'validating');
      return { bytes: Buffer.from(input), format: 'webm', mimeType: fields.mimeType,
        evidence: { sourceSha256: fields.sourceSha256, sourceBytes: input.length, sourceMimeType: fields.mimeType,
          codec: 'opus', measuredDurationMs: 1200, durationDeltaMs: 0, durationToleranceMs: 150, converted: false,
          uploadSha256: sha256(input), uploadBytes: input.length, uploadFormat: 'webm' } };
    },
    transcribe: async () => { providerCalls++; const row = journal.readAll().find(row => row.ticket === ticket);
      assert.equal(row.state, 'processing'); assert.equal(row.outcome, 'unknown'); return structuredClone(result); },
  }); t.after(() => runtime.close());
  ticket = runtime.reserve(metadata(runtime.instanceId, bytes), 'alice').ticket;
  runtime.submit(ticket, bytes); await until(() => runtime.stats().active === 0);
  assert.equal(runtime.query(ticket).state, 'succeeded'); assert.equal(providerCalls, 1);
});

for (const previousState of ['reserved', 'queued', 'validating', 'processing']) test(`old ${previousState} row is sealed without a provider call or automatic queue recovery`, async t => {
  const f = await fixture(t), input = metadata(f.runtime.instanceId, bytes), ticket = f.runtime.reserve(input, 'alice').ticket;
  const row = f.journal.readAll()[0]; f.runtime.close();
  const writer = await openAsrJournal({ directory: f.directory });
  writer.write({ ...row, state: previousState, outcome: previousState === 'processing' ? 'unknown' : 'not_sent', error: undefined }); writer.close();
  const journal = await openAsrJournal({ directory: f.directory }); let calls = 0;
  const fresh = manager(journal, { transcribe: async () => { calls++; return result; } }); t.after(() => fresh.close());
  const recovered = fresh.query(ticket); assert.equal(recovered.state, 'failed');
  assert.equal(recovered.outcome, previousState === 'processing' ? 'unknown' : 'not_sent'); assert.equal(recovered.instanceId, input.instanceId);
  assert.equal(fresh.stats().active, 0); assert.equal(fresh.stats().queued, 0); assert.equal(calls, 0);
  const duplicate = fresh.submit(ticket, bytes); assert.equal(duplicate.state, recovered.state); assert.equal(duplicate.outcome, recovered.outcome); assert.equal(calls, 0);
});

test('durable TTL does not delete unchecked first text or generation identities and capacity remains explicit', async t => {
  const f = await fixture(t, { capacity: 2 }); f.runtime.close();
  const journal = await openAsrJournal({ directory: f.directory, capacity: 2 }); let time = Date.now();
  const runtime = manager(journal, { now: () => time, wallNow: () => time, limits: { ...ASR_LIMITS, maxJobs: 1 } }); t.after(() => runtime.close());
  const first = await succeeded(runtime); time += ASR_LIMITS.resultTtlMs * 10;
  assert.equal(runtime.query(first.job.ticket).state, 'succeeded'); assert.deepEqual(runtime.query(first.job.ticket).result, result);
  await succeeded(runtime); code(() => runtime.reserve(metadata(runtime.instanceId, bytes), 'alice'), 'CAPACITY_REACHED');
  assert.equal(journal.readAll().length, 2);
});

test('private records contain no raw audio, provider keys or browser capability and malformed payloads fail closed', async t => {
  const f = await fixture(t); await succeeded(f.runtime);
  const row = f.journal.readAll()[0], payload = JSON.stringify(row);
  for (const forbidden of [KEY, TOKEN, bytes.toString(), 'pageNonce', 'browserCookie']) assert.equal(payload.includes(forbidden), false);
  code(() => f.journal.write({ ...row, pageNonce: randomUUID() }), 'ASR_JOURNAL_INVALID');
  code(() => f.journal.write({ ...row, metadata: { ...row.metadata, sourceSha256: '0'.repeat(64) } }), 'ASR_JOURNAL_INVALID');
  const raw = new DatabaseSync(f.journal.path); raw.prepare('UPDATE asr_jobs SET payload=? WHERE ticket=?').run('{"invalid":true}', row.ticket); raw.close();
  code(() => f.journal.readAll(), 'ASR_JOURNAL_INVALID');
});

test('a real SQLite write lock prevents admission and no decoder or provider runs before durable reservation', async t => {
  const f = await fixture(t); let calls = 0; f.runtime.close();
  const journal = await openAsrJournal({ directory: f.directory }), runtime = manager(journal, { transcribe: async () => { calls++; return result; } }); t.after(() => runtime.close());
  const lock = new DatabaseSync(journal.path); lock.exec('BEGIN IMMEDIATE');
  code(() => runtime.reserve(metadata(runtime.instanceId, bytes), 'alice'), 'ASR_DISABLED', 'unknown');
  assert.equal(runtime.drainStatus().accepting, false); assert.equal(runtime.drainStatus().pendingPersistence, 1); assert.equal(calls, 0);
  lock.exec('ROLLBACK'); lock.close(); runtime.flushPersistence(); await runtime.drain();
  assert.equal(journal.readAll()[0].state, 'failed'); assert.equal(journal.readAll()[0].outcome, 'not_sent'); assert.equal(calls, 0);
});

test('failed success settlement retains the original text pending and retries only the local commit', async t => {
  const f = await fixture(t); let calls = 0; f.runtime.close();
  const journal = await openAsrJournal({ directory: f.directory }), runtime = manager(journal, { transcribe: async () => { calls++; return structuredClone(result); } });
  const database = new DatabaseSync(journal.path);
  database.exec("CREATE TRIGGER fictional_success_write_failure BEFORE UPDATE ON asr_jobs WHEN json_extract(NEW.payload,'$.state')='succeeded' BEGIN SELECT RAISE(ABORT,'fictional commit fault'); END");
  const ticket = runtime.reserve(metadata(runtime.instanceId, bytes), 'alice').ticket; runtime.submit(ticket, bytes);
  await until(() => runtime.stats().active === 0);
  code(() => runtime.query(ticket), 'ASR_DISABLED', 'unknown'); assert.equal(runtime.drainStatus().pendingPersistence, 1); assert.equal(journal.held, true);
  await assert.rejects(runtime.drain({ timeoutMs: 10 }), error => error.code === 'BUSY' && error.outcome === 'unknown');
  assert.equal(journal.held, true); database.exec('DROP TRIGGER fictional_success_write_failure'); database.close();
  runtime.flushPersistence(); assert.equal(runtime.query(ticket).state, 'succeeded'); assert.deepEqual(runtime.query(ticket).result, result); assert.equal(calls, 1);
  await runtime.drain(); runtime.close();
  const reopened = await openAsrJournal({ directory: f.directory }); t.after(() => reopened.close());
  assert.deepEqual(reopened.readAll()[0].result, result);
});

test('transaction readback detects an altering trigger and rolls back instead of exposing a fabricated result', async t => {
  const f = await fixture(t), ticket = f.runtime.reserve(metadata(f.runtime.instanceId, bytes), 'alice').ticket;
  const original = f.journal.readAll()[0], database = new DatabaseSync(f.journal.path);
  database.exec("CREATE TRIGGER fictional_readback_change AFTER UPDATE ON asr_jobs BEGIN UPDATE asr_jobs SET payload='{}' WHERE ticket=NEW.ticket; END");
  code(() => f.journal.write({ ...original, updatedAt: original.updatedAt + 1 }), 'ASR_JOURNAL_INVALID');
  database.exec('DROP TRIGGER fictional_readback_change'); database.close();
  assert.deepEqual(f.journal.readAll()[0], original); assert.equal(f.runtime.query(ticket).state, 'reserved');
});

test('opening a corrupt new journal never modifies separate business bytes or authorizes a provider', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'kdl-asr-corrupt-fictional-')), business = join(directory, 'fictional-original.sqlite');
  const original = Buffer.from('fictional business bytes remain intact'); await writeFile(business, original);
  await writeFile(join(directory, '.collection-asr-jobs.sqlite'), 'not a SQLite file');
  await assert.rejects(openAsrJournal({ directory }), { code: 'ASR_JOURNAL_INVALID' }); assert.deepEqual(await readFile(business), original);
});
