import { execFileSync } from 'node:child_process';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asrConfiguration } from '../../config/asr.mjs';
import { decoderEnvironment } from '../../backend/asr/audio.mjs';
import { sha256, CONTRACT_VERSION } from '../../backend/asr/contract.mjs';

export const KEY = 'sk_TEST_ONLY_M013_SECRET_MARKER_0123456789';
export const TOKEN = 'M013_LOCAL_TEST_TOKEN_MARKER_0123456789';
export function config(overrides = {}) {
  return asrConfiguration({ KDL_ASR_ENABLE: '1', KDL_ASR_PROVIDER: 'aliyun',
    KDL_ASR_API_KEY: KEY, KDL_ASR_CLIENT_TOKEN: TOKEN,
    KDL_ASR_HOTWORDS_ENABLE: '0',
    KDL_ASR_FFMPEG: process.env.KDL_ASR_FFMPEG, KDL_ASR_FFPROBE: process.env.KDL_ASR_FFPROBE,
    ...overrides });
}
const cache = new Map();
export function fixture(format = 'webm', seconds = 1.2) {
  const key = `${format}/${seconds}`;
  if (cache.has(key)) return Buffer.from(cache.get(key));
  const cfg = config();
  if (!cfg.ready) throw new Error('M013 tests require configured local FFmpeg and FFprobe executables.');
  const bytes = execFileSync(cfg.ffmpeg, ['-v', 'error', '-nostdin', '-f', 'lavfi',
    '-i', 'sine=frequency=440:sample_rate=48000', '-t', String(seconds), '-ac', '1',
    ...(format === 'mp4' ? ['-c:a', 'aac', '-movflags', 'frag_keyframe+empty_moov']
      : ['-c:a', 'opus', '-strict', 'experimental']), '-f', format, 'pipe:1'],
  { encoding: null, windowsHide: true, env: decoderEnvironment(), timeout: 12000, maxBuffer: 4 * 1024 * 1024 });
  cache.set(key, bytes);
  return Buffer.from(bytes);
}
// Synthetic tone only. A regular file makes FFmpeg put moov after mdat, as iPhone M4A does.
export function trailingMp4Fixture(seconds = 1.2, totalBytes) {
  const directory = mkdtempSync(join(tmpdir(), 'm013-tone-'));
  const path = join(directory, 'tone.m4a');
  let bytes;
  try {
    execFileSync(config().ffmpeg, ['-v', 'error', '-nostdin', '-n', '-f', 'lavfi',
      '-i', 'sine=frequency=440:sample_rate=48000', '-t', String(seconds), '-ac', '1',
      '-c:a', 'aac', '-f', 'mp4', path],
    { windowsHide: true, env: decoderEnvironment(), timeout: 12000 });
    bytes = readFileSync(path);
  } finally {
    try { unlinkSync(path); } finally { rmdirSync(directory); }
  }
  if (!totalBytes) return bytes;
  let offset = 0;
  while (offset < bytes.length && bytes.toString('ascii', offset + 4, offset + 8) !== 'moov') {
    offset += bytes.readUInt32BE(offset);
  }
  if (offset >= bytes.length || totalBytes - bytes.length < 8) throw new Error('Invalid tone padding');
  const padding = Buffer.alloc(totalBytes - bytes.length);
  padding.writeUInt32BE(padding.length); padding.write('free', 4);
  // Media offsets stay intact; place only padding between existing mdat and the trailing index.
  return Buffer.concat([bytes.subarray(0, offset), padding, bytes.subarray(offset)]);
}
export function metadata(instanceId, bytes, patch = {}) {
  return { version: CONTRACT_VERSION, instanceId, sessionId: 'fictional-session',
    draftId: randomUUID(), sourceAttemptId: randomUUID(), asrJobId: randomUUID(),
    retryNumber: 0, expectedAsrGeneration: 0, sourceSha256: sha256(bytes),
    mimeType: 'audio/webm;codecs=opus', durationMs: 1200, byteLength: bytes.length,
    captureState: 'saved-valid', stopReason: 'user-release', ...patch };
}
export function request(port, path = '/health', { method = 'GET', body,
  headers = {}, auth = true } = {}) {
  return new Promise((resolve, reject) => {
    const bytes = body === undefined ? undefined : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
    const req = http.request({ hostname: '127.0.0.1', port, path, method, agent: false,
      headers: { ...(auth ? { authorization: `Bearer ${TOKEN}` } : {}),
        ...(bytes ? { 'content-type': Buffer.isBuffer(body) ? 'audio/webm;codecs=opus' : 'application/json',
          'content-length': bytes.length } : {}), ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let data; try { data = JSON.parse(text); } catch { data = null; }
        resolve({ status: res.statusCode, headers: res.headers, data, text });
      });
      res.on('error', reject);
    });
    req.setTimeout(6000, () => req.destroy(new Error('Local test request timeout')));
    req.on('error', reject); req.end(bytes);
  });
}
export async function listen(server) {
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return server.address().port;
}
export async function close(server) {
  await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
}
export const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export async function until(check, timeoutMs = 12000) {
  const start = performance.now();
  while (performance.now() - start < timeoutMs) {
    const value = await check(); if (value) return value;
    await delay(10);
  }
  throw new Error('M013 local condition did not finish');
}
