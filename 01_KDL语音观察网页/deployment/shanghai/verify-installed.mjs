import { mkdtemp, writeFile, readdir } from 'node:fs/promises';
import { createServer } from 'node:net';
import { request } from 'node:https';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const release = process.argv[2];
if (!/^\/opt\/kdl-observe\/releases\/m024-[A-Za-z0-9-]+$/.test(release)) throw Error('RELEASE_PATH_INVALID');
const { startProduction } = await import(pathToFileURL(release + '/scripts/start-m024-production.mjs'));
const state = await mkdtemp('/var/lib/kdl/state/install-check-'), now = Date.now();
await writeFile(state + '/authorization.json', JSON.stringify({ version: 'kdl.m024.authorization.v1', authorized: true,
  batchId: randomUUID(), scope: 'fictional-deployment-validation', maxCalls: 3, maxDurationMs: 25000,
  issuedAt: new Date(now - 1000).toISOString(), expiresAt: new Date(now + 3600000).toISOString() }), { mode: 0o600 });
const probe = createServer(); await new Promise(done => probe.listen(0, '127.0.0.1', done));
const port = probe.address().port; await new Promise(done => probe.close(done));
const env = { KDL_DEPLOYMENT_MODE: 'controlled-production', KDL_DEPLOYMENT_ORIGIN: 'https://kdl-observe.cn',
  KDL_DEPLOYMENT_PORT: String(port), KDL_DEPLOYMENT_STATE_DIR: state, KDL_DEPLOYMENT_AUTH_FILE: state + '/authorization.json',
  KDL_DEPLOYMENT_BUILD_DIR: release + '/public', KDL_DEPLOYMENT_CERT_FILE: '/etc/kdl-observe/tls/fullchain.pem',
  KDL_DEPLOYMENT_KEY_FILE: '/etc/kdl-observe/tls/privkey.pem', KDL_ASR_ENABLE: '1', KDL_ASR_PROVIDER: 'doubao',
  KDL_ASR_AUDIO_MODE: 'wav', KDL_ASR_FFMPEG: '/usr/bin/ffmpeg', KDL_ASR_FFPROBE: '/usr/bin/ffprobe',
  KDL_ASR_CLIENT_TOKEN: 'PUBLIC_FAKE_M024_INSTALL_CLIENT_0123456789', KDL_DOUBAO_API_KEY: 'PUBLIC_FAKE_M024_INSTALL_KEY_0123456789',
  KDL_DOUBAO_BOOSTING_TABLE_ID: 'd1d5d621-84ca-4eaa-a1ad-b3a632f88eb3' };
const report = { checkedAt: new Date().toISOString(), node: process.version, uid: process.getuid(), checks: [], cloudCalls: 0,
  limitations: ['Actual Shanghai packaged service, non-root permissions and public certificate; synthetic credentials and no ASR submission.'] };
const check = (name, pass) => { report.checks.push({ name, pass: !!pass }); if (!pass) throw Error('INSTALL_CHECK_FAILED'); };
function get(path, headers = {}) {
  return new Promise((done, reject) => {
    const req = request({ hostname: '127.0.0.1', port, servername: 'kdl-observe.cn', path,
      rejectUnauthorized: true, agent: false, headers: { host: 'kdl-observe.cn', ...headers } }, res => {
      const chunks = []; res.on('data', b => chunks.push(b)); res.on('end', () => done({ status: res.statusCode, text: Buffer.concat(chunks).toString(), headers: res.headers }));
    }); req.on('error', reject); req.end();
  });
}
let started;
try {
  const before = await readdir(state), preflight = await startProduction(env, { check: true });
  check('preflight validates installed configuration without state mutation', JSON.stringify(before) === JSON.stringify(await readdir(state)));
  check('service runs as non-root', process.getuid() !== 0);
  started = await startProduction(env);
  check('TLS chain and kdl-observe.cn hostname validate with standard trust', (await get('/healthz')).status === 200);
  check('accepted frontend fingerprint is served', (await get('/local-transcription.html')).headers['x-kdl-build-sha256'] === preflight.buildSha256);
  for (const path of ['/service.env', '/pairing-secret.json', '/backend/m024-authorization.mjs'])
    check(path + ' is inaccessible', (await get(path)).status !== 200);
  check('forwarding headers cannot alter trust', (await get('/healthz', { 'x-forwarded-host': 'other.invalid' })).status === 400);
  const instance = started.runtime.inner.manager.instanceId;
  await started.reloadCertificate(); check('certificate reload preserves the active gateway instance', instance === started.runtime.inner.manager.instanceId && (await get('/healthz')).status === 200);
  const pairing = started.runtime.pairingUrl, expiry = started.runtime.expiresAt;
  await started.runtime.stop(); started = await startProduction(env);
  check('packaged restart retains private pairing and original expiry', started.runtime.pairingUrl === pairing && started.runtime.expiresAt === expiry);
  check('no cloud dispatch slots were consumed', (await readdir(state + '/dispatch')).length === 0);
  report.passed = true;
} catch (error) { report.passed = false; report.error = /^[A-Z0-9_]+$/.test(error.message) ? error.message : 'INSTALL_CHECK_FAILED'; process.exitCode = 1; }
finally { await started?.runtime.stop(); console.log(JSON.stringify(report)); }
