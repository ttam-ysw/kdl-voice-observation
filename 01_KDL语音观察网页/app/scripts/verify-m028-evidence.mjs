import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { appRoot } from './files.mjs';
import { buildCurrentObservation } from './current-observation.mjs';
import { localAssets } from './m014-local.mjs';
import { inspectStoredZip } from '../data/zip-archive.mjs';
import { browserDependencies, createEvidenceBrowserFixture, evidenceMembers, fictionalEvidenceText } from '../tests/m028/evidence-browser-fixture.mjs';

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const output = resolve(process.env.KDL_M028_EVIDENCE_VERIFY_OUTPUT || resolve(appRoot, 'evidence/m028-evidence', stamp));
const outputDirectory = resolve(appRoot, 'dist-current-observation-evidence-check');
const mode = process.env.KDL_M028_EVIDENCE_VERIFY_MODE || 'core';
assert.ok(['core', 'restart_export', 'disabled', 'access_race'].includes(mode), 'recognized verification mode');
await mkdir(output, { recursive: true });
const report = { checkedAt: new Date().toISOString(), mode,
  environment: 'LOCAL_HTTPS_SHARED_EVIDENCE_SQLITE_BROWSER_FICTIONAL_CLASSIFIER',
  limitations: ['Desktop Chromium with simulated microphone and phone viewports; no physical device acceptance.',
    'Real MediaRecorder, IndexedDB, HTTPS gateway, SQLite and downloaded files; no real student data, paid ASR, real DeepSeek, cloud requests or deployment. Deterministic fixture classification verifies plumbing only.',
    'Loopback certificate is accepted only in test browser contexts; no installed trust changes.'],
  checks: [], errors: [], networkFailures: [], injectedFailures: [], resourceHttpErrors: [], blockedRequests: [], screenshots: [], downloads: [] };
