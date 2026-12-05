// Local-network integration for fictional classroom data. Providers require explicit configuration.
import { spawn } from 'node:child_process';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createTcpServer, connect as connectTcp } from 'node:net';
import { createServer as probeServer } from 'node:net';
import { readFile, writeFile, mkdir, mkdtemp } from 'node:fs/promises';
import { X509Certificate, randomBytes } from 'node:crypto';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createTeamServer } from '../backend/m025-server.mjs';
import { changeMember, openMembers } from '../backend/m025-members.mjs';
import { lanBoundary, allowedPeer, certificateProfile } from './serve-iphone-lan.mjs';
import { buildM014Local, localAssets } from './m014-local.mjs';
import { watchM027Assets } from './m027-live-assets.mjs';
import { asrConfiguration } from '../config/asr.mjs';
import { openM027ServiceAuthorization } from '../backend/m027-service-authorization.mjs';

const configPath = process.env.KDL_M027_LAN_CERT_CONFIG;
const python = process.env.KDL_FUSION_TEST_PYTHON;
const analysisRoot = process.env.KDL_FUSION_ANALYSIS_ROOT;
const testDeps = process.env.KDL_FUSION_TEST_DEPS;
if (![configPath, python, analysisRoot, testDeps].every(Boolean))
  throw Error('M027_LAN_REHEARSAL_CONFIG_REQUIRED');
const info = JSON.parse(await readFile(configPath, 'utf8'));
const boundary = lanBoundary(info.address);
if (info.rootSigningKeyRetained !== false) throw Error('M027_LAN_CERT_INVALID');
const certRoot = dirname(resolve(configPath));
const key = await readFile(join(certRoot, 'server.key'));
const certificate = await readFile(join(certRoot, 'server.crt'));
const rootBytes = await readFile(join(certRoot, 'root.crt'));
const leaf = new X509Certificate(certificate), root = new X509Certificate(rootBytes);
if (!root.ca || leaf.ca || !leaf.checkIP(boundary.address) || !leaf.verify(root.publicKey)
  || !leaf.checkIssued(root) || Date.now() >= Date.parse(leaf.validTo)) throw Error('M027_LAN_CERT_INVALID');
const httpsPort = Number(process.env.KDL_M027_LAN_PORT || 4287), setupPort = Number(process.env.KDL_M027_SETUP_PORT || 4288);
if (![httpsPort, setupPort].every(p => Number.isInteger(p) && p >= 1024 && p <= 65535) || httpsPort === setupPort)
  throw Error('M027_LAN_PORT_INVALID');
const origin = `https://${boundary.address}:${httpsPort}`;
const resume = process.env.KDL_M027_REHEARSAL_RESUME
  ? JSON.parse(await readFile(process.env.KDL_M027_REHEARSAL_RESUME, 'utf8')) : null;
const base = resume ? resolve(resume.stateDirectory) : await mkdtemp(join(tmpdir(), 'kdl-m027-lan-fictional-'));
const signingPath = join(base, 'fusion-gateway.key');
const signing = resume ? Buffer.from((await readFile(signingPath, 'utf8')).trim(), 'hex') : randomBytes(32);
if (signing.length !== 32) throw Error('M027_RESUME_KEY_INVALID');
if (!resume) await writeFile(signingPath, signing.toString('hex') + '\n', { mode: 0o600 });
await mkdir(join(base, 'analysis-data'), { recursive: true });
const member = resume ? { token: new URLSearchParams(new URL(resume.pairedUrl).hash.slice(1)).get('member') }
  : changeMember(base, 'create', 'fictional-teacher');
