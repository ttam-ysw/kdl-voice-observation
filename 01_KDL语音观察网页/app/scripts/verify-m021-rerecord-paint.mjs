import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { appRoot } from './files.mjs';
import { m021LocalAssets } from './m021-local.mjs';
import { createM014Server } from '../backend/m014-server.mjs';
import { openM014Authorization } from '../backend/m014-authorization.mjs';
import { asrConfiguration } from '../config/asr.mjs';

// Real product entry, MediaRecorder, IndexedDB and paint components. Only the
// audio input and ASR HTTP replies are controlled; nothing reaches a provider.
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const out = resolve(appRoot, 'evidence/m021-r8-rerecord'); await mkdir(out, { recursive: true });
const bundled = await m021LocalAssets(resolve(appRoot,'dist-m021-r8-rerecord-local'));
const runtime = createM014Server({ port: 0, ...bundled, authorization: openM014Authorization(), configuration: asrConfiguration({}) });
await new Promise(r => runtime.server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${runtime.server.address().port}`;
const report = { buildSha256: bundled.manifest.sha256, checks: [], errors: [], externalRequests: [], paidCalls: 0,
  limitations: ['Desktop Chrome with synthetic microphone input and controlled local ASR responses. Actual MediaRecorder, IndexedDB and production UI; not real cloud ASR or phone evidence.'] };
const check = (name, value) => { report.checks.push({ name, pass: !!value }); console.log(`${value ? 'PASS' : 'FAIL'} ${name}`); if (!value) throw Error(name); };
const instanceId = randomUUID(), jobs = new Map();
let context, page;
const by = id => page.getByTestId(id);
async function phase(value) { await page.waitForFunction(value => document.querySelector('[data-testid="recorder"]')?.dataset.phase === value, value); }
async function stored() {
  return page.evaluate(async () => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs'); const s = await openObservationStore();
    try { const id = (await s.listSessionIds())[0]; if (!id) return null; const v = await s.read(id);
      return { snapshot: v.envelope.snapshot, blobs: [...v.blobs].map(([key, v]) => ({ key, bytes: v.bytes.byteLength })) };
    } finally { s.close(); }
  });
}
async function press() {
  const b = await by('record-button').boundingBox(); await page.mouse.move(b.x + b.width * .35, b.y + b.height / 2); await page.mouse.down(); await phase('recording'); return b;
}
async function release() { await page.mouse.up(); await phase('ready'); }
async function capture(ms = 1150) {
  await press(); await page.waitForTimeout(ms); const ids = await by('paint-canvas').getAttribute('data-material-ids'); await release(); return ids;
}
async function countPaint(n) { await page.waitForFunction(n => document.querySelectorAll('.m021-paint-card').length === n, n); }
async function waitJobs(n) { for (let i = 0; i < 120 && [...jobs.values()].filter(j => j.uploadHash).length < n; i++) await page.waitForTimeout(50); check(`received ${n} controlled ASR uploads`, [...jobs.values()].filter(j => j.uploadHash).length === n); }
try {
  context = await chromium.launchPersistentContext('', { executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true,
    viewport: { width: 430, height: 932 }, permissions: ['microphone'], args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  await context.addInitScript(() => {
    window.__mic = { calls: 0, streams: [], encoders: [] }; const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async constraints => { __mic.calls++; const stream = await original(constraints); __mic.streams.push(stream); return stream; };
    window.MediaRecorder = new Proxy(window.MediaRecorder, { construct(Target, args) {
      if (window.__failPreparation) { window.__failPreparation = false; throw new DOMException('Synthetic encoder failure', 'NotSupportedError'); }
      const recorder = new Target(...args); __mic.encoders.push(recorder); return recorder;
    } });
  });
  await context.route('**/api/**', async route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    let result;
    if (path === '/api/m014/connect') result = { ok: true, ready: true, instanceId, pageNonce: randomUUID(), grantId: randomUUID(), sessionId: req.postDataJSON().sessionId };
    else if (path === '/api/v1/asr/jobs') { const job = { ...req.postDataJSON(), ticket: randomUUID(), state: 'reserved', outcome: 'not_sent' }; jobs.set(job.ticket, job); result = { ok: true, job }; }
    else {
      const ticket = path.split('/')[5], job = jobs.get(ticket); if (!job) throw Error('unknown fixture ticket');
      if (path.endsWith('/audio')) { job.uploadHash = createHash('sha256').update(req.postDataBuffer()).digest('hex'); job.state = 'processing'; }
      result = { ok: true, job };
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(result) });
  });
  page = await context.newPage(); page.setDefaultTimeout(12000);
  page.on('pageerror', e => report.errors.push(e.message));
  page.on('request', r => { if (!r.url().startsWith(origin) && !r.url().startsWith('blob:')) report.externalRequests.push(r.url()); });
  await page.goto(origin); await by('observer-input').fill('虚构观察员'); await by('target-input').fill('虚构蓝3');
  await page.evaluate(() => { window.__failPreparation = true; }); await by('start-button').click(); await page.waitForTimeout(200);
  check('Go preparation failure stays home, releases all input and creates no class', await by('home-shell').isVisible() && !(await stored()) && await page.evaluate(() => __mic.streams.every(s => s.getTracks().every(t => t.readyState === 'ended'))));
  await by('start-button').click(); await phase('ready');
  await page.waitForFunction(() => document.querySelector('[data-testid="page-viewport"]')?.dataset.transition !== 'running');
  await press(); await page.waitForTimeout(250);
  check('real audio starts during 800ms charge before any splash', await by('paint-canvas').getAttribute('data-splash-started') === 'false' && await page.evaluate(() => __mic.encoders.some(e => e.state === 'recording')));
  await release(); check('short cancel makes no upload or saved audio', jobs.size === 0 && (await stored()).blobs.length === 0);
  const firstIds = await capture(); await waitJobs(1); await countPaint(1);
  const first = [...jobs.values()][0];
  check('first saved audio checksum equals bytes sent to controlled ASR', first.uploadHash === first.sourceSha256);
  const material = await page.locator('.m021-card-pigment').evaluate(c => { window.__firstPaint = c; return { ids: c.dataset.materialIds, count: c.dataset.materialCount, source: c.dataset.materialSource }; });
  check('real save transfers the same 33 splash materials into the card', material.source === 'splash' && material.ids === firstIds && material.count === '33');
  check('record button refills while actual first ASR remains unresolved', await by('recorder').getAttribute('data-phase') === 'ready' && (await stored()).snapshot.records.length === 0 && (await stored()).blobs.length === 1);
  const secondIds = await capture(); await waitJobs(2); await countPaint(2);
  const second = [...jobs.values()][1];
  check('second real capture works while first is transcribing', second.uploadHash === second.sourceSha256 && (await stored()).blobs.length === 2 && await page.evaluate(() => __mic.calls === 2));
  check('each concurrent card keeps its own source pigment', await page.locator('.m021-card-pigment').evaluateAll(cs => cs.map(c => c.dataset.materialIds)).then(ids => ids[0] === firstIds && ids[1] === secondIds && ids[0] !== ids[1]));
  second.state = 'succeeded'; second.result = { text: '虚构第二条观察。' }; await page.waitForTimeout(750);
  check('later ASR reply waits for original capture order', (await stored()).snapshot.records.length === 0 && await page.locator('.m021-paint-card').count() === 2);
  await page.screenshot({ path: resolve(out, 'real-concurrent-pigment.png') });
  first.state = 'succeeded'; first.result = { text: '虚构第一条观察。' };
  await page.waitForFunction(() => window.__firstPaint?.parentElement?.classList.contains('m021-card-revealing'));
  check('successful ASR whitens the original canvas after real archive', await page.evaluate(() => __firstPaint.isConnected && __firstPaint.classList.contains('m021-card-pigment-completing')));
  await page.waitForTimeout(650); const complete = await stored();
  check('both actual records retain raw text and audio in capture order', complete.snapshot.records.map(r => r.rawText).join('|') === '虚构第一条观察。|虚构第二条观察。' && complete.snapshot.audioAssets.length === 2);
  check('successful cards finish white without a residual pigment overlay', await page.locator('.m021-card-pigment').count() === 0);
  await capture(); await waitJobs(3); const failed = [...jobs.values()][2]; failed.state = 'failed'; failed.outcome = 'completed'; failed.error = { code: 'ASR_NETWORK_ERROR' };
  await page.waitForFunction(() => document.querySelector('[data-pending-id]') && !document.querySelector('.m021-paint-card'));
  check('ASR failure exposes a pending item and preserves audio without success whitening', (await stored()).snapshot.records.length === 2 && (await stored()).blobs.length >= 3 && await page.locator('[data-pending-id] .obs-play-button').count() === 1);
  // Release while idle, with no active capture to obscure a leaked warm source.
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, value: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await phase('unprepared'); check('background release ends warm source and all encoders', await page.evaluate(() => __mic.streams.every(s => s.getTracks().every(t => t.readyState === 'ended')) && __mic.encoders.every(r => r.state === 'inactive')));
  await page.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); });
  check('foreground return stays unprepared until explicit retry', await by('recorder').getAttribute('data-phase') === 'unprepared');
  const failedId = await page.locator('[data-pending-id]').getAttribute('data-pending-id');
  await by(`manual-${failedId}`).click(); await by('record-text-input').fill('虚构失败片段人工核对。'); await by('save-record-text').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="record-text-input"]'));
  await by('record-button').click(); await phase('ready');
  await page.evaluate(() => {
    window.__originalAdd = IDBObjectStore.prototype.add;
    window.__failAudioWrite = true;
    IDBObjectStore.prototype.add = function(...args) {
      if (this.name === 'bytes' && window.__failAudioWrite) { window.__failAudioWrite = false; throw new DOMException('Synthetic audio write abort', 'QuotaExceededError'); }
      return window.__originalAdd.apply(this, args);
    };
  });
  await press(); await page.waitForTimeout(1150); await page.mouse.up(); await phase('failed');
  await page.waitForFunction(() => document.querySelector('[data-pending-id]') && !document.querySelector('.m021-paint-card'));
  report.audioWriteFailure = { jobs: jobs.size, records: (await stored()).snapshot.records.length, recordButtonDisabled: await by('record-button').isDisabled() };
  check('audio write failure creates no ASR request and no successful record', report.audioWriteFailure.jobs === 3 && report.audioWriteFailure.records === 3 && report.audioWriteFailure.recordButtonDisabled);
  await page.evaluate(() => { IDBObjectStore.prototype.add = window.__originalAdd; });
  const faultId = await page.locator('[data-pending-id]').getAttribute('data-pending-id');
  await by(`retry-${faultId}`).click(); await waitJobs(4);
  const retried = [...jobs.values()][3];
  check('retry persists original held audio once before ASR dispatch', retried.uploadHash === retried.sourceSha256);
  retried.state = 'succeeded'; retried.result = { text: '虚构保存重试后原文。' };
  await page.waitForFunction(() => document.querySelectorAll('[data-record-id]:not([data-pending-id])').length === 4);
  await by('record-button').click(); await phase('ready');
  await press(); await page.waitForTimeout(1000);
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, value: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await phase('unprepared'); await page.mouse.up();
  const interrupted = await stored();
  check('background during capture retains partial original audio without ASR', jobs.size === 4 && interrupted.snapshot.session.activeCapture?.attempts.at(-1)?.audioIntegrity === 'partial' && interrupted.blobs.length >= 5);
  check('active interruption releases primary input and every encoder', await page.evaluate(() => __mic.streams.every(s => s.getTracks().every(t => t.readyState === 'ended')) && __mic.encoders.every(r => r.state === 'inactive')));
  await page.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); });
  check('no browser errors or external network calls', !report.errors.length && !report.externalRequests.length);
} catch (error) { report.errors.push(error.stack); process.exitCode = 1; if (page) await page.screenshot({ path: resolve(out, 'paint-real-failure.png') }).catch(() => {}); }
finally {
  await context?.close(); runtime.server.closeAllConnections(); await new Promise(r => runtime.server.close(r));
  report.passed = !report.errors.length && report.checks.every(c => c.pass); await writeFile(resolve(out, 'paint-real-results.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report));
}
