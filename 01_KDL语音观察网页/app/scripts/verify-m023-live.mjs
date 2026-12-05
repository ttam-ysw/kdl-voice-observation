import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, mkdtemp, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
import { appRoot } from './files.mjs';
import { startDeployment } from './start-m023-deployment.mjs';
import { rehearsalCertificate } from './m023-certificate.mjs';
import { deploymentConfiguration } from '../config/deployment.mjs';

// Invoked only by the local key-entry launcher. Captures an explicitly generated
// fictional speech fixture; never opens a microphone or an existing browser profile.
const out = resolve(appRoot, 'evidence/m023/live'); await mkdir(out, { recursive: true });
const report = { checkedAt: new Date().toISOString(), provider: 'doubao', checks: [],
  environment: 'DESKTOP_CHROME_SYNTHETIC_SPEECH_REAL_DOUBAO', errors: [],
  limitations: ['Generated fictional Chinese speech via Chrome virtual microphone. Actual local HTTPS, MediaRecorder, decoder, remote Doubao, IndexedDB and exports; not phone hardware or accuracy benchmark.'] };
let context, runtime;
const check = (name, pass) => { report.checks.push({ name, pass: !!pass }); if (!pass) throw Error(name); };
try {
  if (!process.env.KDL_M023_SYNTHETIC_WAV || !process.env.KDL_M023_PRIVATE_DIR) throw Error('M023_FIXTURE_REQUIRED');
  const speech = resolve(process.env.KDL_M023_SYNTHETIC_WAV), state = resolve(process.env.KDL_M023_PRIVATE_DIR);
  const certificate = await rehearsalCertificate();
  const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
  const probe = createServer(); await new Promise(done => probe.listen(0, '127.0.0.1', done));
  const port = probe.address().port; await new Promise(done => probe.close(done));
  const env = { ...process.env, KDL_DEPLOYMENT_MODE: 'predeployment', KDL_DEPLOYMENT_ORIGIN: `https://127.0.0.1:${port}`,
    KDL_DEPLOYMENT_PORT: String(port), KDL_DEPLOYMENT_STATE_DIR: state, KDL_DEPLOYMENT_AUTH_FILE: join(state, 'authorization.json') };
  for (const name of ['KDL_DOUBAO_API_KEY', 'KDL_ASR_API_KEY', 'KDL_ASR_CLIENT_TOKEN']) delete process.env[name];
  await writeFile(env.KDL_DEPLOYMENT_AUTH_FILE, JSON.stringify({ version: 'kdl.m014.authorization.v1', authorized: true,
    scope: 'new-fictional-session-only', maxCalls: 3, maxDurationMs: 25000, maxCostCny: .1, totalBudgetCny: 20,
    expiresAt: new Date(Date.now() + 3500000).toISOString() }), { flag: 'wx', mode: 0o600 });
  const config = deploymentConfiguration(env);
  check('real decoder paths and Doubao hotword configuration are ready', config.asr.ready && config.asr.provider === 'doubao' && config.asr.hotwords.enabled);
  const started = await startDeployment(env); runtime = started.runtime;
  for (const name of ['KDL_DOUBAO_API_KEY', 'KDL_ASR_API_KEY', 'KDL_ASR_CLIENT_TOKEN']) delete env[name];
  report.buildSha256 = started.buildSha256;
  const spki = createHash('sha256').update(certificate.leaf.publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
  const profile = await mkdtemp(join(tmpdir(), 'm023-live-synthetic-'));
  context = await chromium.launchPersistentContext(profile, { headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    viewport: { width: 430, height: 932 }, permissions: ['microphone'], acceptDownloads: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${speech}`,
      `--ignore-certificate-errors-spki-list=${spki}`, '--disable-background-networking'] });
  await context.route('**/*', route => route.request().url().startsWith(runtime.origin + '/') || route.request().url().startsWith('blob:') ? route.continue() : route.abort());
  const page = await context.newPage(); page.setDefaultTimeout(45000); const by = id => page.getByTestId(id);
  page.on('pageerror', () => report.errors.push('BROWSER_PAGE_ERROR'));
  await page.goto(runtime.pairingUrl); await by('observer-input').fill('M023合成语音演练'); await by('target-input').fill('虚构红1蓝2'); await by('start-button').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="recorder"]')?.dataset.phase === 'ready' && document.querySelector('[data-testid="page-viewport"]')?.dataset.transition !== 'running');
  const box = await by('record-button').boundingBox(); await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
  await page.waitForFunction(() => document.querySelector('[data-testid="recorder"]')?.dataset.phase === 'recording');
  await page.waitForTimeout(10000); await page.mouse.up();
  await page.waitForFunction(() => document.querySelectorAll('[data-record-id]:not([data-pending-id])').length === 1, null, { timeout: 60000 });
  const snapshot = () => page.evaluate(async () => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs'); const store = await openObservationStore();
    try { const id = (await store.listSessionIds())[0], data = await store.read(id), hashes = {};
      for (const [key, blob] of data.blobs) hashes[key] = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', blob.bytes)), b => b.toString(16).padStart(2, '0')).join('');
      return { envelope: data.envelope, hashes };
    } finally { store.close(); }
  });
  const before = await snapshot(), record = before.envelope.snapshot.records[0];
  check('fictional recording completes real Doubao decoding and returns a first transcript', record.textSource === 'asr' && record.rawText.trim().length > 0 && before.envelope.snapshot.audioAssets.length === 1);
  report.fictionalTranscript = record.rawText;
  check('provider credentials are absent from the result', !record.rawText.includes(config.asr.apiKey) && !record.rawText.includes(config.asr.clientToken));
  await page.reload(); await by('record-button').waitFor();
  check('real upstream result and original bytes survive refresh', JSON.stringify(await snapshot()) === JSON.stringify(before));
  await by('end-observation').click(); await by('confirm-end').click();
  for (const [button, filename] of [['export-ledger', 'fictional-ledger.zip'], ['export-audio', 'fictional-audio.zip']]) {
    await by(button).waitFor(); const pending = page.waitForEvent('download'); await by(button).click();
    const download = await pending; await download.saveAs(resolve(out, filename));
    check(filename + ' exported', (await readFile(resolve(out, filename))).length > 0);
  }
  report.dispatches = (await readdir(join(state, 'dispatch'))).length;
  check('single live submission consumed exactly one authorization slot', report.dispatches === 1);
  check('browser completed without page errors', report.errors.length === 0);
  await page.screenshot({ path: resolve(out, 'completed.png'), fullPage: true });
} catch (error) {
  // Never serialize an unknown provider/library exception containing request data.
  report.errors.push(/^[A-Z0-9_]+$/.test(error.message) ? error.message : error.name === 'TimeoutError' ? 'LIVE_REHEARSAL_TIMEOUT' : 'LIVE_REHEARSAL_FAILED'); process.exitCode = 1;
} finally {
  await context?.close(); await runtime?.stop(); report.passed = report.errors.length === 0 && report.checks.every(c => c.pass);
  await writeFile(resolve(out, 'live-results.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ status: report.passed ? 'M023_LIVE_PASSED' : 'M023_LIVE_INCOMPLETE', checks: report.checks.length, errors: report.errors }));
}
