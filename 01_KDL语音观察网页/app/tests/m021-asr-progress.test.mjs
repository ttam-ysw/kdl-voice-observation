import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProgressLog } from '../backend/asr/progress-log.mjs';
import { createJobManager } from '../backend/asr/jobs.mjs';
import { createM014Server } from '../backend/m014-server.mjs';
import { AsrError } from '../backend/asr/contract.mjs';
import { ASR_LIMITS } from '../config/asr.mjs';
import { formatProgress } from '../scripts/watch-m021-asr.mjs';
import { config, metadata, until, request, listen, close, KEY, TOKEN } from './m013/helpers.mjs';

const bytes = Buffer.alloc(32, 7);
test('monitor appends across runs and flushed events render without transcripts or capabilities', async () => {
  const path = join(await mkdtemp(join(tmpdir(), 'kdl-monitor-')), 'events.jsonl');
  for (let i = 0; i < 2; i++) {
    const log = createProgressLog(path);
    log.observer('iPhone入口')({ sequence: 1, stage: 'reserved', elapsedMs: 0, inputDurationMs: 1250, inputBytes: 512, timings: {}, outputCharacters: null });
    await log.close();
  }
  const events = (await readFile(path, 'utf8')).trim().split('\n').map(JSON.parse);
  assert.equal(events.length, 4); assert.notEqual(events[0].run, events[2].run);
  assert.match(formatProgress(events[1]), /输入录音 1.250s/);
  assert.match(formatProgress(events[1]), /任务#1/);
});
test('monotonic stage timings, Unicode count and safe metrics preserve original result and deduplication', async t => {
  const events = []; let clock = 0, calls = 0;
  const result = { text: ' 蓝3😀。\n', usageDurationSeconds: 1.2, providerRequestId: 'private-provider-id' };
  const manager = createJobManager({ configuration: config(), now: () => clock, onProgress: e => events.push(e),
    validateAudio: async () => { clock = 70; return { bytes: Buffer.from(bytes), evidence: { measuredDurationMs: 1190 } }; },
    transcribe: async () => { calls++; clock = 120; return result; } });
  t.after(() => manager.close());
  const input = metadata(manager.instanceId, bytes), job = manager.reserve(input);
  manager.reserve(input); clock = 10; manager.uploadStarted(job.ticket); clock = 30; manager.submit(job.ticket, bytes);
  await until(() => manager.query(job.ticket).state === 'succeeded'); manager.submit(job.ticket, bytes);
  assert.equal(calls, 1); assert.deepEqual(events.map(e => e.stage), ['reserved','uploading','queued','validating','validating','processing','succeeded']);
  const last = events.at(-1);
  assert.deepEqual(last.timings, { reserved: 10, uploading: 20, queued: 0, validating: 40, processing: 50 });
  assert.equal(last.elapsedMs, 120); assert.equal(last.outputCharacters, 4); assert.equal(last.measuredDurationMs, 1190);
  assert.equal(manager.query(job.ticket).result.text, result.text);
  for (const secret of [result.text.trim(), result.providerRequestId, KEY, TOKEN, input.sessionId, input.sourceSha256, job.ticket]) assert.ok(!JSON.stringify(events).includes(secret));
  const display = formatProgress({ kind: 'asr-progress', at: new Date().toISOString(), entry: '测试', ...last });
  assert.match(display, /输出 4字/); assert.match(display, /云端往返 0.050s/); assert.match(display, /解码实测 1.190s/);
});

test('queued cancellation and late provider completion never report success; queue time remains separate', async t => {
  const events = []; let clock = 0, complete;
  const manager = createJobManager({ configuration: config(), now: () => clock, onProgress: e => events.push(e), limits: { ...ASR_LIMITS, concurrency: 1 },
    validateAudio: async () => ({ bytes: Buffer.from(bytes), evidence: {} }),
    transcribe: () => new Promise(resolve => { complete = resolve; }) });
  t.after(() => manager.close());
  const first = manager.reserve(metadata(manager.instanceId, bytes)); manager.submit(first.ticket, bytes);
  await until(() => !!complete); clock = 20;
  const second = manager.reserve(metadata(manager.instanceId, bytes)); manager.submit(second.ticket, bytes);
  clock = 80; manager.cancel(second.ticket); manager.cancel(first.ticket); complete({ text: '迟到结果' });
  await until(() => manager.stats().active === 0);
  assert.ok(!events.some(e => e.stage === 'succeeded'));
  assert.equal(events.find(e => e.sequence === 2 && e.stage === 'cancelled').timings.queued, 60);
});

test('provider failure is classified without message leakage and broken observer cannot fail ASR', async t => {
  for (const broken of [false, true]) {
    const events = [];
    const manager = createJobManager({ configuration: config(), onProgress: e => { if (broken) throw Error('display broken'); events.push(e); },
      validateAudio: async () => ({ bytes: Buffer.from(bytes), evidence: {} }),
      transcribe: async () => { if (!broken) throw new AsrError('UPSTREAM_TIMEOUT', 'unknown'); return { text: '正常结果' }; } });
    t.after(() => manager.close());
    const job = manager.reserve(metadata(manager.instanceId, bytes)); manager.submit(job.ticket, bytes);
    await until(() => ['succeeded','failed'].includes(manager.query(job.ticket).state));
    assert.equal(manager.query(job.ticket).state, broken ? 'succeeded' : 'failed');
    if (!broken) { assert.equal(events.at(-1).code, 'UPSTREAM_TIMEOUT'); assert.equal(events.at(-1).outputCharacters, null); }
  }
});

test('actual HTTP upload emits receive stages and failed hash allows same-job retry without cloud duplication', async () => {
  const events = []; let calls = 0;
  const runtime = createM014Server({ configuration: { ...config(), ready: true }, assets: new Map(), manifest: { sha256: 'test' },
    authorization: { enabled: true, sessionCreatedAfter: 0, remaining: () => 20, allow() {} },
    dependencies: { onProgress: e => events.push(e), validateAudio: async () => ({ bytes: Buffer.from(bytes), evidence: {} }),
      transcribe: async () => { calls++; return { text: '测试成功。' }; } } });
  const port = await listen(runtime.server), headers = { origin: `http://127.0.0.1:${port}`, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1' };
  try {
    const connect = await request(port, '/api/m014/connect', { auth: false, method: 'POST', headers, body: { sessionId: 'fictional-session', createdAt: new Date().toISOString() } });
    assert.equal(connect.data.ready, true);
    headers.cookie = connect.headers['set-cookie'][0].split(';')[0]; headers['x-kdl-page'] = connect.data.pageNonce;
    const reserved = await request(port, '/api/v1/asr/jobs', { auth: false, method: 'POST', headers, body: metadata(runtime.manager.instanceId, bytes) });
    const ticket = reserved.data.job.ticket, path = `/api/v1/asr/jobs/${ticket}/audio`;
    assert.equal((await request(port, path, { auth: false, method: 'PUT', headers, body: Buffer.alloc(32, 8) })).status, 422);
    assert.equal(events.at(-1).stage, 'upload-failed'); assert.equal(events.at(-1).code, 'HASH_MISMATCH');
    assert.equal((await request(port, path, { auth: false, method: 'PUT', headers, body: bytes })).status, 202);
    await until(() => runtime.manager.query(ticket).state === 'succeeded');
    assert.equal(calls, 1); assert.equal(events.filter(e => e.stage === 'uploading').length, 2); assert.equal(events.at(-1).outputCharacters, 5);
  } finally { await close(runtime.server); }
});
