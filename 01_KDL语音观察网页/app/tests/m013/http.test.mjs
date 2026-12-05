import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { randomUUID } from 'node:crypto';
import { createAsrServer } from '../../backend/asr-server.mjs';
import { createAliyunProvider } from '../../backend/asr/aliyun.mjs';
import { config, fixture, trailingMp4Fixture, metadata, request, listen, close, until, delay, KEY, TOKEN } from './helpers.mjs';

async function setup(t, { configuration = config(), handler, timeoutMs = 2000 } = {}) {
  const received = [];
  const upstream = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      received.push({ headers: req.headers, payload: JSON.parse(Buffer.concat(chunks)) });
      if (handler) handler(req, res);
      else {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ request_id: `fake-${received.length}`, output: {
          text: '  黄三没有传球，不对，是蓝三没有传球。\n', sentence: { sentence_end: true } }, usage: { duration: 1.2 } }));
      }
    });
  });
  const upstreamPort = await listen(upstream);
  const transcribe = createAliyunProvider(configuration, { timeoutMs,
    request: (url, options, callback) => http.request(`http://127.0.0.1:${upstreamPort}${url.pathname}`, options, callback) });
  const runtime = createAsrServer({ port: 0, configuration, dependencies: { transcribe } });
  const port = await listen(runtime.server);
  t.after(async () => { await close(runtime.server); await close(upstream); });
  return { ...runtime, port, received };
}
async function reserve(runtime, bytes, patch = {}) {
  const input = metadata(runtime.manager.instanceId, bytes, patch);
  const result = await request(runtime.port, '/api/v1/asr/jobs', { method: 'POST', body: input });
  assert.equal(result.status, 201, result.text);
  return { input, ticket: result.data.job.ticket };
}
const jobPath = (ticket) => `/api/v1/asr/jobs/${ticket}`;
async function resultOf(runtime, ticket) {
  return until(async () => {
    const response = await request(runtime.port, jobPath(ticket));
    assert.equal(response.status, 200, response.text);
    return ['succeeded', 'failed', 'cancelled'].includes(response.data.job.state) ? response.data.job : false;
  });
}