let fixture, browser, builtAssets;
const localStatic = process.env.KDL_UI_LOCAL_STATIC_ASSETS === '1';
if (localStatic) report.limitations.push('Static assets are fulfilled from the hash-verified build to avoid Windows ephemeral-port exhaustion; auth, commands, audio and SQLite still use real loopback HTTPS.');
const pages = [], injectedRequests = new WeakSet(), releaseHeldResponses = [];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const by = (page, id) => page.getByTestId(id);
const check = (name, pass, detail) => {
  report.checks.push({ name, pass: Boolean(pass), ...(detail === undefined ? {} : { detail }) });
  writeFileSync(resolve(output, 'browser-report.json'), JSON.stringify(report, null, 2) + '\n');
  assert.ok(pass, name);
};
async function waitFor(predicate, description, timeout = 15000) {
  const start = Date.now();
  while (!await predicate()) { if (Date.now() - start >= timeout) throw Error('Timed out: ' + description); await new Promise(done => setTimeout(done, 90)); }
}
// Only static loading is bounded to avoid Windows loopback short-connection
// exhaustion. Concurrent business requests and fault injection stay unmodified.
let staticRequests = 0;
const staticWaiters = [], staticReleases = new WeakMap();
async function takeStaticSlot(request) {
  if (staticRequests >= 1) await new Promise(done => staticWaiters.push(done));
  staticRequests++; staticReleases.set(request, () => { staticRequests--; staticReleases.delete(request); staticWaiters.shift()?.(); });
  await new Promise(done => setTimeout(done, 50));
}
function finishRequest(request) { staticReleases.get(request)?.(); }
function observePage(page, member) {
  pages.push(page); page.setDefaultTimeout(15000);
  page.on('pageerror', error => report.errors.push({ member, message: error.message }));
  page.on('requestfailed', request => {
    const item = { member, path: new URL(request.url()).pathname, error: request.failure()?.errorText };
    (injectedRequests.has(request) ? report.injectedFailures : report.networkFailures).push(item);
  });
  page.on('requestfinished', finishRequest); page.on('requestfailed', finishRequest);
  page.on('response', response => {
    const path = new URL(response.url()).pathname;
    if (/\.(?:css|js|mjs)$/.test(path) && response.status() >= 400) report.resourceHttpErrors.push({ member, path, status: response.status() });
  });
}
async function read(page, path = '/api/online/workspace') {
  return page.evaluate(async target => {
    const response = await fetch(target, { headers: { 'x-kdl-request': '1' }, credentials: 'same-origin', cache: 'no-store' });
    return { status: response.status, body: await response.json() };
  }, path);
}
async function command(page, name, payload) {
  return page.evaluate(async ({ name, payload, operationId }) => {
    const headers = { 'x-kdl-request': '1' }, session = await (await fetch('/api/online/session', { headers })).json();
    const state = await (await fetch('/api/online/workspace', { headers })).json();
    const response = await fetch('/api/online/commands', { method: 'POST', credentials: 'same-origin',
      headers: { ...headers, 'content-type': 'application/json', 'x-csrf-token': session.csrfToken },
      body: JSON.stringify({ operationId, expectedRevision: state.revision, command: name, payload }) });
    return { status: response.status, body: await response.json() };
  }, { name, payload, operationId: randomUUID() });
}
async function accepted(page, name, payload) { const result = await command(page, name, payload); assert.equal(result.status, 200, name + ': ' + JSON.stringify(result.body)); return result.body.result; }
async function mutation(page, path, method, body, csrf) {
  return page.evaluate(async ({ path, method, body, csrf }) => {
    const headers = { 'x-kdl-request': '1' }, session = await (await fetch('/api/online/session', { headers })).json();
    const response = await fetch(path, { method, headers: { ...headers, 'content-type': 'application/json', 'x-csrf-token': csrf ?? session.csrfToken }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  }, { path, method, body, csrf });
}
async function audio(page, id, range) {
  return page.evaluate(async ({ id, range }) => {
    const response = await fetch('/api/online/materials/' + id + '/audio', { headers: { 'x-kdl-request': '1', ...(range ? { range } : {}) } });
    const bytes = new Uint8Array(await response.arrayBuffer());
    const sha256 = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(v => v.toString(16).padStart(2, '0')).join('');
    return { status: response.status, bytes: [...bytes], sha256, mimeType: response.headers.get('content-type'), cacheControl: response.headers.get('cache-control'), range: response.headers.get('content-range') };
  }, { id, range });
}
async function localAudio(page) {
  return page.evaluate(async () => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs'); const store = await openObservationStore();
    try {
      const result = [];
      for (const id of (await store.listSessionIds()).filter(id => id.startsWith('online-'))) {
        const saved = await store.read(id), blobs = [];
        for (const [key, blob] of saved.blobs) blobs.push({ key, byteLength: blob.bytes.byteLength,
          sha256: [...new Uint8Array(await crypto.subtle.digest('SHA-256', blob.bytes))].map(v => v.toString(16).padStart(2, '0')).join('') });
        result.push({ id, blobs, records: saved.envelope.snapshot.records, session: saved.envelope.snapshot.session });
      }
      return result;
    } finally { store.close(); }
  });
}
async function capture(page, count) {
  await by(page, 'record-button').waitFor();
  if (!(await by(page, 'record-button').textContent()).includes('按住')) await by(page, 'record-button').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="record-button"]')?.textContent.includes('按住'));
  await by(page, 'record-button').focus(); await page.keyboard.down(' ');
  await page.waitForFunction(() => document.querySelector('[data-testid="record-button"]')?.getAttribute('aria-pressed') === 'true');
  await page.waitForTimeout(1200); await page.keyboard.up(' ');
  await waitFor(async () => (await localAudio(page)).reduce((sum, item) => sum + item.blobs.length, 0) >= count, 'original audio ' + count + ' saved locally');
  await waitFor(async () => await by(page, 'back-workbench').isEnabled(), 'capture UI recovers');
}
async function manual(page, text) {
  const button = page.locator('[data-testid^="manual-"]').filter({ hasText: '手动输入' }).last();
  await button.click(); await by(page, 'record-text-input').fill(text); await by(page, 'save-record-text').click();
  await waitFor(async () => !await by(page, 'record-text-input').count(), 'manual original saved');
  await waitFor(async () => (await localAudio(page)).some(item => item.records.some(record => record.rawText === text)), 'manual original archived in ledger');
}
async function refresh(page) { const button = await by(page, 'online-refresh').isVisible() ? by(page, 'online-refresh') : page.locator('[data-action=refresh-online]'); await button.click(); await waitFor(() => button.isEnabled(), 'workspace refresh'); }
async function openClass(page, classId) { await by(page, 'online-tab-local').click(); await refresh(page); await by(page, 'online-card-' + classId).click(); await by(page, 'online-main').waitFor(); }
async function materialsDialog(page) { await by(page, 'online-materials').click(); await by(page, 'online-materials-dialog').waitFor(); }
async function refreshMaterials(page) { await by(page, 'online-materials-refresh').click(); await waitFor(async () => await by(page, 'online-materials-refresh').isEnabled(), 'materials refresh'); }
async function screenshot(page, name) { await page.screenshot({ path: resolve(output, name + '.png'), fullPage: true }); report.screenshots.push(name + '.png'); }
async function layout(page, name) {
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: width === 320 ? 568 : width === 390 ? 844 : 932 });
    check(name + ' has no horizontal overflow at ' + width, await page.evaluate(() => {
      const dialog = document.querySelector('[data-testid="online-materials-dialog"]');
      return document.documentElement.scrollWidth <= innerWidth + 1 && (!dialog || dialog.scrollWidth <= dialog.clientWidth + 1);
    }));
    check(name + ' visible controls have 44px touch targets at ' + width, await page.evaluate(() =>
      [...document.querySelectorAll('[data-testid="online-materials-dialog"] button')].filter(node => node.getClientRects().length)
        .every(node => node.getBoundingClientRect().height >= 43.5)));
    await screenshot(page, name + '-' + width);
  }
  await page.setViewportSize({ width: 390, height: 844 });
}
async function download(page, testId, label) {
  if (!await by(page, testId).isVisible()) await by(page, 'online-material-tools-toggle').click();
  const waiting = page.waitForEvent('download'); await by(page, testId).click(); const item = await waiting;
  const filename = item.suggestedFilename(); assert.ok(!/[\\/]/.test(filename), 'download name is a filename');
  const path = resolve(output, label + '-' + filename); await item.saveAs(path); const bytes = await readFile(path);
  report.downloads.push({ name: filename, evidence: label + '-' + filename, byteLength: bytes.length, sha256: hash(bytes) });
  const entries = inspectStoredZip(bytes), plain = entries.find(entry => entry.name === 'materials.txt');
  assert.ok(plain, 'every shared package includes its readable text snapshot');
  return { filename, bytes, text: new TextDecoder().decode(plain.bytes), entries };
}
async function edit(page, captureId, text) {
  await by(page, 'online-material-edit-' + captureId).click(); await by(page, 'online-material-edit-text').fill(text);
  await by(page, 'online-material-edit-save').click();
  await waitFor(async () => !await by(page, 'online-material-edit-text').count(), 'shared text revision saved');
}

