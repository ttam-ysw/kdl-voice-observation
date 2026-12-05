import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import http from 'node:http';
import { runDecoder, validateAudio, decoderEnvironment } from '../../backend/asr/audio.mjs';
import { createAsrServer } from '../../backend/asr-server.mjs';
import { ASR_LIMITS } from '../../config/asr.mjs';
import { appRoot, hash, validateManifest } from '../../scripts/files.mjs';
import { config, fixture, metadata, request, listen, close, until, KEY, TOKEN } from './helpers.mjs';

test('decoder process timeout, output cap and cancellation actually terminate child processes', async () => {
  const neverEnds = ['-e', 'process.stdin.resume(); setInterval(() => {}, 1000)'];
  await assert.rejects(runDecoder(process.execPath, neverEnds, Buffer.alloc(0), { timeoutMs: 50 }), { code: 'DECODER_TIMEOUT' });
  await assert.rejects(runDecoder(process.execPath, ['-e', 'process.stdout.write(Buffer.alloc(100000));'], Buffer.alloc(0),
    { maxOutput: 100, timeoutMs: 2000 }), { code: 'AUDIO_LIMIT' });
  const controller = new AbortController();
  const result = runDecoder(process.execPath, neverEnds, Buffer.alloc(0), { signal: controller.signal });
  controller.abort(); await assert.rejects(result, { code: 'CANCELLED' });
});
test('measured duration boundaries are conservative about codec delay/padding; interior audio decodes', async () => {
  assert.equal(ASR_LIMITS.minDurationMs, 800);
  assert.equal(ASR_LIMITS.maxDurationMs, 25000);
  // Use a separate native PCM decode as the reference. Encoder versions differ
  // in delay/padding: nominal 0.8s WebM can contain 797.5ms or exactly 800ms.
  // This reference does not call the application's decoder or use its evidence.
  function referenceDurationMs(bytes) {
    const pcm = execFileSync(config().ffmpeg, ['-v', 'error', '-nostdin', '-protocol_whitelist', 'pipe',
      '-i', 'pipe:0', '-map', '0:a:0', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', '-f', 's16le', 'pipe:1'],
    { input: bytes, encoding: null, env: decoderEnvironment(), windowsHide: true, timeout: 8000, maxBuffer: 1024 * 1024 });
    try {
      assert.equal(pcm.length % 2, 0);
      // Mono 16-bit PCM at 16 kHz has 32 bytes per millisecond.
      return pcm.length / 32;
    } finally { pcm.fill(0); }
  }
  for (const [format, mimeType] of [['webm', 'audio/webm'], ['ogg', 'audio/ogg'], ['mp4', 'audio/mp4']]) {
    for (const seconds of [0.8, 24.8, 25]) {
      const bytes = fixture(format, seconds);
      const sourceHash = hash(bytes);
      const meta = metadata('test', bytes, { mimeType, durationMs: seconds * 1000 });
      const measured = referenceDurationMs(bytes);
      if (measured < 800 || measured > 25000) {
        await assert.rejects(validateAudio(bytes, meta, config()), { code: 'AUDIO_DURATION_INVALID' });
        assert.equal(hash(bytes), sourceHash);
        continue;
      }
      const audio = await validateAudio(bytes, meta, config());
      assert.equal(audio.evidence.measuredDurationMs, measured, `${format}/${seconds} must use decoded samples`);
      assert.ok(audio.evidence.measuredDurationMs >= 800 && audio.evidence.measuredDurationMs <= 25000);
      audio.bytes.fill(0);
      assert.equal(hash(bytes), sourceHash);
    }
  }
  // Keep both rejection boundaries covered even when the installed encoder
  // produces exact in-range samples for the nominal 0.8s and 25s fixtures.
  for (const seconds of [0.7, 25.05]) {
    const bytes = fixture('webm', seconds);
    const measured = referenceDurationMs(bytes);
    assert.ok(seconds < 0.8 ? measured < 800 : measured > 25000);
    const sourceHash = hash(bytes);
    await assert.rejects(validateAudio(bytes, metadata('test', bytes,
      { mimeType: 'audio/webm', durationMs: seconds * 1000 }), config()), { code: 'AUDIO_DURATION_INVALID' });
    assert.equal(hash(bytes), sourceHash);
  }
});
test('slow body has an absolute deadline; only two incomplete uploads are buffered', async (t) => {
  const runtime = createAsrServer({ configuration: config(), port: 0,
    dependencies: { transcribe: async () => { assert.fail('No upstream call is allowed in the slow-body test'); } } });
  const port = await listen(runtime.server);
  const pending = [];
  t.after(async () => { for (const item of pending) item.destroy(); await close(runtime.server); });
  const bytes = fixture();
  const tickets = [];
  for (let i = 0; i < 3; i++) {
    const response = await request(port, '/api/v1/asr/jobs', { method: 'POST', body: metadata(runtime.manager.instanceId, bytes) });
    tickets.push(response.data.job.ticket);
  }
  const replies = [];
  for (const ticket of tickets.slice(0, 2)) {
    const req = http.request({ hostname: '127.0.0.1', port, path: `/api/v1/asr/jobs/${ticket}/audio`, method: 'PUT',
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'audio/webm;codecs=opus', 'content-length': bytes.length } },
    (res) => { res.resume(); res.once('end', () => replies.push(res.statusCode)); });
    req.on('error', () => {}); pending.push(req); req.write(bytes.subarray(0, 20));
  }
  await until(() => pending.every((req) => req.socket?.bytesWritten > 0));
  // Allow the server to process both headers before the third admission attempt.
  await new Promise((resolve) => setTimeout(resolve, 30));
  const busy = await request(port, `/api/v1/asr/jobs/${tickets[2]}/audio`, { method: 'PUT', body: bytes });
  assert.equal(busy.status, 429);
  await until(() => replies.length === 2, ASR_LIMITS.bodyTimeoutMs + 2000);
  assert.deepEqual(replies, [408, 408]);
  assert.equal(runtime.manager.stats().active, 0);
  assert.equal(runtime.manager.query(tickets[0]).state, 'reserved');
});
test('CLI starts real M013 health with calls disabled and never prints environment secrets', async (t) => {
  const allocation = http.createServer(); const port = await listen(allocation); await close(allocation);
  const child = spawn(process.execPath, ['backend/local-server.mjs', '--asr', '--port', String(port)], {
    cwd: appRoot, env: { ...decoderEnvironment(), KDL_ASR_ENABLE: '0', KDL_ASR_API_KEY: KEY, KDL_ASR_CLIENT_TOKEN: TOKEN },
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = ''; let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  t.after(async () => {
    if (child.exitCode === null) {
      const ended = new Promise((resolve) => child.once('exit', resolve)); child.kill(); await ended;
    }
  });
  const health = await until(async () => { try { return await request(port); } catch { return false; } });
  assert.equal(health.data.goal, 'M013'); assert.equal(health.data.ready, false);
  assert.equal(health.data.code, 'ASR_DISABLED');
  assert.ok(![stdout, stderr, health.text].some((text) => text.includes(KEY) || text.includes(TOKEN)));
  assert.match(stdout, /M013 ASR status/);
  assert.equal(stderr, '');
});
// dist and dist-local are rebuilt from current sources by the build suites.
// Only the archived accepted snapshot has a permanent historical fingerprint.
test('archived accepted M012 snapshot and every asset remain byte-identical; backend/secrets are absent', async () => {
  for (const [directory, expected] of [
    ['revisions/m012-ui-accepted/dist', '4df80122c5b89723e9af54f4437ab6c8ecd7f50f00aa5051ea06338f888b50f4'],
  ]) {
    const root = resolve(appRoot, directory);
    const manifest = validateManifest(JSON.parse(await readFile(resolve(root, 'build-manifest.json'), 'utf8')));
    assert.equal(manifest.sha256, expected);
    for (const [name, digest] of Object.entries(manifest.files)) {
      assert.ok(!/backend\/|config\/|\.env/.test(name));
      const bytes = await readFile(resolve(root, name));
      assert.equal(hash(bytes), digest);
      assert.ok(!bytes.includes(Buffer.from(KEY)) && !bytes.includes(Buffer.from(TOKEN)));
    }
  }
});
