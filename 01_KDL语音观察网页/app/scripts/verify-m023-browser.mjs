import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { appRoot } from './files.mjs';
import { m021LocalAssets } from './m021-local.mjs';
import { rehearsalCertificate } from './m023-certificate.mjs';
import { createDeploymentServer } from '../backend/deployment-server.mjs';
import { asrConfiguration } from '../config/asr.mjs';

// This rehearsal never loads process.env ASR credentials, calls an ASR provider,
// rebuilds an accepted frontend, or opens a user's existing browser profile.
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const out = resolve(appRoot, 'evidence/m023/browser');
await mkdir(out, { recursive: true });
const bundled = await m021LocalAssets();
const certificate = await rehearsalCertificate();
const spki = createHash('sha256').update(certificate.leaf.publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
const profile = await mkdtemp(join(tmpdir(), 'kdl-m023-synthetic-'));
const downloadsPath = join(profile, 'downloads');
await mkdir(downloadsPath);
const checks = [], errors = [], externalRequests = [], jobs = [], submissions = [];
const report = {
  checkedAt: new Date().toISOString(), buildSha256: bundled.manifest.sha256,
  environment: 'DESKTOP_CHROME_SYNTHETIC_INPUT_AND_ASR', checks, errors,
  paidCalls: 0, externalRequests, isolatedProfile: true, certificateTrust: 'Chrome exact leaf SPKI allowlist; no ignoreHTTPSErrors',
  limitations: [
    'Real desktop Chrome MediaRecorder, HTTPS pairing, gateway, IndexedDB and native ZIP downloads; microphone audio and ASR responses are synthetic. No real ASR accuracy, real microphone or phone result is claimed.',
    'The one-day loopback test certificate has matching localhost/IP SAN and is trusted only by its leaf SPKI in isolated Chrome. Separate HTTPS probes validate the certificate chain using its explicit private CA; public CA and remote deployment remain untested.',
    'Native ZIP downloads run before whole-browser restart; frozen ZIP bytes are read and hashed after reopening. Native download after Chrome restart is not claimed because the earlier Windows Chrome download crash is outside this rehearsal.',
    'Browser and service are closed normally. This does not simulate power loss, OS storage eviction or restoration on another device.'
  ]
};
const configuration = { ...asrConfiguration({}), enabled: true, ready: true, code: null,
  apiKey: 'public-synthetic-m023-provider-credential', clientToken: 'public-synthetic-m023-client-token-credential' };
const authorization = {
  enabled: true, sessionCreatedAfter: 0,
  remaining: () => 10 - submissions.length,
  allow: (ticket, metadata) => submissions.push({ ticket, sessionId: metadata.sessionId, sourceSha256: metadata.sourceSha256 })
};
const dependencies = {
  validateAudio: async bytes => ({ bytes: Buffer.from(bytes), evidence: { rehearsal: 'synthetic-audio-validation' } }),
  transcribe: async (audio, signal) => new Promise((resolveJob, rejectJob) => {
    const job = { number: jobs.length + 1, byteLength: audio.bytes.length, settle: text => resolveJob({ text }) };
    jobs.push(job);
    signal.addEventListener('abort', () => rejectJob(new Error('SYNTHETIC_JOB_ABORTED')), { once: true });
  })
};
let runtime, context, page, sessionId, origin;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const by = id => page.getByTestId(id);
function check(name, passed) {
  checks.push({ name, pass: Boolean(passed) });
  console.log(`${passed ? 'PASS' : 'FAIL'} ${name}`);
  if (!passed) throw new Error(name);
}
async function waitUntil(predicate, label, timeout = 15000) {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start >= timeout) throw new Error(`Timeout: ${label}`);
    await new Promise(done => setTimeout(done, 40));
  }
}
async function startServer(port = 0) {
  runtime = await createDeploymentServer({ certificate, ...bundled, configuration, authorization, dependencies, bindAddress: '127.0.0.1', port });
  origin = runtime.origin;
}
async function launch() {
  context = await chromium.launchPersistentContext(profile, {
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true,
    viewport: { width: 430, height: 932 }, reducedMotion: 'reduce', acceptDownloads: true, downloadsPath,
    permissions: ['microphone'],
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--disable-background-networking', `--ignore-certificate-errors-spki-list=${spki}`]
  });
  await context.route('**/*', route => {
    const url = route.request().url();
    if (url.startsWith(origin + '/') || url.startsWith('blob:')) return route.continue();
    externalRequests.push(new URL(url).origin); return route.abort();
  });
}
async function open(url = origin + '/local-transcription.html') {
  page = await context.newPage(); page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', async response => {
    if (!response.url().includes('/api/')) return;
    if (response.status() < 400 && !response.url().endsWith('/connect')) return;
    try { const data = await response.json(); console.log(JSON.stringify({ diagnostic: 'api-status', status: response.status(), ready: data.ready, code: data.code ?? data.error?.code })); } catch {}
  });
  await page.goto(url);
  await page.waitForFunction(() => {
    const phase = document.querySelector('[data-testid="page-viewport"]')?.dataset.phase;
    return phase && phase !== 'recovering';
  });
}
async function meta(id = sessionId) {
  return page.evaluate(async id => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs');
    const store = await openObservationStore();
    try {
      const value = await store.read(id), hashes = {};
      for (const [key, blob] of value.blobs) hashes[key] = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', blob.bytes)), x => x.toString(16).padStart(2, '0')).join('');
      return { envelope: value.envelope, hashes };
    } finally { store.close(); }
  }, id);
}
async function currentSession() {
  return page.evaluate(async () => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs');
    const store = await openObservationStore();
    try {
      for (const id of await store.listSessionIds()) if ((await store.readEnvelope(id)).snapshot.session.sessionStatus === 'observing') return id;
    } finally { store.close(); }
  });
}
async function beginClass(target) {
  await page.waitForFunction(() => { const form = document.querySelector('[data-testid="home-form"]'); return form && !form.inert; });
  await by('observer-input').fill('M023虚构观察员'); await by('target-input').fill(target); await by('start-button').click();
  await phase('ready');
  await page.waitForFunction(() => document.querySelector('[data-testid="page-viewport"]')?.dataset.transition !== 'running');
  sessionId = await currentSession();
}
async function phase(value) {
  await page.waitForFunction(value => document.querySelector('[data-testid="recorder"]')?.dataset.phase === value, value);
}
async function hold(duration = 1100) {
  if (await by('recorder').getAttribute('data-phase') !== 'ready') { await by('record-button').click(); await phase('ready'); }
  const box = await by('record-button').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
  await phase('recording'); await page.waitForTimeout(duration); await page.mouse.up(); await phase('ready');
}
async function records(count) {
  await page.waitForFunction(count => document.querySelectorAll('[data-record-id]:not([data-pending-id])').length === count, count);
}
async function pending(count) {
  await page.waitForFunction(count => document.querySelectorAll('[data-pending-id]').length === count, count);
}
async function exportPhase(id, value) {
  await page.waitForFunction(({ id, value }) => document.querySelector(`[data-testid="export-card-${id}"]`)?.dataset.phase === value, { id, value });
}
async function download(id, name) {
  const next = page.waitForEvent('download'); await by(id).click(); const item = await next;
  const path = resolve(out, name); await item.saveAs(path); return readFile(path);
}
async function frozenArchives(id) {
  return page.evaluate(async id => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs');
    const { createLedgerExportService } = await import('/data/ledger-export.mjs');
    const { createAudioExportService } = await import('/data/audio-export.mjs');
    const store = await openObservationStore();
    try {
      const envelope = await store.readEnvelope(id);
      const ledger = await createLedgerExportService(store).archive(id, envelope.ledgerExport.operationId);
      const audio = await createAudioExportService(store).archive(id, envelope.audioExport.operationId);
      const digest = async value => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', value)), x => x.toString(16).padStart(2, '0')).join('');
      return { ledger: await digest(ledger.archiveBytes), audio: await digest(audio.archiveBytes) };
    } finally { store.close(); }
  }, id);
}