const sourceFor = material => ({ materialId: material.id, version: material.version,
  text: material.effectiveText ?? material.firstTranscript.text, sha256: hash(Buffer.from(material.effectiveText ?? material.firstTranscript.text)) });
function humanUnit(material, id, studentId, indicatorId, quote, audioRange = null) {
  const source = sourceFor(material), start16 = source.text.indexOf(quote); assert.ok(start16 >= 0);
  const start = [...source.text.slice(0, start16)].length, end = start + [...quote].length;
  return { id, subjectIds: [studentId], indicatorIds: [indicatorId], sourceType: 'observer_description', status: 'human_modified', audio: audioRange,
    source_refs: [{ record_id: material.id, raw_revision: material.version, start, end, quote, text_sha256: source.sha256, offset_unit: 'unicode_code_points' }] };
}
async function evidenceView(page) {
  await by(page, 'online-view-evidence').click(); await by(page, 'online-evidence-view').waitFor();
}
async function selectSourceText(page, quote) {
  await by(page, 'online-evidence-source-text').evaluate((node, quote) => {
    const start = node.value.indexOf(quote); if (start < 0) throw Error('Fictional quote missing from source');
    node.focus(); node.setSelectionRange(start, start + quote.length);
  }, quote);
  await by(page, 'online-evidence-use-selection').click();
}

// Delay a genuine local HTTPS response after it was read from the test server.
// This is transport fault injection only; product state and rendering stay real.
async function holdResponse(page, routePath, { expectedAbort = false } = {}) {
  let release, ready = false, failure, captured, finished = false;
  const gate = new Promise(resolve => { release = resolve; }); releaseHeldResponses.push(release);
  const handler = async route => {
    if (expectedAbort) injectedRequests.add(route.request());
    try {
      const response = await route.fetch({ headers: { ...route.request().headers(), 'sec-fetch-site': 'same-origin' } });
      assert.equal(response.status(), 200, 'delayed response comes from a successful real server request');
      const body = await response.body(); captured = { status: response.status(), byteLength: body.length };
      ready = true; await gate;
      try { await route.fulfill({ response, body }); }
      catch (error) { if (!expectedAbort) throw error; captured.releaseAfterAbort = true; }
    } catch (error) { failure = error; ready = true; }
    finally { finished = true; }
  };
  await page.route(routePath, handler);
  return {
    async ready() { await waitFor(() => ready, 'genuine response is held'); if (failure) throw failure; return captured; },
    async release() { release(); await waitFor(() => finished, 'held response released'); await page.unroute(routePath, handler); if (failure) throw failure; }
  };
}

