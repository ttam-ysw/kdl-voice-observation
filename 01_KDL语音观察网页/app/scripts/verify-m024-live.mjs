import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot } from './files.mjs';
import { m021LocalAssets } from './m021-local.mjs';

const output = resolve(appRoot, 'evidence/m024/live'); await mkdir(output, { recursive: true });
const report = { checkedAt: new Date().toISOString(), environment: 'SHANGHAI_PUBLIC_TLS_REAL_DOUBAO_DESKTOP_SYNTHETIC_MIC',
  checks: [], errors: [], limitations: ['Fictional synthesized speech and desktop Chrome virtual microphone; not physical phone hardware or accuracy evaluation.'] };
const check = (name, pass) => { report.checks.push({ name, pass: !!pass }); if (!pass) throw Error('M024_CHECK_FAILED'); };
const sshBase = ['-i', 'D:/KDL.pem', '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-o', 'StrictHostKeyChecking=yes',
  '-o', 'ConnectTimeout=15', '-o', 'UserKnownHostsFile=' + resolve(appRoot, '../deployment/shanghai/known_hosts'), 'root@YOUR_SHANGHAI_SERVER_IP'];
function remote(command) {
  const result = spawnSync('ssh.exe', [...sshBase, command], { encoding: 'utf8', timeout: 25000, windowsHide: true });
  if (result.status !== 0) throw Error('M024_REMOTE_INSPECTION_FAILED');
  return JSON.parse(result.stdout);
}
let context;
try {
  const privateRoot = process.env.KDL_M024_PRIVATE_DIR, speech = process.env.KDL_M024_SYNTHETIC_WAV;
  if (!privateRoot || !speech) throw Error('M024_SYNTHETIC_FIXTURE_REQUIRED');
  const access = remote('python3 /opt/kdl-observe/bin/status.py --pair');
  const beforeQuota = remote('python3 /opt/kdl-observe/bin/status.py');
  const bundle = await m021LocalAssets();
  const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
  context = await chromium.launchPersistentContext(resolve(privateRoot, 'chrome-profile'), { executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true, viewport: { width: 430, height: 932 }, permissions: ['microphone'], acceptDownloads: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${speech}`,
      '--host-resolver-rules=MAP kdl-observe.cn YOUR_SHANGHAI_SERVER_IP', '--disable-background-networking'] });
  await context.route('**/*', route => route.request().url().startsWith('https://kdl-observe.cn/') || route.request().url().startsWith('blob:') ? route.continue() : route.abort());
  const page = await context.newPage(); page.setDefaultTimeout(45000); const by = id => page.getByTestId(id);
  page.on('pageerror', () => report.errors.push('BROWSER_PAGE_ERROR'));
  const loaded = await page.goto(access.pairingUrl, { waitUntil: 'domcontentloaded' });
  check('public HTTPS loads without disabling certificate verification', loaded.ok());
  await by('observer-input').waitFor();
  const ready = await page.request.get('https://kdl-observe.cn/readyz'); check('controlled service is ready', ready.status() === 200);
  const response = await page.request.get('https://kdl-observe.cn/local-transcription.html');
  check('deployed frontend matches the accepted build', response.headers()['x-kdl-build-sha256'] === bundle.manifest.sha256);
  report.buildSha256 = bundle.manifest.sha256;
  await by('observer-input').fill('M024上海合成语音演练'); await by('target-input').fill('虚构红1蓝2'); await by('start-button').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="recorder"]')?.dataset.phase === 'ready' && document.querySelector('[data-testid="page-viewport"]')?.dataset.transition !== 'running');
  const box = await by('record-button').boundingBox(); await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
  await page.waitForFunction(() => document.querySelector('[data-testid="recorder"]')?.dataset.phase === 'recording');
  await page.waitForTimeout(10000); await page.mouse.up();
  await page.waitForFunction(() => document.querySelectorAll('[data-record-id]:not([data-pending-id])').length === 1, null, { timeout: 90000 });
  const snapshot = () => page.evaluate(async () => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs'); const store = await openObservationStore();
    try { const id = (await store.listSessionIds())[0], data = await store.read(id), hashes = {};
      for (const [key, blob] of data.blobs) hashes[key] = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', blob.bytes)), b => b.toString(16).padStart(2, '0')).join('');
      return { envelope: data.envelope, hashes };
    } finally { store.close(); }
  });
  const first = await snapshot(), record = first.envelope.snapshot.records[0];
  check('Shanghai backend returns one real Doubao first transcript with original audio', record.textSource === 'asr' && !!record.rawText.trim() && first.envelope.snapshot.audioAssets.length === 1);
  report.fictionalTranscript = record.rawText;
  await page.reload(); await by('record-button').waitFor();
  check('refresh preserves exact first transcript and original audio hashes', JSON.stringify(await snapshot()) === JSON.stringify(first));
  await by('end-observation').click(); await by('confirm-end').click();
  for (const [button, name] of [['export-ledger', 'fictional-ledger.zip'], ['export-audio', 'fictional-audio.zip']]) {
    const pending = page.waitForEvent('download'); await by(button).click(); const download = await pending;
    await download.saveAs(resolve(output, name)); check(name + ' downloads', (await readFile(resolve(output, name))).length > 0);
  }
  const afterQuota = remote('python3 /opt/kdl-observe/bin/status.py');
  check('exactly one persistent quota reservation consumed', afterQuota.usedCalls === beforeQuota.usedCalls + 1);
  report.quota = afterQuota;
  await page.screenshot({ path: resolve(output, 'completed.png'), fullPage: true });
  check('no browser page errors', report.errors.length === 0);
} catch (error) {
  report.errors.push(/^[A-Z0-9_]+$/.test(error.message) ? error.message : error.name === 'TimeoutError' ? 'M024_LIVE_TIMEOUT' : 'M024_LIVE_FAILED');
  process.exitCode = 1;
} finally {
  await context?.close(); report.passed = report.errors.length === 0 && report.checks.every(value => value.pass);
  await writeFile(resolve(output, 'live-results.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ status: report.passed ? 'M024_LIVE_PASSED' : 'M024_LIVE_INCOMPLETE', checks: report.checks.length, errors: report.errors }));
}