test('real loopback proxy + real decoder + independent HTTP upstream; formats and exact identity result', async (t) => {
  const runtime = await setup(t);
  const health = await request(runtime.port, '/health', { auth: false });
  assert.equal(health.data.ready, true);
  assert.equal(health.data.goal, 'M013');
  assert.equal(runtime.server.address().address, '127.0.0.1');
  for (const [format, mimeType] of [['webm', 'audio/webm;codecs=opus'], ['ogg', 'audio/ogg;codecs=opus'],
    ['mp4', 'audio/mp4'], ['mp4', 'audio/x-m4a']]) {
    const bytes = fixture(format);
    const { input, ticket } = await reserve(runtime, bytes, { mimeType, expectedAsrGeneration: 3, retryNumber: 2 });
    const duplicate = await request(runtime.port, '/api/v1/asr/jobs', { method: 'POST', body: input });
    assert.equal(duplicate.data.job.ticket, ticket);
    const uploads = await Promise.all([1, 2].map(() => request(runtime.port, `${jobPath(ticket)}/audio`,
      { method: 'PUT', body: bytes, headers: { 'content-type': mimeType } })));
    assert.ok(uploads.every((upload) => upload.status === 202));
    const result = await resultOf(runtime, ticket);
    assert.equal(result.state, 'succeeded');
    assert.equal(result.sourceSha256, input.sourceSha256);
    assert.equal(result.expectedAsrGeneration, 3);
    assert.equal(result.sourceAttemptId, input.sourceAttemptId);
    assert.equal(result.asrJobId, input.asrJobId);
    assert.equal(result.result.text, '  黄三没有传球，不对，是蓝三没有传球。\n');
    assert.equal(result.audio.converted, false);
    const last = runtime.received.at(-1);
    assert.equal(last.headers.authorization, `Bearer ${KEY}`);
    assert.equal(last.payload.parameters.format, format);
    assert.equal(last.payload.input.messages[0].content[0].input_audio.data.split(',')[1], bytes.toString('base64'));
    assert.ok(!JSON.stringify(result).includes(KEY));
    assert.ok(!JSON.stringify(last.payload).includes(input.draftId));
  }
  assert.equal(runtime.received.length, 4);
});
test('real proxy uses only a derived WAV when configured; source bytes/hash remain unchanged', async (t) => {
  const runtime = await setup(t, { configuration: config({ KDL_ASR_AUDIO_MODE: 'wav' }) });
  const bytes = fixture('mp4');
  const { input, ticket } = await reserve(runtime, bytes, { mimeType: 'audio/mp4' });
  await request(runtime.port, `${jobPath(ticket)}/audio`, { method: 'PUT', body: bytes, headers: { 'content-type': 'audio/mp4' } });
  const result = await resultOf(runtime, ticket);
  assert.equal(result.state, 'succeeded');
  assert.equal(result.sourceSha256, input.sourceSha256);
  assert.equal(result.audio.converted, true);
  assert.notEqual(result.audio.uploadSha256, input.sourceSha256);
  assert.equal(runtime.received[0].payload.parameters.format, 'wav');
});
test('original trailing-index M4A reaches the upstream unchanged, with its original identity', async (t) => {
  const runtime = await setup(t);
  const bytes = trailingMp4Fixture();
  const { input, ticket } = await reserve(runtime, bytes, { mimeType: 'audio/mp4' });
  await request(runtime.port, `${jobPath(ticket)}/audio`, { method: 'PUT', body: bytes, headers: { 'content-type': 'audio/mp4' } });
  const result = await resultOf(runtime, ticket);
  assert.equal(result.state, 'succeeded');
  assert.equal(result.sourceSha256, input.sourceSha256);
  assert.equal(result.audio.uploadSha256, input.sourceSha256);
  assert.equal(result.audio.converted, false);
  assert.equal(runtime.received.length, 1);
  assert.equal(runtime.received[0].payload.input.messages[0].content[0].input_audio.data.split(',')[1], bytes.toString('base64'));
});
test('configuration, authentication, host/origin, body limits and invalid metadata reject before upstream', async (t) => {
  const bytes = fixture();
  for (const [overrides, code] of [[{ KDL_ASR_ENABLE: '0' }, 'ASR_DISABLED'],
    [{ KDL_ASR_API_KEY: '' }, 'CREDENTIALS_NOT_READY'], [{ KDL_ASR_REGION: 'us-east-1' }, 'CONFIGURATION_INVALID'],
    [{ KDL_ASR_FFMPEG: '' }, 'DECODER_NOT_READY']]) {
    const runtime = await setup(t, { configuration: config(overrides) });
    const response = await request(runtime.port, '/api/v1/asr/jobs', { method: 'POST', body: {} });
    assert.equal(response.data.error.code, code);
    assert.equal((await request(runtime.port)).data.ready, false);
    assert.equal(runtime.received.length, 0);
  }
  const runtime = await setup(t);
  const input = metadata(runtime.manager.instanceId, bytes);
  for (const [options, status] of [
    [{ auth: false }, 401], [{ headers: { authorization: `Bearer ${KEY}` } }, 401],
    [{ headers: { host: 'evil.example' } }, 403], [{ headers: { origin: 'null' } }, 403],
    [{ headers: { origin: 'http://127.0.0.1:4183' } }, 403],
    [{ headers: { 'content-length': '9000000' } }, 413],
    [{ headers: { 'content-type': 'text/plain' } }, 415],
    [{ headers: { 'content-encoding': 'gzip' } }, 400],
    [{ body: { ...input, sourceUrl: 'https://example.com' } }, 400],
    [{ body: { ...input, stopReason: 'max-duration' } }, 400],
    [{ body: { ...input, instanceId: randomUUID() } }, 409],
  ]) {
    const response = await request(runtime.port, '/api/v1/asr/jobs', { method: 'POST', body: input, ...options });
    assert.equal(response.status, status, response.text);
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.equal(response.headers['access-control-allow-origin'], undefined);
    assert.ok(!response.text.includes(KEY));
  }
  assert.equal(runtime.received.length, 0);
  assert.equal(runtime.manager.stats().retainedJobs, 0);
});
test('duplicate headers and metadata keys, URL credential/query, chunked body and unknown tickets rejected', async (t) => {
  const runtime = await setup(t);
  const bytes = fixture();
  const input = metadata(runtime.manager.instanceId, bytes);
  const duplicated = Buffer.from(JSON.stringify(input).replace('{', '{"version":"evil",'));
  const response = await request(runtime.port, '/api/v1/asr/jobs', { method: 'POST', body: duplicated,
    headers: { 'content-type': 'application/json' } });
  assert.equal(response.data.error.code, 'INVALID_JSON');
  assert.equal((await request(runtime.port, '/health?token=x')).status, 400);
  assert.equal((await request(runtime.port, jobPath(randomUUID()))).status, 410);
  const raw = await new Promise((resolve, reject) => {
    const socket = net.connect(runtime.port, '127.0.0.1');
    let text = '';
    socket.on('data', (chunk) => { text += chunk; });
    socket.on('end', () => resolve(text)); socket.on('error', reject);
    socket.once('connect', () => socket.end(`GET /health HTTP/1.1\r\nHost: 127.0.0.1:${runtime.port}\r\nOrigin: http://127.0.0.1:${runtime.port}\r\nOrigin: http://evil.example\r\nConnection: close\r\n\r\n`));
  });
  assert.match(raw, /^HTTP\/1.1 400/);
  const chunked = await request(runtime.port, '/api/v1/asr/jobs', { method: 'POST', headers: {
    'transfer-encoding': 'chunked', 'content-type': 'application/json' } });
  assert.equal(chunked.status, 400);
  assert.equal(runtime.received.length, 0);
});
test('corrupt audio and changed hash never reach upstream; reservation cannot change source', async (t) => {
  const runtime = await setup(t);
  const bytes = fixture();
  const { input, ticket } = await reserve(runtime, bytes);
  const changed = Buffer.from(bytes); changed[30] ^= 1;
  const response = await request(runtime.port, `${jobPath(ticket)}/audio`, { method: 'PUT', body: changed });
  assert.equal(response.data.error.code, 'HASH_MISMATCH');
  assert.equal(runtime.manager.query(ticket).state, 'reserved');
  const conflict = await request(runtime.port, '/api/v1/asr/jobs', { method: 'POST', body: { ...input, durationMs: 1300 } });
  assert.equal(conflict.status, 409);
  const corrupt = Buffer.alloc(128);
  const second = await reserve(runtime, corrupt);
  await request(runtime.port, `${jobPath(second.ticket)}/audio`, { method: 'PUT', body: corrupt });
  assert.equal((await resultOf(runtime, second.ticket)).state, 'failed');
  assert.equal(runtime.received.length, 0);
});
test('partly uploaded request disconnects without upstream call; same reservation can be queried', async (t) => {
  const runtime = await setup(t);
  const bytes = fixture();
  const { ticket } = await reserve(runtime, bytes);
  await new Promise((resolve) => {
    const req = http.request({ hostname: '127.0.0.1', port: runtime.port, path: `${jobPath(ticket)}/audio`, method: 'PUT',
      headers: { authorization: `Bearer ${TOKEN}`, 'content-length': bytes.length, 'content-type': 'audio/webm;codecs=opus' } });
    req.on('error', () => {});
    req.once('close', resolve); req.write(bytes.subarray(0, 50));
    setTimeout(() => req.destroy(), 20);
  });
  await delay(20);
  assert.equal((await request(runtime.port, jobPath(ticket))).data.job.state, 'reserved');
  assert.equal(runtime.received.length, 0);
});
test('accepted request outlives caller connection; explicit cancellation discards later result', async (t) => {
  let upstreamResponse;
  const runtime = await setup(t, { handler: (_req, res) => { upstreamResponse = res; } });
  const bytes = fixture();
  const { ticket } = await reserve(runtime, bytes);
  // Each helper request closes its connection. Acceptance must not cancel the ASR work.
  assert.equal((await request(runtime.port, `${jobPath(ticket)}/audio`, { method: 'PUT', body: bytes })).status, 202);
  await until(() => upstreamResponse);
  assert.equal((await request(runtime.port, jobPath(ticket))).data.job.state, 'processing');
  const cancelled = await request(runtime.port, jobPath(ticket), { method: 'DELETE' });
  assert.equal(cancelled.data.job.state, 'cancelled');
  assert.equal(cancelled.data.job.outcome, 'unknown');
  upstreamResponse.end(JSON.stringify({ request_id: 'late', output: { text: '迟到结果' } }));
  await delay(30);
  assert.equal((await request(runtime.port, jobPath(ticket))).data.job.result, undefined);
  assert.equal(runtime.received.length, 1);
});
test('real HTTP error status is queryable, sanitized and never silently retried', async (t) => {
  const runtime = await setup(t, { handler: (_req, res) => {
    res.writeHead(429, { 'content-type': 'application/json' }); res.end(JSON.stringify({ key: KEY, raw: 'secret audio text' }));
  } });
  const bytes = fixture(); const { ticket } = await reserve(runtime, bytes);
  await request(runtime.port, `${jobPath(ticket)}/audio`, { method: 'PUT', body: bytes });
  const result = await resultOf(runtime, ticket);
  assert.equal(result.error.code, 'UPSTREAM_RATE_LIMIT');
  assert.equal(result.result, undefined);
  assert.equal(result.automaticRetry, false);
  assert.ok(!JSON.stringify(result).includes(KEY));
  assert.ok(!JSON.stringify(result).includes('secret audio text'));
  await request(runtime.port, `${jobPath(ticket)}/audio`, { method: 'PUT', body: bytes });
  assert.equal(runtime.received.length, 1);
});