try {
  const manifest = await buildCurrentObservation({ outputDirectory }); report.buildSha256 = manifest.sha256;
  builtAssets = await localAssets({ outputDirectory });
  fixture = await createEvidenceBrowserFixture({ ...builtAssets, classifierMode: mode === 'disabled' ? 'disabled' : 'deterministic' });
  const { chromium, executablePath } = browserDependencies(); report.browserExecutable = executablePath;
  browser = await chromium.launch({ headless: true, executablePath, args: ['--disable-background-networking', '--no-proxy-server', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  async function login(name, { apiOnly = false } = {}) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce',
      ignoreHTTPSErrors: true, locale: 'zh-CN', timezoneId: 'Asia/Shanghai', permissions: ['microphone'], acceptDownloads: true });
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin === fixture.origin) {
        const asset = localStatic && builtAssets.assets.get(url.pathname);
        if (asset) return route.fulfill({ status: 200, contentType: asset.type, body: asset.bytes });
        if (!url.pathname.startsWith('/api/') && url.pathname !== '/m025-connect') await takeStaticSlot(route.request());
        try { return await route.continue(); } catch (error) { finishRequest(route.request()); throw error; }
      }
      if (url.protocol === 'blob:') return route.continue();
      report.blockedRequests.push({ protocol: url.protocol, host: url.hostname }); return route.abort();
    });
    const page = await context.newPage(); observePage(page, name);
    if (apiOnly) {
      const response = await context.request.post(fixture.origin + '/m025-connect', {
        headers: { 'x-kdl-request': '1', 'sec-fetch-site': 'same-origin', origin: fixture.origin }, data: { token: fixture.credentials[name].token } });
      assert.equal(response.status(), 200, 'fictional API-only account connects');
      await page.goto(fixture.origin + '/healthz'); return page;
    }
    await page.goto(fixture.origin + '/#member=' + fixture.credentials[name].token);
    await by(page, 'workbench').waitFor(); await page.locator('[data-action=refresh-online]').waitFor();
    check(name + ' current entry stylesheets loaded', await page.evaluate(() => [...document.querySelectorAll('link[rel="stylesheet"]')].every(link => Boolean(link.sheet))));
    return page;
  }
  const admin = await login('admin', { apiOnly: true }), author = await login('author');
  const reader = mode === 'core' ? await login('reader') : await login('reader', { apiOnly: true });
  const roster = await accepted(admin, 'saveRoster', { schoolName: '虚构证据验证学校', className: '虚构三年级班',
    students: [{ number: '1', name: '虚构学生甲' }, { number: '2', name: '虚构学生乙' }] });
  const classroom = await accepted(admin, 'createClass', { title: '虚构分类与引用课堂', rosterId: roster.id,
    studentIds: roster.students.map(item => item.id), plannedStartAt: new Date(Date.now() - 60000).toISOString(),
    plannedEndAt: new Date(Date.now() + 3600000).toISOString(), indicatorIds: ['U003', 'U017'], visibility: 'public' });
  const classId = classroom.id, materialListPath = '/api/online/classes/' + classId + '/materials';
  for (const page of [admin, author, reader]) await accepted(page, 'joinClass', { classId });
  await accepted(author, 'claimStudents', { classId, studentIds: [roster.students[0].id] });
  await openClass(author, classId); await by(author, 'online-go').click(); await by(author, 'back-workbench').waitFor();
  await capture(author, 1); await manual(author, fictionalEvidenceText);
  await waitFor(async () => (await read(author, materialListPath)).body.materials?.some(item => item.audioReady && item.firstTranscript?.text === fictionalEvidenceText), 'audio and manual first text reach shared store');
  const material = (await read(author, materialListPath)).body.materials[0], path = '/api/online/materials/' + material.id;
  const originalHash = material.source.audio.sha256;
  check('classification source comes from actual saved synthetic audio and manual first text', (await localAudio(author)).flatMap(item => item.blobs).some(item => item.sha256 === originalHash) &&
    material.firstTranscript.textSource === 'manual' && material.studentIds[0] === roster.students[0].id);
  await by(author, 'back-workbench').click(); await by(author, 'online-go').waitFor();

  if (mode === 'disabled') {
    await fixture.evidence.idle(); const before = (await read(author, path + '/evidence')).body;
    check('unconfigured model reports unavailable without creating a job', before.available === false && before.status === 'unavailable' && before.jobs.length === 0 && fixture.classifierCalls.length === 0);
    await materialsDialog(author); await evidenceView(author);
    check('unconfigured model action is disabled with a visible explanation', await by(author, 'online-evidence-classify-' + material.id).isDisabled() &&
      (await by(author, 'online-evidence-view').textContent()).includes('尚未配置'));
    const refused = await mutation(author, path + '/classification', 'POST', { operationId: randomUUID(), expectedSourceVersion: material.version, expectedRevision: 0 });
    check('server refuses explicit model request when configuration is absent', refused.status === 503 && refused.body.error.code === 'ONLINE_EVIDENCE_UNAVAILABLE');
    await by(author, 'online-evidence-new-' + material.id).click();
    await selectSourceText(author, '2号同学丢球后立刻回追');
    await by(author, 'online-evidence-student-' + roster.students[1].id).check(); await by(author, 'online-evidence-indicator-U003').check();
    await by(author, 'online-evidence-save').click(); await waitFor(async () => !await by(author, 'online-evidence-source-text').count(), 'manual evidence works without model');
    const manualOnly = (await read(author, path + '/evidence')).body;
    check('manual evidence remains available without enabling or charging a model', manualOnly.current.origin === 'human' && manualOnly.current.units[0].status === 'human_modified' &&
      manualOnly.jobs.length === 0 && fixture.classifierCalls.length === 0);
    await screenshot(author, 'model-disabled-manual-evidence-390');
  } else {
    await waitFor(async () => (await read(author, path + '/evidence')).body.status === 'complete', 'automatic deterministic fixture classification completes');
    let bundle = (await read(author, path + '/evidence')).body, unit = bundle.current.units[0];
    check('automatic classifier output is explicitly a candidate with no invented audio alignment', unit.status === 'candidate' && unit.audio === null &&
      bundle.current.origin === 'model' && bundle.current.model.actualModel === 'fixture-deterministic-not-real' && fixture.classifierCalls.length === 1);
    check('evidence object is independent of the author assignment and has an exact source reference', unit.subjectIds[0] === roster.students[1].id &&
      unit.subjectIds[0] !== material.studentIds[0] && unit.source_refs[0].quote === [...fictionalEvidenceText].slice(unit.source_refs[0].start, unit.source_refs[0].end).join('') &&
      unit.source_refs[0].raw_revision === material.version && unit.source_refs[0].text_sha256 === sourceFor(material).sha256);
    if (mode === 'access_race') {
      await materialsDialog(author); await evidenceView(author);
      await author.evaluate(() => {
        globalThis.__evidencePlaybackEvents = [];
        document.addEventListener('play', event => {
          if (event.target instanceof HTMLMediaElement) globalThis.__evidencePlaybackEvents.push(event.target.dataset.testid || 'media');
        }, true);
      });
      await by(author, 'online-evidence-source-' + unit.id).click();
      const delayedEvidenceAudio = await holdResponse(author, '**' + path + '/audio');
      await by(author, 'online-evidence-play').click(); await delayedEvidenceAudio.ready();
      await by(author, 'online-view-materials').click(); await delayedEvidenceAudio.release(); await author.waitForTimeout(250);
      check('late evidence audio cannot start hidden playback after switching to materials', await author.evaluate(() =>
        globalThis.__evidencePlaybackEvents.length === 0 && !document.querySelector('[data-testid="online-evidence-audio"]') &&
        [...document.querySelectorAll('audio')].every(node => node.paused)));

      const delayedMaterialAudio = await holdResponse(author, '**' + path + '/audio');
      await by(author, 'online-material-play-' + material.id).click(); await delayedMaterialAudio.ready();
      await by(author, 'online-view-evidence').click(); await delayedMaterialAudio.release();
      await waitFor(async () => await by(author, 'online-material-play-' + material.id).isEnabled(), 'late material audio handler finishes');
      check('late material audio cannot start hidden playback after switching to evidence', await author.evaluate(() =>
        globalThis.__evidencePlaybackEvents.length === 0 && [...document.querySelectorAll('audio')].every(node => node.paused && !node.getAttribute('src'))));

      await by(author, 'online-evidence-back').click();
      const delayedRead = await holdResponse(author, '**/api/online/classes/' + classId + '/evidence', { expectedAbort: true });
      await by(author, 'online-materials-refresh').click(); await delayedRead.ready();
      await by(author, 'online-evidence-source-' + unit.id).click();
      await by(author, 'online-evidence-edit-' + unit.id).click();
      check('editor remains accessible while an older refresh response is delayed', await by(author, 'online-evidence-source-text').inputValue() === fictionalEvidenceText);
      let deniedRequests = 0;
      const deniedPath = '**' + path + '/evidence-revisions';
      await author.route(deniedPath, async route => {
        deniedRequests++;
        report.injectedFailures.push({ member: 'author', path: path + '/evidence-revisions', status: 403, reason: 'Controlled permission revocation response during an older held read; real server permission checks are covered separately.' });
        await route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: { code: 'ONLINE_EVIDENCE_FORBIDDEN', message: '虚构测试：课堂资料权限已撤销。' } }) });
      });
      await by(author, 'online-evidence-save').click();
      await waitFor(async () => (await by(author, 'online-materials-status').textContent()).includes('访问状态已变化'), 'permission failure clears protected views');
      check('permission failure immediately clears original material and evidence editor', deniedRequests === 1 &&
        !await by(author, 'online-material-' + material.id).count() && !await by(author, 'online-evidence-source-text').count() && !await by(author, 'online-evidence-unit-' + unit.id).count());
      await delayedRead.release();
      await waitFor(async () => await by(author, 'online-materials-refresh').isEnabled(), 'stale refresh settles after revocation');
      await author.waitForTimeout(200);
      check('late successful read cannot repopulate material or evidence after permission failure', !await by(author, 'online-material-' + material.id).count() &&
        !await by(author, 'online-evidence-unit-' + unit.id).count() && !(await by(author, 'online-materials-dialog').textContent()).includes(fictionalEvidenceText));
      check('only intentionally cancelled held requests were treated as injected failures', report.injectedFailures.every(item =>
        item.status === 403 || (item.path === '/api/online/classes/' + classId + '/evidence' && item.error === 'net::ERR_ABORTED')));
      await screenshot(author, 'revoked-access-stays-cleared-390');
      await author.unroute(deniedPath);
    } else if (mode === 'restart_export') {
      const quote = '1号同学🙂提醒队友向后补位', range = { startMs: 300, endMs: 800, method: 'manual' };
      const correction = humanUnit(material, unit.id, roster.students[0].id, 'U017', quote, range);
      const saved = await mutation(author, path + '/evidence-revisions', 'POST', { operationId: randomUUID(), expectedSourceVersion: material.version,
        expectedRevision: bundle.revision, units: [correction], reason: '虚构持久化验证' }); assert.equal(saved.status, 200);
      const snapshot = (await read(author, path + '/evidence')).body;
      await accepted(admin, 'closeClass', { classId, confirmation: 'END_CLASS' }); await accepted(author, 'observationAction', { classId, action: 'complete' });
      for (const context of browser.contexts()) await context.close();
      await fixture.restartServer(); const reopened = await login('reader');
      const restored = (await read(reopened, path + '/evidence')).body;
      check('SQLite restart preserves exact evidence batches, versions and source references', JSON.stringify(restored) === JSON.stringify(snapshot));
      check('reopening the evidence store does not repeat completed model work', fixture.classifierCalls.length === 1);
      await openClass(reopened, classId); await materialsDialog(reopened); await evidenceView(reopened);
      await by(reopened, 'online-evidence-source-' + unit.id).click();
      check('reopened read-only source view highlights the stored Unicode quote', await by(reopened, 'online-evidence-mark').textContent() === quote);
      await by(reopened, 'online-evidence-play').click();
      await waitFor(async () => await by(reopened, 'online-evidence-audio').evaluate(node => node.currentTime > 0), 'reopened manually aligned original plays');
      await layout(reopened, 'reopened-evidence-source');
      const plain = await download(reopened, 'online-export-text', 'reopened-evidence-text');
      const archive = await download(reopened, 'online-export-audio', 'reopened-evidence-audio');
      const index = JSON.parse(new TextDecoder().decode(archive.entries.find(item => item.name === 'source-index.json').bytes));
      check('text export includes evidence object, indicator, source and text version', plain.text.includes(quote) && plain.text.includes('U017') && plain.text.includes(material.id) && plain.text.includes('人工修订'));
      check('audio ZIP retains original bytes and complete evidence revision history', archive.entries.some(item => /^audio_/.test(item.name) && hash(item.bytes) === originalHash) &&
        index.evidenceBundles.some(item => item.materialId === material.id && item.history.length === 2 && item.current.units[0].audio.startMs === 300));
    } else {
      await openClass(reader, classId); await materialsDialog(reader); await evidenceView(reader);
      await by(reader, 'online-evidence-student').selectOption(roster.students[1].id);
      check('reader filters by the described student rather than the recorder assignment', await by(reader, 'online-evidence-unit-' + unit.id).isVisible());
      await by(reader, 'online-evidence-student').selectOption(roster.students[0].id);
      check('assignment student does not wrongly receive another student evidence', !await by(reader, 'online-evidence-unit-' + unit.id).count());
      await by(reader, 'online-evidence-student').selectOption(roster.students[1].id); await by(reader, 'online-evidence-indicator').selectOption('U003');
      check('indicator filter retains the matching classification candidate', await by(reader, 'online-evidence-unit-' + unit.id).isVisible());
      await by(reader, 'online-evidence-source-' + unit.id).click();
      check('source view highlights only the exact classified quote', await by(reader, 'online-evidence-mark').textContent() === unit.source_refs[0].quote &&
        await by(reader, 'online-evidence-source-version-text').textContent() === fictionalEvidenceText);
      check('unknown audio alignment is shown honestly before manual localization', (await by(reader, 'online-evidence-view').textContent()).includes('片段时间待定位'));
      await by(reader, 'online-evidence-back').click();
      check('returning from source retains both evidence filters', await by(reader, 'online-evidence-student').inputValue() === roster.students[1].id &&
        await by(reader, 'online-evidence-indicator').inputValue() === 'U003');
      check('another observer receives no evidence edit control', !await by(reader, 'online-evidence-edit-' + unit.id).count());
      const denied = await mutation(reader, path + '/evidence-revisions', 'POST', { operationId: randomUUID(), expectedSourceVersion: material.version, expectedRevision: bundle.revision, units: [unit] });
      check('server also rejects another observer evidence edits', denied.status === 403);

    await materialsDialog(author); await evidenceView(author);
    await by(author, 'online-evidence-source-' + unit.id).click(); await by(author, 'online-evidence-edit-' + unit.id).click();
      const quote = '1号同学🙂提醒队友向后补位';
      await selectSourceText(author, quote);
      await by(author, 'online-evidence-student-' + roster.students[1].id).uncheck(); await by(author, 'online-evidence-student-' + roster.students[0].id).check();
      await by(author, 'online-evidence-indicator-U003').uncheck(); await by(author, 'online-evidence-indicator-U017').check();
      await by(author, 'online-evidence-audio-start').fill('0.3'); await by(author, 'online-evidence-audio-end').fill('0.8');
      await by(author, 'online-evidence-preview').click();
      await waitFor(async () => await by(author, 'online-evidence-audio').evaluate(node => node.currentTime > 0), 'manual range preview starts only after explicit click');
      const playback = await by(author, 'online-evidence-audio').evaluate(node => ({ startMs: Number(node.dataset.rangeStartMs),
        endMs: Number(node.dataset.rangeEndMs), durationMs: Number.isFinite(node.duration) ? node.duration * 1000 : null }));
      check('range preview reports bounded context without expanding the evidence', (await by(author, 'online-evidence-view').textContent()).includes('0.0–') &&
        (await by(author, 'online-evidence-view').textContent()).includes('引用范围不变') && playback.startMs === 0 && playback.endMs > 800 &&
        Math.abs(playback.endMs - Math.min(material.source.durationMs, playback.durationMs ?? Infinity)) <= 1);
      await by(author, 'online-evidence-save').click(); await waitFor(async () => !await by(author, 'online-evidence-source-text').count(), 'human citation revision saved');
      bundle = (await read(author, path + '/evidence')).body; const human = bundle.current, changed = human.units[0];
      check('author changes object, indicator and source selection in a separate human version', human.origin === 'human' && human.actorId === evidenceMembers.author &&
        changed.status === 'human_modified' && changed.subjectIds[0] === roster.students[0].id && changed.indicatorIds[0] === 'U017' &&
        changed.source_refs[0].quote === quote && changed.source_refs[0].end - changed.source_refs[0].start === [...quote].length && bundle.history.length === 2);
      check('manual audio bounds remain exact despite playback context padding', changed.audio.startMs === 300 && changed.audio.endMs === 800 && changed.audio.method === 'manual');
      await by(author, 'online-evidence-source-' + unit.id).click();
      check('revised Unicode source selection highlights exactly through a surrogate-pair character', await by(author, 'online-evidence-mark').textContent() === quote);
      await layout(author, 'evidence-human-source'); await by(author, 'online-evidence-back').click();

      fixture.holdNextClassification();
      const revisedText = fictionalEvidenceText + '补充：两位同学在之后继续参与比赛。';
      const textResponse = await mutation(admin, path + '/revisions', 'POST', { operationId: randomUUID(), expectedVersion: material.version, text: revisedText });
      assert.equal(textResponse.status, 200);
      await waitFor(() => fixture.heldClassification, 'new text starts a deliberately delayed fixture classification');
      const whileRunning = (await read(author, path + '/evidence')).body;
      check('changing text invalidates old classifications instead of reusing old offsets', whileRunning.current === null && whileRunning.history.every(item => item.stale === true));
      await by(reader, 'online-evidence-student').selectOption(''); await by(reader, 'online-evidence-indicator').selectOption(''); await refreshMaterials(reader);
      // The latest stale batch stays directly readable while its replacement
      // is pending; older batches remain in the separate history disclosure.
      await by(reader, 'online-evidence-source-' + unit.id).click();
      check('historical citation uses its own text snapshot and clearly identifies changed source', await by(reader, 'online-evidence-source-version-text').textContent() === fictionalEvidenceText &&
        /历史.{0,8}文字|历史分类使用的文字/.test(await by(reader, 'online-evidence-view').textContent()));
      const heldMark = await by(reader, 'online-evidence-mark').elementHandle();
      const sourceScroll = await by(reader, 'online-materials-dialog').evaluate(node => { node.scrollTop = 60; return node.scrollTop; });
      await reader.waitForTimeout(1800);
      check('pending classification polling preserves an opened source view and its scroll', await heldMark.evaluate(node => node.isConnected) &&
        await by(reader, 'online-materials-dialog').evaluate(node => node.scrollTop) === sourceScroll);
      const revisedMaterial = (await read(admin, path)).body.material;
      const adminUnit = humanUnit(revisedMaterial, unit.id, roster.students[0].id, 'U017', quote, { startMs: 300, endMs: 800, method: 'manual' });
      const revisedEvidence = await mutation(admin, path + '/evidence-revisions', 'POST', { operationId: randomUUID(), expectedSourceVersion: revisedMaterial.version,
        expectedRevision: whileRunning.revision, units: [adminUnit], reason: '虚构管理员在迟到模型返回前修订' }); assert.equal(revisedEvidence.status, 200);
      const humanCurrentId = revisedEvidence.body.current.id;
      fixture.releaseClassification(); await fixture.evidence.idle();
      const afterLate = (await read(author, path + '/evidence')).body;
      check('late model result cannot replace a newer administrator correction', afterLate.current.id === humanCurrentId && afterLate.current.origin === 'human' &&
        afterLate.current.actorId === evidenceMembers.admin && afterLate.jobs.at(-1).status === 'superseded');
      check('late model output remains traceable in stale history', afterLate.history.length === 4 && afterLate.history.at(-1).origin === 'model' && afterLate.history.at(-1).stale === true);
      check('classification and revisions never overwrite first text or original audio', (await read(author, path)).body.material.firstTranscript.text === fictionalEvidenceText &&
        (await audio(author, material.id)).sha256 === originalHash && (await localAudio(author)).flatMap(item => item.blobs).some(item => item.sha256 === originalHash));
      await refreshMaterials(author);
      const exportText = await download(author, 'online-export-text', 'evidence-versions-text');
      const index = JSON.parse(new TextDecoder().decode(exportText.entries.find(item => item.name === 'source-index.json').bytes));
      check('export includes active/historical evidence versions and original source metadata', index.evidenceBundles.some(item => item.materialId === material.id && item.current.id === humanCurrentId && item.history.length === 4) &&
        exportText.text.includes('U017') && exportText.text.includes(quote) && exportText.text.includes('人工核对音频范围 300–800ms'));
      check('fixture model is called only for the two distinct source versions', fixture.classifierCalls.length === 2);
    }
  }
  check('all evidence checks avoided unexpected network, resource and browser failures', report.networkFailures.length === 0 && report.resourceHttpErrors.length === 0 && report.errors.length === 0);
  check('no real ASR, DeepSeek endpoint, model charge or external request was used', fixture.forbiddenAsrCalls === 0 && report.blockedRequests.length === 0);
  report.classifierCalls = fixture.classifierCalls; report.pass = true;
} catch (error) {
  const sanitize = value => Object.values(fixture?.credentials || {}).reduce((text, item) => text.replaceAll(item.token, '[redacted]'), String(value));
  report.pass = false; report.failure = sanitize(error.message); report.stack = sanitize(error.stack); report.pageStates = [];
  report.classifierCalls = fixture?.classifierCalls;
  for (let i = 0; i < pages.length; i++) {
    try { report.pageStates.push(await pages[i].evaluate(() => ({ path: location.pathname, text: document.body.innerText.slice(0, 5000) }))); } catch {}
    try { await screenshot(pages[i], 'failure-' + i); } catch {}
  }
  process.exitCode = 1;
} finally {
  for (const release of releaseHeldResponses) release();
  fixture?.releaseClassification();
  try { await browser?.close(); } finally { await fixture?.close(); }
  await writeFile(resolve(output, 'browser-report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ pass: report.pass, mode, checks: report.checks.length, failure: report.failure, output, buildSha256: report.buildSha256 }));
}

