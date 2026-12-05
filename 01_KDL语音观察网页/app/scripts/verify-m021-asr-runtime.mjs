import { readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { createHash } from 'node:crypto';
import { appRoot } from './files.mjs';

const runtimePath = resolve(appRoot, 'evidence/m021-asr-monitor/runtime');
const launch = JSON.parse(await readFile(resolve(runtimePath, 'asr-launch-status.json'), 'utf8'));
const ready = (await readFile(resolve(runtimePath, 'asr.stdout.log'), 'utf8')).split(/\r?\n/)
  .map(line => { try { return JSON.parse(line); } catch { return null; } }).find(line => line?.status === 'M021_ASR_READY');
if (launch.status !== 'RUNNING' || !ready || Date.parse(ready.expiresAt) <= Date.now()) throw Error('ASR_RUNTIME_NOT_READY');
const info = JSON.parse(await readFile(resolve(appRoot, 'evidence/m012-iphone-lan/certificate-info.json'), 'utf8'));
const ca = await readFile(resolve(dirname(info.configPath), 'root.crt'));
const manifest = JSON.parse(await readFile(resolve(appRoot, 'dist-m021-r8-mic-readiness-local/build-manifest.json'), 'utf8'));
if (manifest.sha256 !== ready.sha256) throw Error('BUILD_MISMATCH');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
function get(url) {
  return new Promise((done, reject) => {
    const target = new URL(url), secure = target.protocol === 'https:';
    const request = (secure ? httpsRequest : httpRequest)({ hostname: target.hostname, port: target.port, path: target.pathname,
      ...(secure ? { ca, rejectUnauthorized: true, servername: '' } : {}), agent: false }, response => {
      const chunks = [], authorized = secure ? response.socket.authorized : true;
      response.on('data', bytes => chunks.push(bytes)); response.on('error', reject);
      response.on('end', () => done({ status: response.statusCode, bytes: Buffer.concat(chunks), authorized }));
    });
    request.on('error', reject); request.setTimeout(5000, () => request.destroy(Error('timeout'))); request.end();
  });
}
const report = { checkedAt: new Date().toISOString(), launchStatus: launch.status, launcherPid: launch.pid,
  buildSha256: manifest.sha256, backendSha256: sha256(await readFile(resolve(appRoot, 'backend/m014-server.mjs'))),
  origins: [], paidCalls: 0, pairedDevices: 0, expiresAt: ready.expiresAt };
for (const link of [ready.desktop, ready.android, ready.iphone]) {
  const origin = new URL(link).origin, page = await get(origin + '/');
  if (page.status !== 200 || !page.authorized) throw Error('ENTRY_NOT_READY');
  let assets = 0;
  for (const [name, expected] of Object.entries(manifest.files)) {
    const response = await get(origin + '/' + name);
    if (response.status !== 200 || !response.authorized || sha256(response.bytes) !== expected) throw Error('ASSET_MISMATCH ' + name);
    assets++;
  }
  report.origins.push({ origin, status: page.status, assets, tlsVerified: origin.startsWith('https:') });
}
const used = (await readdir(resolve(appRoot, '.m014-private/m020-200-20-20260911/dispatch'))).length;
report.previousBatchUsedCalls = used; report.unlimited = ready.unlimited === true; report.remainingCalls = null; report.maxCostCny = ready.maxCostCny; report.usedCalls = (await readdir(resolve(appRoot, '.m014-private/m021-unlimited-20260917/dispatch'))).length; if (!report.unlimited || ready.maxCalls !== null || ready.maxCostCny !== null) throw Error('UNLIMITED_AUTHORIZATION_NOT_ACTIVE');
report.limitations = ['Static HTTP/TLS connectivity and file hashes only; no pairing or connect request, no cloud ASR submission, no phone hardware testing.'];
await writeFile(resolve(runtimePath, 'asr-running-verification.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report));
