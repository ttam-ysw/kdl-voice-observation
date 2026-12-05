import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { createHash } from 'node:crypto';
import { appRoot } from './files.mjs';

const info = JSON.parse(await readFile(resolve(appRoot, 'evidence/m012-iphone-lan/certificate-info.json'), 'utf8'));
const ca = await readFile(resolve(dirname(info.configPath), 'root.crt'));
const manifest = JSON.parse(await readFile(resolve(appRoot, 'dist-m021-r6-local/build-manifest.json'), 'utf8'));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const get = url => new Promise((done, reject) => {
  const target = new URL(url), secure = target.protocol === 'https:';
  const request = (secure ? httpsRequest : httpRequest)({ hostname: target.hostname, port: target.port, path: target.pathname,
    ...(secure ? { ca, rejectUnauthorized: true, servername: '' } : {}), agent: false }, response => {
    const chunks = [], authorized = secure ? response.socket.authorized : true;
    response.on('data', bytes => chunks.push(bytes));
    response.on('end', () => done({ status: response.statusCode, bytes: Buffer.concat(chunks), authorized }));
  });
  request.on('error', reject); request.setTimeout(5000, () => request.destroy(Error('timeout'))); request.end();
});
const report = { checkedAt: new Date().toISOString(), buildSha256: manifest.sha256, origins: [], checks: [], paidCalls: 0 };
for (const origin of ['http://127.0.0.1:4210', `https://${info.address}:4211`]) {
  let count = 0;
  for (const [name, sha] of Object.entries(manifest.files)) {
    const response = await get(origin + '/' + name);
    if (response.status !== 200 || !response.authorized || hash(response.bytes) !== sha) throw Error('asset mismatch ' + name);
    count++;
  }
  report.origins.push({ origin, assets: count, tlsVerified: origin.startsWith('https:') });
}
const setupOrigin = `http://${info.address}:4212`;
const setup = await get(setupOrigin + '/'), cert = await get(setupOrigin + '/kdl-lan-test-root.cer'), profile = await get(setupOrigin + '/kdl-lan-test.mobileconfig');
if (setup.status !== 200 || !setup.bytes.toString().includes('Go') || cert.status !== 200 || hash(cert.bytes).toUpperCase() !== info.fingerprintSha256 || !profile.bytes.toString().includes(info.name)) throw Error('setup mismatch');
report.checks.push('setup updated for Go preparation', 'certificate identity and iPhone profile agree', 'TLS chain, validity and IP verified without bypass');
for (const [directory, sha] of [
  ['dist-m021-r6', 'fa82a8966ead56f4dc040b208aaa5a4ba7e34a515515ec0a2e68818712f36a86'],
  ['dist-m021', 'fa9de9ee8813eba8b3cd07d25ccf7d9448221f53819e7930429ebda47af0f63b'],
  ['dist-m021-local', 'ffbf85535c43e885bcbdc72c75dacad6663a3e4944c9e081a85202d2a45907dd'],
]) {
  const previous = JSON.parse(await readFile(resolve(appRoot, directory, 'build-manifest.json'), 'utf8'));
  if (previous.sha256 !== sha) throw Error('prior snapshot changed ' + directory);
  for (const [name, expected] of Object.entries(previous.files)) if (hash(await readFile(resolve(appRoot, directory, name))) !== expected) throw Error('prior asset changed ' + name);
  report.checks.push(directory + ' snapshot unchanged');
}
report.certificate = { name: info.name, expiresAt: info.expiresAt, fingerprintSha256: info.fingerprintSha256 };
report.limitations = ['Host-PC connectivity verification; phone Wi-Fi access and certificate installation require device testing.'];
await writeFile(resolve(appRoot, 'evidence/m021-r6-real/runtime-verification.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report));
