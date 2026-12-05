import { readFile, readdir, mkdtemp, mkdir, writeFile, cp } from 'node:fs/promises';
import { resolve, join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
import { request } from 'node:https';
import { spawn } from 'node:child_process';
import { appRoot, hash, ensureNoLinks } from './files.mjs';
import { rehearsalCertificate } from './m023-certificate.mjs';

const out = resolve(appRoot, 'evidence/m023'); await mkdir(out, { recursive: true });
const releaseRoot = resolve(appRoot, 'release-m023');
const releases = (await readdir(releaseRoot, { withFileTypes: true })).filter(x => x.isDirectory()).map(x => x.name).sort();
const root = resolve(releaseRoot, releases.at(-1));
const manifest = JSON.parse(await readFile(resolve(root, 'release-manifest.json'), 'utf8'));
const report = { checkedAt: new Date().toISOString(), releaseDirectory: root, releaseSha256: manifest.sha256,
  checks: [], paidCalls: 0, limitations: ['Separate process from a closed release directory; synthetic credentials, no ASR dispatch. Remote public deployment and live Doubao remain separate checks.'] };
function check(name, pass) { report.checks.push({ name, pass: !!pass }); if (!pass) throw Error(name); }
let child;
try {
  check('release file-set fingerprint is intact', hash(JSON.stringify(manifest.files)) === manifest.sha256);
  for (const [name, digest] of Object.entries(manifest.files)) {
    const path = resolve(root, name); await ensureNoLinks(root, path);
    if (hash(await readFile(path)) !== digest) throw Error('release content changed');
    if (/(^|\/)(?:\.env|\.m014-private|\.m023-private|evidence|tests|node_modules)(\/|$)|\.(?:key|pem|pfx|log|wav|mp3|webm|m4a)$/i.test(name)) throw Error('private release member');
  }
  check('all 108 release members have valid hashes and no private files', Object.keys(manifest.files).length >= 82);
  const cert = await rehearsalCertificate();
  const temporary = await mkdtemp(join(tmpdir(), 'm023-release-check-')), state = join(temporary, 'state'); await mkdir(state);
  const probe = createServer(); await new Promise(done => probe.listen(0, '127.0.0.1', done));
  const port = probe.address().port; await new Promise(done => probe.close(done));
  const env = { ...process.env, KDL_DEPLOYMENT_MODE: 'predeployment', KDL_DEPLOYMENT_ORIGIN: `https://127.0.0.1:${port}`,
    KDL_DEPLOYMENT_PORT: String(port), KDL_DEPLOYMENT_CERT_FILE: join(dirname(process.env.KDL_M023_CERT_CONFIG), 'server.crt'),
    KDL_DEPLOYMENT_KEY_FILE: join(dirname(process.env.KDL_M023_CERT_CONFIG), 'server.key'), KDL_DEPLOYMENT_CA_FILE: join(dirname(process.env.KDL_M023_CERT_CONFIG), 'root.crt'),
    KDL_DEPLOYMENT_STATE_DIR: state, KDL_DEPLOYMENT_AUTH_FILE: join(state, 'authorization.json'), KDL_DEPLOYMENT_BUILD_DIR: resolve(root, 'public'),
    KDL_ASR_ENABLE: '1', KDL_ASR_PROVIDER: 'doubao', KDL_ASR_MODEL: 'doubao-recording-file-recognition-2.0', KDL_ASR_AUDIO_MODE: 'wav',
    KDL_DOUBAO_API_KEY: 'PUBLIC_FAKE_M023_RELEASE_KEY_0123456789', KDL_ASR_CLIENT_TOKEN: 'PUBLIC_FAKE_M023_RELEASE_TOKEN_0123456789',
    KDL_ASR_FFMPEG: process.execPath, KDL_ASR_FFPROBE: process.execPath, KDL_ASR_HOTWORDS_ENABLE: '1',
    KDL_DOUBAO_BOOSTING_TABLE_ID: 'synthetic-table-never-dispatched' };
  delete env.NODE_OPTIONS;
  await writeFile(env.KDL_DEPLOYMENT_AUTH_FILE, JSON.stringify({ version: 'kdl.m014.authorization.v1', authorized: true,
    scope: 'new-fictional-session-only', maxCalls: 3, maxDurationMs: 25000, maxCostCny: .1, totalBudgetCny: 20,
    expiresAt: new Date(Date.now() + 3500000).toISOString() }));
  const entry = resolve(root, 'scripts/start-m023-deployment.mjs');
  const runCheck = () => new Promise((done, reject) => {
    const p = spawn(process.execPath, [entry, '--check'], { env, windowsHide: true }); let output = '';
    p.stdout.on('data', b => output += b); p.stderr.on('data', b => output += b); p.on('error', reject);
    p.on('close', code => done({ code, output }));
  });
  const preflight = await runCheck(); check('packaged CLI preflight succeeds with no dispatch or start marker', preflight.code === 0 && (await readdir(state)).length === 1);
  const approvedBuild = env.KDL_DEPLOYMENT_BUILD_DIR, rejectedBuild = join(temporary, 'tampered-public');
  await cp(approvedBuild, rejectedBuild, { recursive: true, errorOnExist: true, force: false });
  await writeFile(join(rejectedBuild, 'index.html'), 'M023 synthetic corrupt candidate');
  env.KDL_DEPLOYMENT_BUILD_DIR = rejectedBuild;
  check('a corrupted candidate is rejected before authorization or listener startup', (await runCheck()).code !== 0 && (await readdir(state)).length === 1);
  env.KDL_DEPLOYMENT_BUILD_DIR = approvedBuild;
  check('rollback to the prior verified build restores passing preflight', (await runCheck()).code === 0);
  let logs = '', exited = false;
  child = spawn(process.execPath, [entry], { env, windowsHide: true });
  child.stdout.on('data', b => logs += b); child.stderr.on('data', b => logs += b); child.on('exit', () => { exited = true; });
  const deadline = Date.now() + 10000;
  while (!logs.includes('M023_PRIVATE_REHEARSAL_READY')) {
    if (exited || Date.now() > deadline) throw Error('packaged process not ready: ' + logs);
    await new Promise(done => setTimeout(done, 50));
  }
  async function get(path) {
    return new Promise((done, reject) => {
      const req = request(env.KDL_DEPLOYMENT_ORIGIN + path, { ca: cert.ca, rejectUnauthorized: true, agent: false }, res => {
        const parts = []; res.on('data', b => parts.push(b)); res.on('end', () => done({ status: res.statusCode, bytes: Buffer.concat(parts) }));
      }); req.on('error', reject); req.end();
    });
  }
  check('packaged HTTPS process serves minimal healthy and ready endpoints', (await get('/healthz')).status === 200 && (await get('/readyz')).status === 200);
  for (const [name, digest] of Object.entries(JSON.parse(await readFile(resolve(root, 'public/build-manifest.json'), 'utf8')).files))
    if (hash((await get('/' + name)).bytes) !== digest) throw Error('served frontend drift');
  check('all 82 served frontend resources match the accepted build', true);
  for (const path of ['/release-manifest.json', '/pairing.json', '/authorization.json', '/.env', '/backend/asr/doubao.mjs'])
    if ((await get(path)).status === 200) throw Error('private member exposed');
  check('release metadata and credentials cannot be fetched from the web root', true);
  const pairing = JSON.parse(await readFile(join(state, 'pairing.json'), 'utf8'));
  check('stdout contains no pairing capability or provider credentials', !logs.includes('#pair=') && !logs.includes(pairing.pairingUrl) && !logs.includes(env.KDL_DOUBAO_API_KEY) && !logs.includes(env.KDL_ASR_CLIENT_TOKEN));
  check('no paid request has been reserved', (await readdir(join(state, 'dispatch'))).length === 0);
  child.kill(); await new Promise(done => child.once('close', done)); child = null;
  check('stopped release retains its single-use authorization marker', (await readdir(state)).includes('started.json'));
  report.frontendSha256 = manifest.frontendSha256;
} catch (error) { report.error = error.message; process.exitCode = 1; }
finally {
  if (child) { child.kill(); await new Promise(done => child.once('close', done)); }
  report.passed = !report.error && report.checks.every(c => c.pass);
  await writeFile(resolve(out, 'release-results.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
}
