// Operational verification only: no audio, observation records, model calls,
// process restarts, or credentials in the report.
import https from 'node:https';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';

const runtimePath = process.env.KDL_M027_LIVE_RUNTIME;
const runtime = JSON.parse(await readFile(runtimePath, 'utf8'));
const directory = dirname(runtimePath), output = process.env.KDL_M028_VERIFY_OUTPUT || 'evidence/m028-simple-guidance-20261004';
const ca = process.env.KDL_M028_TLS_CA ? await readFile(process.env.KDL_M028_TLS_CA) : undefined;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
let cookie;
async function call(path, body) {
  const bytes = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const req = https.request(runtime.origin + path, { ca, rejectUnauthorized: true, agent: false,
      method: bytes ? 'POST' : 'GET', headers: { origin: runtime.origin, 'sec-fetch-site': 'same-origin',
        'x-kdl-request': '1', ...(cookie ? { cookie } : {}),
        ...(bytes ? { 'content-type': 'application/json', 'content-length': bytes.length } : {}) } }, res => {
      const chunks = []; res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, bytes: Buffer.concat(chunks) }));
    });
    req.on('error', reject); req.setTimeout(5000, () => req.destroy(Error('LOCAL_TIMEOUT'))); req.end(bytes);
  });
}
const asrBytes = await readFile(join(directory, 'asr-authorization.json'));
const modelBytes = await readFile(join(directory, 'model-authorization.json'));
const asr = JSON.parse(asrBytes), model = JSON.parse(modelBytes);
assert(asr.unlimited === true && asr.maxCalls === null);
assert(model.maxCalls === 400 && model.maxUsd === 20);
assert(Date.parse(asr.expiresAt) > Date.now() && model.expiresAt * 1000 > Date.now());
const readiness = await call('/readyz'); assert.equal(readiness.status, 200);
const token = new URLSearchParams(new URL(runtime.pairedUrl).hash.slice(1)).get('member');
const pair = await call('/m025-connect', { token }); assert.equal(pair.status, 200);
cookie = pair.headers['set-cookie'][0].split(';')[0];
const configResponse = await call('/api/fusion/config'); assert.equal(configResponse.status, 200);
const config = JSON.parse(configResponse.bytes); assert.equal(config.modelRoute, 'enabled');
const grantResponse = await call('/api/m014/connect', { sessionId: 'guidance-readiness-' + randomUUID(), createdAt: new Date().toISOString() });
assert.equal(grantResponse.status, 200); const grant = JSON.parse(grantResponse.bytes);
assert(grant.ready && grant.remainingCalls === null);
const report = { checkedAt: new Date().toISOString(), pid: runtime.pid, origin: runtime.origin,
  asrReady: grant.ready, asrUnlimited: true, expiresAt: asr.expiresAt,
  asrAuthorizationHash: hash(asrBytes), modelAuthorizationHash: hash(modelBytes),
  modelRoute: config.modelRoute, analysisRecordLimit: config.analysisRecordLimit,
  usedAnalysisRecords: config.usedAnalysisRecords, remainingAnalysisRecords: config.remainingAnalysisRecords,
  maxUsd: config.maxUsd, reservedUsd: config.reservedUsd, newAsrSubmissions: 0, newModelSubmissions: 0 };
if (!process.argv.includes('--before')) {
  const before = JSON.parse(await readFile(join(output, 'runtime-before.json')));
  assert.equal(runtime.pid, before.pid);
  assert.equal(report.asrAuthorizationHash, before.asrAuthorizationHash);
  assert.equal(report.modelAuthorizationHash, before.modelAuthorizationHash);
  const manifest = JSON.parse(await readFile('dist-m014-local/build-manifest.json'));
  const browser = JSON.parse(await readFile(join(output, 'browser-report.json')));
  assert(browser.pass); assert.equal(manifest.sha256, browser.buildSha256);
  const assets = [];
  const entries = Object.entries(manifest.files);
  for (let offset = 0; offset < entries.length; offset += 6) assets.push(...await Promise.all(entries.slice(offset, offset + 6).map(async ([name, sha]) => {
    const response = await call('/' + name); return { name, pass: response.status === 200 && hash(response.bytes) === sha };
  })));
  assert(assets.every(a => a.pass), 'LIVE_ASSET_MISMATCH');
  Object.assign(report, { buildSha256: manifest.sha256, assets, assetCount: assets.length,
    sameProcess: true, authorizationUnchanged: true });
}
report.pass = true;
await writeFile(join(output, process.argv.includes('--before') ? 'runtime-before.json' : 'runtime-report.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ pass: true, pid: report.pid, assetCount: report.assetCount,
  asrReady: report.asrReady, modelRoute: report.modelRoute, remainingAnalysisRecords: report.remainingAnalysisRecords }));