try {
  await startServer(); await launch(); await open(runtime.pairingUrl);
  check('HTTPS pairing removes capability from the address bar', page.url() === origin + '/local-transcription.html' && await page.evaluate(() => isSecureContext));
  const cookies = await context.cookies(origin);
  check('paired capability cookie is HttpOnly Secure SameSite=Strict', cookies.some(cookie => cookie.name.startsWith('kdl_phone_') && cookie.httpOnly && cookie.secure && cookie.sameSite === 'Strict'));
  await beginClass('M023虚构红1与蓝2');
  await hold(); await waitUntil(() => jobs.length === 1, 'first synthetic ASR job'); await pending(1);
  const firstPending = await meta();
  check('first real MediaRecorder clip is durable before ASR completes', jobs[0].byteLength > 0 && Object.keys(firstPending.hashes).length === 1 && firstPending.envelope.snapshot.records.length === 0);
  await hold(); await waitUntil(() => jobs.length === 2, 'second synthetic ASR job'); await pending(2);
  check('second recording starts while first ASR is still pending', submissions.length === 2 && runtime.inner.manager.stats().active === 2 && await by('recorder').getAttribute('data-phase') === 'ready');
  await by('end-observation').click();
  check('end observation blocks with two unfinished recognition items', await by('confirm-end').isDisabled() && await page.locator('.m021-end-pending button').count() === 2);
  await by('cancel-end').click();
  jobs[1].settle('虚构蓝2完成一次篮球运球。'); await page.waitForTimeout(650);
  check('out-of-order second ASR result does not bypass first record', (await meta()).envelope.snapshot.records.length === 0);
  jobs[0].settle('虚构红1完成一次足球传球。'); await records(2); await pending(0);
  const two = await meta();
  check('two first transcripts retain capture order and original-audio identity', two.envelope.snapshot.records.map(row => row.rawText).join('|') === '虚构红1完成一次足球传球。|虚构蓝2完成一次篮球运球。'
    && two.envelope.snapshot.audioAssets.length === 2 && two.envelope.snapshot.records.every(row => row.textSource === 'asr' && row.revisionHistory.length === 0));
  check('backend receives the same source checksums retained locally', submissions.every(item => Object.values(two.hashes).includes(item.sourceSha256)));
  await page.reload(); await by('record-button').waitFor();
  check('refresh preserves exact ledger, first transcripts and all bytes', JSON.stringify(await meta()) === JSON.stringify(two));
  await by('end-observation').click(); await by('confirm-end').click(); await exportPhase('ledger', 'ready');
  const ledger = await download('export-ledger', 'fictional-ledger.zip'); await exportPhase('audio', 'ready');
  const audio = await download('export-audio', 'fictional-audio.zip'); await exportPhase('confirm', 'ready');
  check('both ZIPs download without implying user export confirmation', ledger.length > 0 && audio.length > 0 && !(await meta()).envelope.exportConfirmation && await by('export-cleanup').isDisabled());
  await context.setOffline(true);
  const ledgerRepeat = await download('export-ledger', 'fictional-ledger-repeat.zip');
  const audioRepeat = await download('export-audio', 'fictional-audio-repeat.zip');
  await context.setOffline(false);
  check('offline repeat downloads are the exact two frozen ZIPs', ledger.equals(ledgerRepeat) && audio.equals(audioRepeat));
  report.exportSha256 = { ledger: sha(ledger), audio: sha(audio) };
  const exported = await meta(), endedSession = sessionId;
  await page.screenshot({ path: resolve(out, 'export-mobile.png'), fullPage: true });
  const priorCookies = await context.cookies(origin);
  await context.close(); context = null; await launch();
  report.cookiesPersistedByChrome = (await context.cookies(origin)).length === priorCookies.length;
  await open(); await by('export-page').waitFor();
  check('whole Chrome reopen preserves ended ledger and all original audio hashes', JSON.stringify(await meta()) === JSON.stringify(exported));
  check('both frozen ZIP archives retain exact bytes after whole Chrome reopen', JSON.stringify(await frozenArchives(endedSession)) === JSON.stringify(report.exportSha256));
  await page.goto(runtime.pairingUrl); await by('export-page').waitFor();
  check('valid pairing link restores authorization after browser cookie loss', (await context.cookies(origin)).some(c => c.name.startsWith('kdl_m014_')));
  await by('export-close').click(); await by('new-class').click(); await beginClass('M023虚构服务重启');
  await hold(); await waitUntil(() => jobs.length === 3, 'pending restart job'); await pending(1);
  const interrupted = await meta(), interruptedId = sessionId;
  const oldInstance = runtime.inner.manager.instanceId, port = runtime.server.address().port;
  await context.close(); context = null; await runtime.stop(); runtime = null;
  await startServer(port); await launch(); await open(runtime.pairingUrl); await pending(1);
  check('service restart replaces backend jobs and requires a fresh pairing', runtime.inner.manager.instanceId !== oldInstance && runtime.inner.manager.stats().retainedJobs === 0);
  await page.waitForFunction(() => document.querySelector('[data-pending-id]')?.innerText.includes('已过期'));
  const recovered = await meta();
  check('service restart retains pending original audio and ledger bytes', sessionId === interruptedId && JSON.stringify(recovered.hashes) === JSON.stringify(interrupted.hashes) && JSON.stringify(recovered.envelope.snapshot) === JSON.stringify(interrupted.envelope.snapshot));
  await page.waitForTimeout(1100);
  check('unknown or expired recognition never automatically uploads again', submissions.length === 3 && jobs.length === 3 && runtime.inner.manager.stats().retainedJobs === 0);
  check('previous ended class and both archives survive service restart', JSON.stringify(await meta(endedSession)) === JSON.stringify(exported) && JSON.stringify(await frozenArchives(endedSession)) === JSON.stringify(report.exportSha256));
  await by('end-observation').click();
  check('service restart cannot hide unfinished work or enable ending', await by('confirm-end').isDisabled()); await by('cancel-end').click();
  const pendingId = await page.locator('[data-pending-id]').getAttribute('data-pending-id');
  await by(`retry-${pendingId}`).click(); await by('retry-confirm').waitFor();
  check('retry dialog requires explicit confirmation before a new submission', submissions.length === 3 && (await page.getByRole('dialog').innerText()).includes('可能再次计费'));
  await by('retry-cancel').click();
  check('cancelled retry preserves the original audio and makes no call', submissions.length === 3 && JSON.stringify((await meta()).hashes) === JSON.stringify(interrupted.hashes));
  await by(`retry-${pendingId}`).click(); await by('retry-confirm').click(); await waitUntil(() => jobs.length === 4, 'explicit retry job');
  jobs[3].settle('虚构红3重启后显式恢复的观察原句。'); await records(1); await pending(0);
  const explicit = await meta();
  check('confirmed retry archives one first transcript and retains original bytes', explicit.envelope.snapshot.records.length === 1 && explicit.envelope.snapshot.records[0].rawText === '虚构红3重启后显式恢复的观察原句。'
    && Object.entries(interrupted.hashes).every(([key, value]) => explicit.hashes[key] === value) && submissions.length === 4);
  await page.screenshot({ path: resolve(out, 'recovered-mobile.png'), fullPage: true });
  check('rehearsal uses no external browser requests or browser page errors', externalRequests.length === 0 && errors.length === 0);
  check('accepted frontend build remained unchanged', (await m021LocalAssets()).manifest.sha256 === bundled.manifest.sha256);
  report.syntheticRecordings = 3; report.syntheticAsrSubmissions = submissions.length;
} catch (error) {
  errors.push(error.stack); process.exitCode = 1;
  await page?.screenshot({ path: resolve(out, 'failure.png'), fullPage: true }).catch(() => {});
} finally {
  await context?.close(); await runtime?.stop();
  report.passed = errors.length === 0 && checks.length > 0 && checks.every(item => item.pass);
  await writeFile(resolve(out, 'browser-results.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
}
