import { readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { createHash } from 'node:crypto';
import { appRoot } from './files.mjs';

const runtimePath = resolve(appRoot, 'evidence/m021-r8-mic-readiness/runtime');
const launch={status:'RUNNING',pid:null};
const ready={desktop:'http://127.0.0.1:4210/',android:'https://192.168.1.24:4211/',iphone:'https://192.168.1.24:4211/'};
const info = JSON.parse(await readFile(resolve(appRoot, 'evidence/m012-iphone-lan/certificate-info.json'), 'utf8'));
const ca = await readFile(resolve(dirname(info.configPath), 'root.crt'));
const manifest = JSON.parse(await readFile(resolve(appRoot, 'dist-m021-r8-mic-readiness-local/build-manifest.json'), 'utf8'));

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
for (const link of [ready.desktop, ready.android]) {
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
report.previousBatchUsedCalls = used; report.unlimited = true; report.remainingCalls = null; report.usedCalls = (await readdir(resolve(appRoot, '.m014-private/m021-unlimited-20260917/dispatch'))).length;
report.limitations = ['Static HTTP/TLS connectivity and file hashes only; no pairing or connect request, no cloud ASR submission, no phone hardware testing.'];
await writeFile(resolve(runtimePath, 'local-running-verification.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report));
