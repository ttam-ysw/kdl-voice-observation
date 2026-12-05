// Verify the activated local service without submitting audio or analysis records.
import https from 'node:https';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { join, dirname } from 'node:path';
import assert from 'node:assert/strict';

const runtimePath = process.env.KDL_M027_LIVE_RUNTIME;
const runtime = JSON.parse(await readFile(runtimePath, 'utf8'));
assert.equal(runtime.pid, Number(process.env.KDL_M027_EXPECTED_PID));
assert.equal(runtime.asrEnabled, true);
assert.equal(runtime.modelCallsEnabled, true);
const directory = dirname(runtimePath);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const auth = JSON.parse(await readFile(join(directory, 'asr-authorization.json'), 'utf8'));
const receipt = JSON.parse(await readFile(join(directory, 'asr-unlimited-authorization-receipt.json'), 'utf8'));
const modelBytes = await readFile(join(directory, 'model-authorization.json'));
assert.equal(digest(modelBytes), receipt.modelAuthorizationSha256.toLowerCase());
assert.equal(auth.unlimited, true);
assert.equal(auth.maxCalls, null);
const model = JSON.parse(modelBytes);
assert.equal(model.maxCalls, 400);
assert.equal(model.maxUsd, 20);

let cookie;
function call(path, body) {
  const data = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const req = https.request(runtime.origin + path, {
      rejectUnauthorized: false, agent: false, method: data ? 'POST' : 'GET', headers: {
        origin: runtime.origin, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1',
        ...(cookie ? { cookie } : {}),
        ...(data ? { 'content-type': 'application/json', 'content-length': data.length } : {})
      }
    }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, bytes: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.setTimeout(8000, () => req.destroy(Error('TIMEOUT')));
    req.end(data);
  });
}
const ready = await call('/readyz');
assert.equal(ready.status, 200);
const token = new URLSearchParams(new URL(runtime.pairedUrl).hash.slice(1)).get('member');
const pair = await call('/m025-connect', { token });
assert.equal(pair.status, 200);
cookie = pair.headers['set-cookie'][0].split(';')[0];
const grantResponse = await call('/api/m014/connect', {
  sessionId: 'auto-preparation-check-' + randomUUID(), createdAt: new Date().toISOString()
});
assert.equal(grantResponse.status, 200);
const grant = JSON.parse(grantResponse.bytes);
assert.equal(grant.ready, true);
assert.equal(grant.remainingCalls, null);
const configResponse = await call('/api/fusion/config');
assert.equal(configResponse.status, 200);
const config = JSON.parse(configResponse.bytes);
assert.equal(config.features.autoPreparation, true);
assert.equal(config.features.recordSplit, true);
assert.equal(config.modelRoute, 'enabled');
assert.equal(config.analysisRecordLimit, 200);
assert.equal(config.maxUsd, 20);
assert.equal(config.supportedIndicators.length, 35);
const out = process.env.KDL_M027_VERIFY_EVIDENCE_OUT || 'evidence/m027-auto-preparation-20261003';
const prior = JSON.parse(await readFile(join(out, 'verification-summary.json'), 'utf8'));
const manifest = JSON.parse(await readFile('dist-m014-local/build-manifest.json', 'utf8'));
assert.equal(manifest.sha256, prior.buildSha256);
// The gateway intentionally limits open connections. Keep verification bounded.
const assets = [];
const entries = Object.entries(manifest.files);
for (let start = 0; start < entries.length; start += 8) {
  assets.push(...await Promise.all(entries.slice(start, start + 8).map(async ([name, hash]) => {
    const response = await call('/' + name);
    return { name, pass: response.status === 200 && digest(response.bytes) === hash };
  })));
}
assert(assets.every(asset => asset.pass), 'LIVE_ASSET_MISMATCH');
const externalSourceHashes = await Promise.all(prior.externalSourceHashes.map(async item => ({
  ...item, pass: digest(await readFile(item.path)) === item.sha256
})));
assert(externalSourceHashes.every(item => item.pass), 'EXTERNAL_SOURCE_CHANGED');
const report = {
  checkedAt: new Date().toISOString(), pid: runtime.pid, origin: runtime.origin,
  asrReadyStatus: ready.status, asrUnlimited: true, asrRemainingCalls: grant.remainingCalls,
  expiresAt: auth.expiresAt, retainedDispatches: (await readdir(join(directory, 'asr-dispatch'))).length,
  modelAuthorizationUnchanged: true,
  config: {
    modelRoute: config.modelRoute, features: config.features,
    supportedIndicatorCount: config.supportedIndicators.length,
    analysisRecordLimit: config.analysisRecordLimit, usedAnalysisRecords: config.usedAnalysisRecords,
    remainingAnalysisRecords: config.remainingAnalysisRecords, maxUsd: config.maxUsd,
    remainingCalls: config.remainingCalls, reservedUsd: config.reservedUsd
  },
  buildSha256: manifest.sha256, assetCount: assets.length, assets, externalSourceHashes,
  newAsrSubmissions: 0, newModelSubmissions: 0, pass: true
};
await writeFile(join(out, 'runtime-report.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ ...report, assets: undefined, externalSourceHashes: undefined }));
