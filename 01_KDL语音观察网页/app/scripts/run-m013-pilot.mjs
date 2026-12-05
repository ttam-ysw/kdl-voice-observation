import { readFile, writeFile, open } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { asrConfiguration } from '../config/asr.mjs';
import { validateAudio } from '../backend/asr/audio.mjs';
import { sha256 } from '../backend/asr/contract.mjs';
import { startAsrServer } from '../backend/asr-server.mjs';

const folder = new URL('../.m013-private/pilot-20260909/', import.meta.url);
const hashes = [
  'bafd5ae896280c64e00d7c8f433ba174b9255373805ca553d6e080cd4736b30a',
  '7929b779737bab4d121b9139dd8f0111dda588d9ba742199080013c9b23a1b62',
  '19ba5dc0626e98d945ff3f1273600e42ced7356575ffcee99672741aa3421934',
];
// Fixed three-file authorization, reviewed 2026-09-09; never a general batch uploader.
export function checkBudget(samples) {
  const seconds = samples.reduce((sum, s) => sum + s.audioEvidence.measuredDurationMs / 1000, 0);
  if (samples.length !== 3 || !Number.isFinite(seconds) || seconds <= 0 || seconds > 20
    || samples.some((s, i) => s.sourceSha256 !== hashes[i])) throw Error('PILOT_LIMIT');
  return { seconds, maximumRequests: 3, maximumCny: 20, estimatedCny: 0.0044 };
}

export async function claimRun(url) {
  // Persistent exclusive marker: crash, timeout and relaunch must never silently resubmit.
  const handle = await open(url, 'wx');
  try { await handle.writeFile(JSON.stringify({ startedAt: new Date().toISOString(), automaticRetry: false })); await handle.sync(); }
  finally { await handle.close(); }
}

export async function pilot({ live = false, dependencies, runFolder = folder } = {}) {
  if (live && dependencies) throw Error('INVALID_MODE');
  const manifest = JSON.parse(await readFile(new URL('manifest.json', folder), 'utf8'));
  const buffers = [];
  let runtime;
  try {
    for (const [i, sample] of manifest.samples.entries()) {
      if (sample.file !== `sample-0${i + 1}.m4a`) throw Error('PILOT_LIMIT');
      const bytes = await readFile(new URL(sample.file, folder)); buffers.push(bytes);
      if (sha256(bytes) !== hashes[i]) throw Error('HASH_MISMATCH');
      const audio = await validateAudio(bytes, sample, manifest.configuration);
      sample.audioEvidence = audio.evidence; audio.bytes.fill(0);
    }
    const budget = checkBudget(manifest.samples);
    if (!live && !dependencies) return { status: 'PILOT_LOCAL_READY', ...budget, upstreamRequests: 0 };
    const configuration = asrConfiguration(live ? { ...process.env, KDL_ASR_ENABLE: '1',
      KDL_ASR_PROVIDER: 'aliyun', KDL_ASR_AUDIO_MODE: 'direct' }
      : { KDL_ASR_ENABLE: '1', KDL_ASR_PROVIDER: 'aliyun', KDL_ASR_API_KEY: 'offline-pilot-key-000000000000',
        KDL_ASR_CLIENT_TOKEN: 'offline-pilot-token-000000000000000000',
        KDL_ASR_FFMPEG: manifest.configuration.ffmpeg, KDL_ASR_FFPROBE: manifest.configuration.ffprobe });
    delete process.env.KDL_ASR_API_KEY; delete process.env.KDL_ASR_CLIENT_TOKEN;
    if (!configuration.ready) return { status: configuration.code, upstreamRequests: 0 };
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
    for (const [i, sample] of manifest.samples.entries()) {
      const metadata = { version: 'kdl.asr.v1', instanceId: health.instanceId,
        sessionId: 'm013-pilot-20260909', draftId: sample.id, sourceAttemptId: sample.id,
        asrJobId: sample.id, retryNumber: 0, expectedAsrGeneration: 0,
        sourceSha256: sample.sourceSha256, mimeType: sample.mimeType, durationMs: sample.durationMs,
        byteLength: sample.byteLength, captureState: 'saved-valid', stopReason: 'user-release' };
      const { job } = await request('/api/v1/asr/jobs', 'POST', Buffer.from(JSON.stringify(metadata)), 'application/json');
      // Persist dispatch intent BEFORE any audio submission. Never remove this file automatically.
      await writeFile(new URL(`${sample.id}-dispatch.json`, runFolder), JSON.stringify({ id: sample.id, sourceSha256: sample.sourceSha256 }), { flag: 'wx' });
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
        preparation: 'local lossless AAC remux, metadata removed, faststart; original preserved', job: final });
      await writeFile(new URL('results.json', runFolder), JSON.stringify({ live, budget, results }, null, 2));
      console.log(`${sample.id}: ${final.state}${final.error ? ' ' + final.error.code : ''}`);
      if (final.state !== 'succeeded') break;
    }
    return { status: results.length === 3 && results.every(r => r.job.state === 'succeeded') ? 'PILOT_COMPLETED' : 'PILOT_STOPPED', submitted: results.length };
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
    try { console.log(JSON.stringify(await pilot({ live: arg === '--run-authorized' }))); }
    catch (error) {
      // Do not print arbitrary errors: they may contain request or credential data.
      console.log(error.code === 'EEXIST' ? 'PILOT_ALREADY_STARTED_NO_RETRY' : 'PILOT_STOPPED_NO_RETRY'); process.exitCode = 1;
    }
  }
}