if (openMembers(base).authenticate(member.token) !== 'fictional-teacher') throw Error('M027_RESUME_MEMBER_INVALID');
const analysisPort = await new Promise((done, fail) => {
  const probe = probeServer(); probe.once('error', fail);
  probe.listen(0, '127.0.0.1', () => { const port = probe.address().port;
    probe.close(() => done(port)); });
});
const configuration = asrConfiguration(process.env.KDL_M027_ASR_AUTH_FILE ? process.env : {});
const authorization = openM027ServiceAuthorization(process.env.KDL_M027_ASR_AUTH_FILE);
delete process.env.KDL_DOUBAO_API_KEY; delete process.env.KDL_ASR_API_KEY;
const worker = spawn(python, ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1',
  '--port', String(analysisPort), '--no-access-log'], {
  cwd: analysisRoot, windowsHide: true, stdio: 'ignore',
  env: { ...process.env, PYTHONPATH: testDeps,
    KDL_DATA_DIR: join(base, 'analysis-data'), KDL_FUSION_GATEWAY_KEY_FILE: signingPath,
    KDL_PUBLIC_URL: `http://127.0.0.1:${analysisPort}` },
});
delete process.env.KDL_FUSION_DEEPSEEK_KEY; delete process.env.KDL_FUSION_JEV_KEY;
for (let attempt = 0; attempt < 80; attempt++) {
  if (worker.exitCode !== null) throw Error('M027_ANALYSIS_EXITED');
  try { if ((await fetch(`http://127.0.0.1:${analysisPort}/`,
    { signal: AbortSignal.timeout(250) })).ok) break; }
  catch {}
  if (attempt === 79) throw Error('M027_ANALYSIS_NOT_READY');
  await new Promise(done => setTimeout(done, 100));
}
await buildM014Local({ teamEntry: true, fusionEntry: true });
const { assets, manifest } = await localAssets();
const stopAssetReload = watchM027Assets({ assets, manifest });
const team = await createTeamServer({ certificate: { key,
  cert: Buffer.concat([certificate, Buffer.from('\n'), rootBytes]) },
  assets, manifest, configuration, authorization, members: openMembers(base),
  origin, entryPath: '/fusion-live.html', fusionBackend: { host: '127.0.0.1', port: analysisPort, key: signing } });
const proxy = createTcpServer(socket => {
  if (!allowedPeer(socket.remoteAddress, boundary)) { socket.destroy(); return; }
  const upstream = connectTcp(team.server.address().port, '127.0.0.1');
  socket.setTimeout(60000, () => socket.destroy());
  upstream.setTimeout(60000, () => upstream.destroy());
  socket.on('error', () => upstream.destroy());
  upstream.on('error', () => socket.destroy());
  socket.pipe(upstream).pipe(socket);
});
const setup = createHttpServer((req, res) => {
  const send = (status, content, type) => { res.writeHead(status,
    { 'content-type': type, 'content-length': content.length,
      'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }); res.end(content); };
  if (!allowedPeer(req.socket.remoteAddress, boundary)
    || req.headers.host !== `${boundary.address}:${setupPort}`) {
    send(403, Buffer.alloc(0), 'text/plain'); return;
  }
  if (req.method !== 'GET') { send(405, Buffer.alloc(0), 'text/plain'); return; }
  if (req.url === '/root.cer') { send(200, root.raw, 'application/x-x509-ca-cert'); return; }
  if (req.url === '/iphone.mobileconfig') {
    send(200, certificateProfile(root, info.name), 'application/x-apple-aspen-config'); return;
  }
  if (req.url !== '/') { send(404, Buffer.alloc(0), 'text/plain'); return; }
  const page = Buffer.from(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>KDL 本机测试证书</title><body style="font:18px system-ui;max-width:40rem;margin:2rem auto;padding:1rem"><h1>KDL 局域网测试证书</h1><p>仅用于本机虚构课堂试点。安装并信任测试根证书后，请使用 Codex 给你的单独 HTTPS 配对链接。真实课堂资料不要输入这个试点。</p><p><a href="/iphone.mobileconfig">iPhone 测试描述文件</a></p><p><a href="/root.cer">Android 测试根证书</a></p><p>证书指纹：${root.fingerprint256}</p></body></html>`);
  send(200, page, 'text/html; charset=utf-8');
});
await new Promise((done, fail) => { proxy.once('error', fail);
  proxy.listen(httpsPort, boundary.address, done); });
await new Promise((done, fail) => { setup.once('error', fail);
  setup.listen(setupPort, boundary.address, done); });
const stop = async () => {
  stopAssetReload();
  await Promise.all([
    new Promise(done => proxy.close(done)),
    new Promise(done => setup.close(done)),
    team.stop(),
  ]);
  worker.kill();
};
for (const name of ['SIGINT', 'SIGTERM']) process.once(name, () => { void stop().then(() => process.exit(0)); });
console.log(JSON.stringify({ setupUrl: `http://${boundary.address}:${setupPort}/`,
  pairedUrl: `${origin}/m027-connect.html#member=${member.token}`, origin, certificateFingerprint: root.fingerprint256,
  fictionalOnly: true, modelCallsEnabled: !!process.env.KDL_FUSION_LIVE_AUTH_FILE,
  asrEnabled: configuration.ready && authorization.enabled, stateDirectory: base, pid: process.pid }));
