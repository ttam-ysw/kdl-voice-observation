import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot } from '../scripts/files.mjs';
import { buildCurrentObservation } from '../scripts/current-observation.mjs';
import { localAssets } from '../scripts/m014-local.mjs';
import { browserDependencies, createOnlineBrowserFixture } from './m028/online-browser-fixture.mjs';

// Full product entry, built dependencies, authenticated loopback fixture and
// native MediaRecorder. Only empty legacy analysis metadata is stubbed; neither
// ASR nor a model is enabled, and no test sound becomes fabricated transcript.
test('full local classroom entry keeps click interviews separate from hold/release and 25-second short observation', { timeout: 150000 }, async t => {
  const outputDirectory = resolve(appRoot, 'dist-current-observation-interview-entry-check');
  const manifest = await buildCurrentObservation({ outputDirectory });
  const { assets } = await localAssets({ outputDirectory });
  const output = resolve(appRoot, 'evidence', 'm028-interview-entry-' + new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(output, { recursive: true });
  const report = { environment: 'Full built product; authenticated fictional loopback HTTPS; desktop Chrome 390px; synthetic microphone; cloud disabled',
    buildHash: manifest.sha256, checks: [], errors: [], requestsFailed: [], assetFailures: [], forbiddenRequests: [], screenshots: [] };
  const localStatic = process.env.KDL_UI_LOCAL_STATIC_ASSETS === '1';
  if (localStatic) report.staticDelivery = 'Hash-verified build assets fulfilled locally after Windows network resource exhaustion; business endpoints keep the existing loopback fixture.';
  const check = (name, pass, evidence) => { report.checks.push({ name, pass: !!pass, ...(evidence ? { evidence } : {}) }); assert.ok(pass, name); };
  const fixture = await createOnlineBrowserFixture({ assets, manifest, teamOptions: {
    fusionBackend: { host: '127.0.0.1', port: 9, key: randomBytes(32) },
  } });
  t.after(() => fixture.close());
  const { chromium, executablePath } = browserDependencies();
  const browser = await chromium.launch({ executablePath, headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, ignoreHTTPSErrors: true,
    permissions: ['microphone'], reducedMotion: 'reduce' });
  const page = await context.newPage(), origin = fixture.origin, protocol = 'kdl.fusion.v1', ruleHash = 'f'.repeat(64);
  page.on('pageerror', error => report.errors.push(error.message));
  page.on('requestfailed', request => report.requestsFailed.push({ path: new URL(request.url()).pathname, error: request.failure()?.errorText }));
  page.on('response', response => { const path = new URL(response.url()).pathname;
    if (/\.(?:mjs|js|css)$/.test(path) && response.status() >= 400) report.assetFailures.push({ path, status: response.status() }); });
  const bindings = new Map();
  await page.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname;
    if (url.origin !== origin) { report.forbiddenRequests.push(url.origin + path); await route.abort(); return; }
    const asset = localStatic && assets.get(path);
    if (asset) return route.fulfill({ status: 200, contentType: asset.type, body: asset.bytes });
    if (!path.startsWith('/api/fusion/') || path === '/api/fusion/session') { await route.continue(); return; }
    const json = value => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value) });
    if (path === '/api/fusion/config') return json({ protocol, ruleHash, dataClass: 'fictional', supportedIndicators: ['U001'], modelRoute: 'disabled', features: { recordSplit: false, autoPreparation: false } });
    if (path === '/api/fusion/classes' && request.method() === 'POST') {
      const { localSessionId } = request.postDataJSON(), classId = 'fictional-entry-' + (bindings.size + 1);
      const binding = { enabled: true, dataClass: 'fictional', localSessionId, ruleHash, classId, contextVersion: 'fixture-context-v1' };
      bindings.set(classId, binding); return json(binding);
    }
    const [, classId, suffix] = path.match(/^\/api\/fusion\/classes\/([^/]+)(.*)$/) || [];
    const binding = bindings.get(classId);
    if (binding && !suffix) return json({ protocol, ...binding, role: 'teacher', closed: false, observerCount: 0, supportedIndicators: ['U001'] });
    if (binding && suffix === '/changes') return json({ protocol, changes: [], next_cursor: 0, has_more: false });
    if (binding && suffix === '/sources') return json({ protocol, classId, sources: [] });
    if (binding && suffix === '/record-events') return json({ protocol, receipts: request.postDataJSON().events.map(event => ({ event_id: event.event_id, accepted: true })) });
    report.forbiddenRequests.push(path); await route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"TEST_PROVIDER_DISABLED"}' });
  });
  const by = id => page.getByTestId(id);
  const settled = () => page.waitForFunction(() => document.querySelector('.m027-card-portal')?.dataset.entry === 'settled');
  const readLocal = () => page.evaluate(async () => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs');
    const store = await openObservationStore();
    try {
      const ids = await store.listSessionIds(), rows = [];
      for (const id of ids) { const row = await store.read(id); rows.push({ id, snapshot: row.envelope.snapshot, blobs: row.blobs.size }); }
      return rows;
    } finally { store.close(); }
  });
  try {
    await page.goto(origin + '/m027-connect.html#member=' + fixture.credentials.first.token);
    await page.locator('[data-action="create"]').first().waitFor(); await settled();
    await page.locator('[data-action="create"]').first().click(); await page.locator('#class-name').fill('虚构访谈入口回归');
    await page.locator('[data-panel-ok]').click(); await settled();
    await page.locator('[data-action="objects"]:visible').first().click(); await page.locator('#candidate-names').fill('蓝01');
    await page.locator('[data-panel-ok]').click(); await settled();
    await page.locator('.candidate-card').first().click(); await page.locator('[data-action="go"]').click();
    await by('fusion-workspace').waitFor();
    check('actual workbench GO reaches the shared observation workspace', await by('record-button').isVisible());
    check('complete product dependency graph loaded without errors', report.errors.length === 0 && !report.requestsFailed.length && !report.assetFailures.length);
    await by('interview-entry').locator('summary').click(); await by('interview-more-open').click(); await by('interview-start').waitFor();
    check('More opens dedicated interview and locks short recording', await by('record-button').isDisabled());
    await by('interview-start').click();
    await page.waitForFunction(() => /正在录音/.test(document.querySelector('[data-testid="interview-status"]').textContent));
    await page.waitForFunction(() => Number(document.querySelector('[data-testid="interview-status"]')?.dataset.savedChunks) > 0, null, { timeout: 12000 });
    await by('interview-close').click(); await by('interview-save-close').click(); await by('interview-dialog').waitFor({ state: 'detached' });
    check('stop/save returns to short observation without ending classroom', await by('fusion-workspace').isVisible() && await by('record-button').isEnabled());
    const savedInterview = await page.evaluate(async () => {
      const request = indexedDB.open('kdl-interviews-v1');
      const db = await new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
      const tx = db.transaction('sessions'), all = tx.objectStore('sessions').getAll();
      const rows = await new Promise((resolve, reject) => { all.onsuccess = () => resolve(all.result); all.onerror = () => reject(all.error); });
      db.close(); return rows;
    });
    check('full entry saved one stopped local interview', savedInterview.length === 1 && savedInterview[0].status === 'stopped' && savedInterview[0].chunkCount > 0);
    await page.screenshot({ path: resolve(output, 'returned-to-short-observation.png') }); report.screenshots.push('returned-to-short-observation.png');
    const record = by('record-button');
    if (!(await record.textContent()).includes('按住')) await record.click();
    await page.waitForFunction(() => document.querySelector('[data-testid="record-button"]').closest('[data-phase]')?.dataset.phase === 'ready');
    await record.focus(); await page.keyboard.down(' ');
    await page.waitForFunction(() => document.querySelector('[data-testid="record-button"]').getAttribute('aria-pressed') === 'true');
    await page.waitForTimeout(1100); await page.keyboard.up(' ');
    await page.waitForFunction(() => document.querySelector('[data-pending-id]'), null, { timeout: 12000 });
    await page.waitForFunction(() => document.querySelector('[data-testid="recorder"]')?.dataset.phase === 'ready');
    const first = (await readLocal())[0];
    const firstCapture = first.snapshot.session.pendingCaptures[0] || first.snapshot.session.activeCapture;
    const firstAttempt = firstCapture?.attempts?.at(-1);
    check('short observation still starts on hold and saves on release', first.blobs === 1 && firstAttempt?.durationMs >= 800 && firstAttempt.durationMs < 25000 && firstAttempt.endReason === 'released',
      { blobs: first.blobs, durationMs: firstAttempt?.durationMs, endReason: firstAttempt?.endReason });
    // Clear the pending text through the existing manual-entry flow. This is
    // explicitly human test text, not an invented ASR response.
    const pendingId = await page.locator('[data-pending-id]').first().getAttribute('data-pending-id');
    await by('manual-' + pendingId).click(); await by('record-text-input').fill('虚构蓝01完成一次传球。');
    await by('save-record-text').click(); await page.locator('[data-pending-id]').waitFor({ state: 'detached' });
    const blobsBeforeMaximum = (await readLocal())[0].blobs;
    await record.focus(); await page.keyboard.down(' ');
    await page.waitForFunction(() => document.querySelector('[data-testid="record-button"]').getAttribute('aria-pressed') === 'true');
    await page.waitForFunction(() => document.querySelector('[data-testid="recorder"]')?.dataset.phase !== 'recording', null, { timeout: 35000 });
    await page.keyboard.up(' ');
    await page.waitForFunction(() => document.querySelector('[data-testid="recorder"]')?.dataset.phase === 'ready');
    await page.waitForFunction(() => document.querySelector('[data-pending-id]'));
    const second = (await readLocal())[0], maximum = second.snapshot.session.activeCapture?.attempts?.at(-1);
    check('unchanged 25-second safety stop preserves the original and requires a choice', second.blobs === blobsBeforeMaximum + 1 && maximum?.durationMs >= 25000 && maximum.durationMs < 28000 && maximum.endReason === 'max_duration_reached' && second.snapshot.session.activeCapture?.phase === 'awaiting_user_choice',
      { blobs: second.blobs, durationMs: maximum?.durationMs, endReason: maximum?.endReason });
    await page.screenshot({ path: resolve(output, 'short-observation-25-second-limit.png') }); report.screenshots.push('short-observation-25-second-limit.png');
    check('real ASR was never invoked', fixture.forbiddenAsrCalls === 0);
    check('no page exceptions or external service request', report.errors.length === 0 && report.forbiddenRequests.length === 0);
  } catch (error) {
    report.failure = error.message;
    report.uiState = await page.evaluate(() => ({ shortPhase: document.querySelector('[data-testid="recorder"]')?.dataset.phase,
      shortLabel: document.querySelector('[data-testid="record-button"]')?.textContent,
      interview: document.querySelector('[data-testid="interview-status"]')?.textContent })).catch(() => null);
    await page.screenshot({ path: resolve(output, 'failure.png'), fullPage: true }).catch(() => {}); throw error;
  } finally {
    await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify({ evidence: output, checks: report.checks.length }));
  }
});
