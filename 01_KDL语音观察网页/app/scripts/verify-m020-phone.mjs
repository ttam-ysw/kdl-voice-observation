import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir, mkdtemp } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { request as httpsRequest } from 'node:https';
import { appRoot, hash } from './files.mjs';
import { loadM014LanCertificate } from '../backend/m014-iphone.mjs';
import { m020LocalAssets } from './m020-local.mjs';

const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const out = resolve(appRoot, 'evidence/m020-phone-desktop'); await mkdir(out, { recursive: true });
const info = JSON.parse(await readFile(resolve(appRoot, 'evidence/m012-iphone-lan/certificate-info.json'), 'utf8'));
const certificate = await loadM014LanCertificate(info.configPath), { manifest } = await m020LocalAssets();
const origin = `https://${certificate.boundary.address}:4204`, setup = `http://${certificate.boundary.address}:4205`;
const report = { buildSha256: manifest.sha256, mode: 'Desktop Chrome; touch emulation and synthetic microphone; real LAN TLS and IndexedDB', checkedAt: new Date().toISOString(), checks: [], errors: [], requests: [], limitations: ['No Android/iPhone hardware, real microphone, paid ASR, user browser data or deployment evidence.', 'Soft keyboard and lifecycle events injected on desktop; physical lock-screen behavior still requires both phones.', 'PC LAN reachability does not prove phone reachability. Offline cold start is not provided by the current no-store static page.'] };
const check = (name, pass, details) => { report.checks.push({ name, pass: !!pass, details }); if (!pass) throw Error(name); };
function request(path, { method = 'GET', body, headers = {} } = {}) { return new Promise((done, reject) => {
  const bytes = body ? Buffer.from(JSON.stringify(body)) : null;
  const req = httpsRequest(origin + path, { ca: certificate.ca, rejectUnauthorized: true, servername: '', method, agent: false, headers: { ...(bytes ? { 'content-type': 'application/json', 'content-length': bytes.length } : {}), ...headers } }, res => {
    const authorized = res.socket.authorized, chunks = []; res.on('data', b => chunks.push(b)); res.on('end', () => done({ status: res.statusCode, authorized, bytes: Buffer.concat(chunks), headers: res.headers })); res.on('error', reject);
  }); req.on('error', reject); req.setTimeout(5000, () => req.destroy(Error('TLS_TIMEOUT'))); req.end(bytes);
}); }
const profile = await mkdtemp(join(tmpdir(), 'm020-tls-isolated-'));
const spki = createHash('sha256').update(certificate.leaf.publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
let context, page, touch;
const by = id => page.getByTestId(id);
const state = s => page.waitForFunction(s => document.querySelector('.audio-observation')?.dataset.state === s, s);
const archived = n => page.waitForFunction(n => document.querySelectorAll('[data-transcription-state="archived"]').length === n, n);
async function meta() { return page.evaluate(async () => {
  const { openObservationStore } = await import('/data/indexeddb-store.mjs'); const s = await openObservationStore();
  try { const ids = await s.listSessionIds(); const v = await s.read(ids[0]); const hashes = {}; for (const [k, row] of v.blobs) hashes[k] = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', row.bytes))).join(','); return { id: ids[0], envelope: v.envelope, hashes }; } finally { s.close(); }
}); }
async function launch() {
  context = await chromium.launchPersistentContext(profile, { executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, acceptDownloads: true, reducedMotion: 'reduce', args: [`--ignore-certificate-errors-spki-list=${spki}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  await context.route('**/*', r => r.request().url().startsWith(origin + '/') || r.request().url().startsWith('blob:') ? r.continue() : r.abort());
  await context.addInitScript(() => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); window.__denyMic = false; window.__micCalls = 0;
    navigator.mediaDevices.getUserMedia = (...args) => { window.__micCalls++; return window.__denyMic ? Promise.reject(new DOMException('Injected permission refusal', 'NotAllowedError')) : real(...args); };
    window.__players = []; const NativeAudio = window.Audio; window.Audio = function (...args) { const p = new NativeAudio(...args); window.__players.push(p); return p; };
  });
  page = await context.newPage(); page.setDefaultTimeout(15000); page.on('pageerror', e => report.errors.push(e.message)); page.on('request', r => { if (r.url().includes('/api/')) report.requests.push({ method: r.method(), path: new URL(r.url()).pathname }); });
  touch = await context.newCDPSession(page);
  await page.goto(origin + '/');
}
async function ready() { await by('record-button').tap(); await state('ready'); }
async function down() { const b = await by('record-button').boundingBox(); await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: b.x + b.width / 2, y: b.y + b.height / 2 }] }); await state('recording'); }
async function end(type = 'touchEnd') { await touch.send('Input.dispatchTouchEvent', { type, touchPoints: [] }); await page.waitForFunction(() => !['starting', 'recording', 'saving', 'verifying'].includes(document.querySelector('.audio-observation')?.dataset.state)); }
async function manual(n) { await by(`asr-manual-${n}`).tap(); await by('transcription-text').fill(`M020虚构蓝3第${n}条测试原文。`); if (await by('transcription-missing-confirm').isVisible()) await by('transcription-missing-confirm').check(); await by('transcription-confirm').tap(); await archived(n); }
async function download(id, name) { const pending = page.waitForEvent('download'); await by(id).tap(); const d = await pending; await d.saveAs(resolve(out, name)); return readFile(resolve(out, name)); }
try {
  for (const [name, digest] of Object.entries(manifest.files)) { const r = await request('/' + name); check(`TLS asset ${name}`, r.status === 200 && r.authorized && hash(r.bytes) === digest); }
  const root = await request('/'); check('root serves actual M020 secure microphone page', root.bytes.includes(Buffer.from('m020-local-main.js')) && root.headers['permissions-policy'].includes('microphone=(self)'));
  for (const path of ['/server.key', '/.env', '/backend/m014-server.mjs', '/fixture.mjs']) check('private route excluded ' + path, (await request(path)).status === 404);
  check('cross-origin bootstrap rejected', (await request('/api/m014/connect', { method: 'POST', body: { sessionId: 'fictional', createdAt: new Date().toISOString() } })).status === 403);
  const bootstrap = await request('/api/m014/connect', { method: 'POST', body: { sessionId: 'fictional', createdAt: new Date().toISOString() }, headers: { origin, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1' } });
  check('valid bootstrap explicitly disabled without grant or billing', bootstrap.status === 200 && JSON.parse(bootstrap.bytes).code === 'ASR_DISABLED' && !bootstrap.headers['set-cookie']);
  const cert = await fetch(setup + '/kdl-lan-test-root.cer'); check('setup distributes exact public CA only', hash(new Uint8Array(await cert.arrayBuffer())) === hash(new (await import('node:crypto')).X509Certificate(certificate.ca).raw));
  await launch(); await by('observer-input').waitFor(); check('no automatic microphone access on entry', await page.evaluate(() => window.__micCalls === 0 && isSecureContext));
  await by('observer-input').fill('M020虚构测试'); await by('target-input').fill('虚构蓝3'); await by('start-button').tap(); await state('not_checked');
  await page.evaluate(() => window.__denyMic = true); await by('record-button').tap(); await state('NotAllowedError'); check('permission denial leaves no audio or record', Object.keys((await meta()).hashes).length === 0);
  await page.evaluate(() => window.__denyMic = false); await ready(); await down(); await page.waitForTimeout(1350);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 8, y: 400 }] }); await end(); await by('asr-manual-1').waitFor();
  const captured = await meta(); check('touch slide out then release preserves playable original with release reason', captured.envelope.snapshot.session.pendingCaptures[0].attempts[0].endReason === 'released' && Object.keys(captured.hashes).length > 0);
  await manual(1); await page.locator('.obs-play-button').first().tap(); await page.waitForFunction(() => window.__players.at(-1)?.currentTime > .1); check('saved original actually plays via blob', true);
  await by('record-edit-1').tap(); await by('observation-text-editor').fill('M020虚构修订文字'); await page.setViewportSize({ width: 390, height: 470 }); await page.waitForTimeout(200);
  check('short visible viewport keeps editor usable', await by('observation-text-editor').isVisible()); await by('save-record-text').scrollIntoViewIfNeeded(); await by('save-record-text').tap(); await page.setViewportSize({ width: 390, height: 844 });
  check('keyboard-size edit retains first text and appends revision', (await meta()).envelope.snapshot.records[0].rawText === 'M020虚构蓝3第1条测试原文。' && (await meta()).envelope.snapshot.records[0].editedText === 'M020虚构修订文字');
  await context.setOffline(true); await down(); await page.waitForTimeout(1200); await end(); await by('asr-manual-2').waitFor(); await manual(2); check('loaded page records and saves manual text offline', (await meta()).envelope.snapshot.records.length === 2); await context.setOffline(false);
  await down(); await page.waitForTimeout(1100); await end('touchCancel'); await by('asr-manual-3').waitFor(); await manual(3);
  check('touch cancellation retains explicit interrupt reason', (await meta()).envelope.snapshot.records.some(a => a.endReason === 'pointer_cancelled'));
  await down(); await page.waitForTimeout(1000); await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); }); await end(); await page.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); });
  await by('asr-manual-4').waitFor(); await manual(4); check('injected background transition retains actual audio and reason', (await meta()).envelope.snapshot.records.some(a => a.endReason === 'page_hidden')); await state('not_checked');
  const beforeReload = await meta(); await page.reload(); await archived(4); const afterReload = await meta(); check('refresh retains identical formal records and audio bytes', JSON.stringify(beforeReload.envelope.snapshot.records) === JSON.stringify(afterReload.envelope.snapshot.records) && JSON.stringify(beforeReload.hashes) === JSON.stringify(afterReload.hashes));
  await context.close(); context = null; await launch(); await archived(4); check('whole Chrome close and reopen retains original and edits', JSON.stringify((await meta()).envelope.snapshot.records) === JSON.stringify(beforeReload.envelope.snapshot.records));
  await by('end-observation').tap(); await by('export-continue').waitFor(); await by('export-continue').tap();
  const ledger = await download('export-ledger', 'ledger.zip'); await by('export-audio').waitFor(); const audio = await download('export-audio', 'audio.zip');
  check('desktop touch TLS downloads both actual ZIP files', ledger[0] === 0x50 && audio[0] === 0x50); await by('confirm-files').tap(); await by('cleanup-preview').tap(); await by('cleanup-cancel').tap();
  const priorCleanup = await meta(); await by('cleanup-preview').tap(); await by('cleanup-confirm').tap(); await page.waitForFunction(() => document.querySelector('[data-testid="cleanup-card"]')?.dataset.state === 'deleted');
  const cleaned = await meta(); check('only planned original bytes removed, ledger preserved', cleaned.envelope.audioCleanup.objects.every(o => !cleaned.hashes[o.key]) && JSON.stringify(cleaned.envelope.snapshot) === JSON.stringify(priorCleanup.envelope.snapshot));
  await page.reload(); await by('export-continue').tap(); await page.waitForFunction(() => document.querySelector('[data-testid="cleanup-card"]')?.dataset.state === 'deleted'); const again = await download('export-ledger', 'ledger-reopened.zip'); check('post-cleanup ledger download byte identical', ledger.equals(again));
  await by('cleanup-card').scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(out, 'cleaned-touch.png') });
  check('preparation runtime never dispatches audio or grants ASR', report.requests.every(r => r.path === '/api/m014/connect'));
} catch (e) { report.errors.push(e.stack); if (page) await page.screenshot({ path: resolve(out, 'failure.png') }).catch(() => {}); }
finally { if (context) await context.close(); report.passed = !report.errors.length && report.checks.every(c => c.pass); await writeFile(resolve(out, 'browser-results.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify({ passed: report.passed, checks: report.checks.length, failures: report.checks.filter(c => !c.pass), errors: report.errors })); if (!report.passed) process.exitCode = 1; }
