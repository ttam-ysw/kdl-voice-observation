import { readFile, writeFile, stat } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { asrConfiguration, ASR_LIMITS } from '../config/asr.mjs';
import { validateAudio } from '../backend/asr/audio.mjs';
import { sha256 } from '../backend/asr/contract.mjs';
import { startAsrServer } from '../backend/asr-server.mjs';
import { claimRun } from './run-m013-pilot.mjs';

const folder = new URL('../.m013-private/format-pilot-20260909/', import.meta.url);
const pins = [
  ['format-01', '41bf765a4a2d8fcb79c37d0a05f4c7fda41ef34f425f6e8c6f61c589677dfdc5', 'audio/mp4'],
  ['format-02', 'afe79694572404017d92deb63895dedbe09f836a94b5da0b907af9f0eac74ccd', 'audio/webm;codecs=opus'],
  ['format-03', '109d99159cfd451663caf1d0d027e3229066ee67c240a00ed734f95401db7e11', 'audio/ogg;codecs=opus'],
];
export const FORMAT_BATCH_HASH = sha256(JSON.stringify(pins));
const budget = Object.freeze({ maximumRequests: 3, maximumSeconds: 20,
  maximumCny: 0.01, estimatedMaximumCny: 0.0044, priceChecked: '2026-09-09' });

// Authorization file is created only after the user approves this exact additional batch.
export async function requireFormatAuthorization(root = folder) {
  let auth;
  try { auth = JSON.parse(await readFile(new URL('authorization.json', root), 'utf8')); }
  catch { throw Error('FORMAT_AUTHORIZATION_REQUIRED'); }
  if (auth.approved !== true || auth.batchHash !== FORMAT_BATCH_HASH
    || auth.maximumRequests !== 3 || auth.maximumSeconds !== 20 || auth.maximumCny !== 0.01
    || auth.region !== 'cn-beijing' || auth.automaticRetry !== false) throw Error('FORMAT_AUTHORIZATION_REQUIRED');
}

export async function formatPilot({ live = false, dependencies, runFolder = folder } = {}) {
  if (live && dependencies) throw Error('INVALID_MODE');
  if (live) await requireFormatAuthorization();
  const m = JSON.parse(await readFile(new URL('manifest.json', folder), 'utf8'));
  if (m.samples.length !== 3) throw Error('PILOT_LIMIT');
  // Decoders use the same reviewed private manifest runtime as the first pilot.
  const configuration = asrConfiguration({ ...(live ? process.env : {
    KDL_ASR_API_KEY: 'offline-format-key-00000000000',
    KDL_ASR_CLIENT_TOKEN: 'offline-format-token-000000000000000000',
  }), KDL_ASR_ENABLE: '1', KDL_ASR_PROVIDER: 'aliyun', KDL_ASR_AUDIO_MODE: 'direct',
    KDL_ASR_FFMPEG: m.configuration.ffmpeg, KDL_ASR_FFPROBE: m.configuration.ffprobe });
  if (live) { delete process.env.KDL_ASR_API_KEY; delete process.env.KDL_ASR_CLIENT_TOKEN; }
  if (!configuration.ready) return { status: configuration.code, submitted: 0 };
  const buffers = [];
  let runtime;
  try {
    const checked = [];
    for (const [i, sample] of m.samples.entries()) {
      const [id, digest, type] = pins[i];
      if (sample.id !== id || sample.sourceSha256 !== digest || sample.mimeType !== type
        || (await stat(sample.path)).size > ASR_LIMITS.audioBytes) throw Error('PILOT_LIMIT');
      const bytes = await readFile(sample.path); buffers.push(bytes);
      const audio = await validateAudio(bytes, sample, configuration);
      checked.push(audio.evidence); audio.bytes.fill(0);
    }
    const measuredSeconds = checked.reduce((sum, a) => sum + a.measuredDurationMs / 1000, 0);
    if (!Number.isFinite(measuredSeconds) || measuredSeconds > budget.maximumSeconds) throw Error('PILOT_LIMIT');
    if (!live && !dependencies) return { status: 'FORMAT_LOCAL_READY', measuredSeconds, ...budget, upstreamRequests: 0 };
    runtime = await startAsrServer({ port: 0, configuration, dependencies });
    const base = `http://127.0.0.1:${runtime.server.address().port}`;
    async function request(path, method = 'GET', body, type) {
      const response = await fetch(base + path, { method, redirect: 'error', signal: AbortSignal.timeout(12000),
        headers: { authorization: `Bearer ${configuration.clientToken}`,
          ...(body ? { 'content-type': type, 'content-length': String(body.length) } : {}) }, body });
      const value = await response.json();
      if (!response.ok || !value.ok) throw Error('LOCAL_REQUEST_FAILED');
      return value;
    }
    const health = await request('/health');
    await claimRun(new URL('started.json', runFolder));
    const results = [];
    for (const [i, sample] of m.samples.entries()) {
      const metadata = { version: 'kdl.asr.v1', instanceId: health.instanceId,
        sessionId: 'm013-format-pilot-20260909', draftId: sample.id, sourceAttemptId: sample.id,
        asrJobId: sample.id, retryNumber: 0, expectedAsrGeneration: 0,
        sourceSha256: sample.sourceSha256, mimeType: sample.mimeType, durationMs: sample.durationMs,
        byteLength: sample.byteLength, captureState: 'saved-valid', stopReason: 'user-release' };
      const { job } = await request('/api/v1/asr/jobs', 'POST', Buffer.from(JSON.stringify(metadata)), 'application/json');
      await writeFile(new URL(`${sample.id}-dispatch.json`, runFolder), JSON.stringify({ id: sample.id, sha256: sample.sourceSha256 }), { flag: 'wx', flush: true });
      await request(`/api/v1/asr/jobs/${job.ticket}/audio`, 'PUT', buffers[i], sample.mimeType);
      let final;
      const deadline = Date.now() + 55000;
      do {
        final = (await request(`/api/v1/asr/jobs/${job.ticket}`)).job;
        if (['succeeded', 'failed', 'cancelled'].includes(final.state)) break;
        if (Date.now() > deadline) throw Error('PILOT_TIMEOUT');
        await delay(250);
      } while (true);
      results.push({ sample: sample.id, originalSha256: sample.originalSha256,
        preparation: sample.preparation, job: final });
      await writeFile(new URL('results.json', runFolder), JSON.stringify({ live, batchHash: FORMAT_BATCH_HASH, budget, measuredSeconds, results }, null, 2), { flush: true });
      console.log(`${sample.id}: ${final.state}${final.error ? ' ' + final.error.code : ''}`);
      if (final.state !== 'succeeded') break;
    }
    return { status: results.length === 3 && results.every(r => r.job.state === 'succeeded') ? 'FORMAT_PILOT_COMPLETED' : 'FORMAT_PILOT_STOPPED', submitted: results.length };
  } finally {
    for (const bytes of buffers) bytes.fill(0);
    if (runtime) { runtime.manager.close(); runtime.server.closeAllConnections(); await new Promise(resolve => runtime.server.close(resolve)); }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = process.argv[2];
  if (process.argv.length > 3 || (arg && !['--dry-run', '--run-authorized'].includes(arg))) {
    console.log('INVALID_MODE'); process.exitCode = 1;
  } else {
    try { console.log(JSON.stringify(await formatPilot({ live: arg === '--run-authorized' }))); }
    catch (error) {
      console.log(error.message === 'FORMAT_AUTHORIZATION_REQUIRED' ? error.message
        : error.code === 'EEXIST' ? 'FORMAT_ALREADY_STARTED_NO_RETRY' : 'FORMAT_STOPPED_NO_RETRY');
      process.exitCode = 1;
    }
  }
}
