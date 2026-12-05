import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { appRoot } from './files.mjs';
import { buildCurrentObservation } from './current-observation.mjs';
import { localAssets } from './m014-local.mjs';
import { inspectStoredZip } from '../data/zip-archive.mjs';
import { browserDependencies, createSharedBrowserFixture, sharedMembers } from '../tests/m028/shared-browser-fixture.mjs';

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const output = resolve(process.env.KDL_M028_SHARED_VERIFY_OUTPUT || resolve(appRoot, 'evidence/m028-shared', stamp));
const outputDirectory = resolve(appRoot, 'dist-current-observation-shared-check');
const mode = process.env.KDL_M028_SHARED_VERIFY_MODE || 'full';
assert.ok(['full', 'restart_export'].includes(mode), 'recognized verification mode');
await mkdir(output, { recursive: true });
const report = { checkedAt: new Date().toISOString(), mode,
  environment: 'LOCAL_HTTPS_SHARED_MATERIALS_SQLITE_BROWSER_FICTIONAL_MEMBERS',
  limitations: ['Desktop Chromium with simulated microphone and phone viewports; no physical device acceptance.',
    'Real MediaRecorder, IndexedDB, HTTPS gateway, SQLite and downloaded files; no real student data, paid ASR, model calls or deployment.',
    'Loopback certificate is accepted only in test browser contexts; no installed trust changes.'],
  checks: [], errors: [], networkFailures: [], injectedFailures: [], resourceHttpErrors: [], blockedRequests: [], screenshots: [], downloads: [] };
let fixture, browser, builtAssets;
const localStatic = process.env.KDL_UI_LOCAL_STATIC_ASSETS === '1';
if (localStatic) report.limitations.push('Static assets are fulfilled from the hash-verified build to avoid Windows ephemeral-port exhaustion; auth, commands, audio and SQLite still use real loopback HTTPS.');
const pages = [], injectedRequests = new WeakSet();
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
async function materialsDialog(page) {
  await by(page, 'online-materials').click(); await by(page, 'online-materials-dialog').waitFor();
  await waitFor(async () => Boolean(await by(page, 'online-materials-status').textContent()), 'materials loaded');
}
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

try {
  const manifest = await buildCurrentObservation({ outputDirectory }); report.buildSha256 = manifest.sha256;
  builtAssets = await localAssets({ outputDirectory });
  fixture = await createSharedBrowserFixture(builtAssets);
  const { chromium, executablePath } = browserDependencies();
  report.browserExecutable = executablePath;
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
      assert.equal(response.status(), 200, 'fictional API-only member login');
      await page.goto(fixture.origin + '/healthz'); return page;
    }
    await page.goto(fixture.origin + '/#member=' + fixture.credentials[name].token);
    await by(page, 'workbench').waitFor(); await page.locator('[data-action=refresh-online]').waitFor();
    check(name + ' stylesheets are loaded', await page.evaluate(() => [...document.querySelectorAll('link[rel="stylesheet"]')].every(link => Boolean(link.sheet))));
    return page;
  }
  const admin = await login('admin', { apiOnly: mode === 'restart_export' }), first = await login('first'),
    second = await login('second', { apiOnly: mode === 'restart_export' }), outsider = await login('outsider', { apiOnly: true });
  check('independent member contexts load all critical assets', report.networkFailures.length === 0 && report.resourceHttpErrors.length === 0);
  const roster = await accepted(admin, 'saveRoster', { schoolName: '虚构共享验证学校', className: '虚构四年级一班',
    students: [{ number: '1', name: '虚构学生甲' }, { number: '2', name: '虚构学生乙' }] });
  const classroom = await accepted(admin, 'createClass', { title: '虚构同课材料共享课堂', rosterId: roster.id,
    studentIds: roster.students.map(item => item.id), plannedStartAt: new Date(Date.now() - 60000).toISOString(),
    plannedEndAt: new Date(Date.now() + 3600000).toISOString(), indicatorIds: ['U009', 'U017'], visibility: 'public' });
  const classId = classroom.id, listPath = '/api/online/classes/' + classId + '/materials';
  check('administrator must join before reading class materials', (await read(admin, listPath)).status === 404);
  for (const page of [admin, first, second]) await accepted(page, 'joinClass', { classId });
  await accepted(first, 'claimStudents', { classId, studentIds: [roster.students[0].id] });
  await accepted(second, 'claimStudents', { classId, studentIds: [roster.students[1].id] });
  check('public listing does not expose shared materials to an unjoined account', (await read(outsider, listPath)).status === 404);
  const anonymous = await browser.newContext({ ignoreHTTPSErrors: true });
  const denied = await anonymous.request.get(fixture.origin + listPath, { headers: { 'x-kdl-request': '1', 'sec-fetch-site': 'same-origin' } });
  check('shared collection requires member authentication', denied.status() === 401); await anonymous.close();
  await openClass(first, classId); await by(first, 'online-go').click(); await by(first, 'back-workbench').waitFor();
  const firstText = '虚构学生甲丢球后马上回追，并提醒队友补位。';
  await capture(first, 1); await manual(first, firstText);
  await waitFor(async () => (await read(first, listPath)).body.materials?.some(item => item.audioReady && item.firstTranscript?.text === firstText), 'first source, audio and manual transcript shared');
  let list = (await read(first, listPath)).body; const material1 = list.materials[0];
  const originals = await localAudio(first), localBlob = originals.flatMap(item => item.blobs).find(item => item.sha256 === material1.source.audio.sha256);
  check('shared original matches the real locally recorded bytes and stable subject', Boolean(localBlob) && localBlob.byteLength > 0 && material1.authorId === sharedMembers.first &&
    material1.studentIds.join(',') === roster.students[0].id && material1.firstTranscript.textSource === 'manual');
  if (mode === 'restart_export') {
    await by(first, 'back-workbench').click(); await by(first, 'online-go').waitFor();
    await accepted(admin, 'closeClass', { classId, confirmation: 'END_CLASS' });
    await accepted(first, 'observationAction', { classId, action: 'complete' });
    check('completed observation retains its exact local original', (await localAudio(first)).flatMap(item => item.blobs).some(item => item.sha256 === localBlob.sha256));
    const beforeRestart = JSON.stringify((await read(first, listPath)).body.materials);
    for (const context of browser.contexts()) await context.close();
    await fixture.restartServer({ newPort: true });
    const restarted = await login('second');
    check('reopened server preserves exact source and transcript metadata', JSON.stringify((await read(restarted, listPath)).body.materials) === beforeRestart);
    const restored = await audio(restarted, material1.id);
    check('independent member reads identical original audio after SQLite restart', restored.status === 200 && restored.sha256 === localBlob.sha256);
    await openClass(restarted, classId); await materialsDialog(restarted);
    await by(restarted, 'online-material-play-' + material1.id).click();
    await waitFor(async () => await by(restarted, 'online-material-audio-' + material1.id).evaluate(node => node.currentTime > 0), 'original audio plays after server restart');
    check('completed classroom material remains readable and explicitly playable', (await by(restarted, 'online-material-text-' + material1.id).textContent()).includes(firstText));
    await layout(restarted, 'completed-shared-materials');
    const plain = await download(restarted, 'online-export-text', 'restart-text');
    const packageAudio = await download(restarted, 'online-export-audio', 'restart-audio');
    check('text export after restart includes original text and source identity without audio', plain.text.includes(firstText) && plain.text.includes(material1.id) &&
      plain.entries.every(item => !/^audio_/.test(item.name)));
    check('audio ZIP after restart preserves exact recorded bytes and completeness caveat', packageAudio.entries.some(item => /^audio_/.test(item.name) && hash(item.bytes) === localBlob.sha256) &&
      packageAudio.text.includes('材料未齐全') && packageAudio.entries.some(item => item.name === 'source-index.json'));
    check('focused restart/export flow has no browser or network failures', report.errors.length === 0 && report.networkFailures.length === 0 && report.resourceHttpErrors.length === 0);
    check('focused flow uses no external provider or real data', fixture.forbiddenAsrCalls === 0 && report.blockedRequests.length === 0);
    report.pass = true;
  } else {
  const remoteAudio = await audio(second, material1.id);
  check('another member receives exact original bytes with private no-store caching', remoteAudio.status === 200 && remoteAudio.sha256 === localBlob.sha256 &&
    remoteAudio.bytes.length === localBlob.byteLength && remoteAudio.cacheControl.includes('no-store'));
  check('second member has no copied local recording session', (await localAudio(second)).length === 0);
  const range = await audio(second, material1.id, 'bytes=0-31');
  check('authenticated audio range matches original prefix', range.status === 206 && range.bytes.length === 32 &&
    JSON.stringify(range.bytes) === JSON.stringify(remoteAudio.bytes.slice(0, 32)));
  check('unjoined member cannot read individual text or audio', (await read(outsider, '/api/online/materials/' + material1.id)).status === 404 &&
    (await audio(outsider, material1.id)).status === 404);
  await openClass(second, classId); await materialsDialog(second);
  check('other observer sees the first manual text', (await by(second, 'online-material-text-' + material1.id).textContent()).includes(firstText));
  check('read-only observer has no text revision control', !await by(second, 'online-material-edit-' + material1.id).count());
  await by(second, 'online-material-play-' + material1.id).click();
  await waitFor(async () => await by(second, 'online-material-audio-' + material1.id).evaluate(node => node.currentTime > 0), 'shared original plays after an explicit click');
  check('browser audio playback uses the shared source without microphone or ASR', fixture.forbiddenAsrCalls === 0);
  await by(second, 'online-material-source-' + material1.id).click();
  check('source details expose preserved first text and source hash', (await by(second, 'online-material-' + material1.id).textContent()).includes(firstText) &&
    (await by(second, 'online-material-' + material1.id).textContent()).includes(material1.source.audio.sha256));
  await layout(second, 'shared-member-materials');
  const forbiddenRevision = await mutation(second, '/api/online/materials/' + material1.id + '/revisions', 'POST', { operationId: randomUUID(), expectedVersion: material1.version, text: '虚构越权修订' });
  check('server rejects another observer revision', forbiddenRevision.status === 403);
  const forged = await mutation(admin, '/api/online/materials/' + material1.id + '/revisions', 'POST', { operationId: randomUUID(), expectedVersion: material1.version, text: '虚构伪造修订' }, 'invalid');
  check('shared revisions require valid CSRF protection', forged.status === 403);
  await by(first, 'back-workbench').click(); await by(first, 'online-go').waitFor(); await materialsDialog(first);
  await edit(first, material1.id, '虚构学生甲丢球后回追，并提醒队友向后补位。');
  await openClass(admin, classId); await materialsDialog(admin);
  await edit(admin, material1.id, '虚构学生甲丢球后马上回追，并提醒队友向后补位。');
  const revised = (await read(second, '/api/online/materials/' + material1.id)).body.material;
  check('author and joined administrator revisions are append-only with actor attribution', revised.revisions.length === 2 &&
    revised.revisions[0].actor === sharedMembers.first && revised.revisions[1].actor === sharedMembers.admin && revised.version === material1.version + 2);
  check('revisions retain first text and original audio hash', revised.firstTranscript.text === firstText &&
    revised.source.audio.sha256 === material1.source.audio.sha256 && (await audio(second, material1.id)).sha256 === remoteAudio.sha256);
  await refreshMaterials(second);
  check('other member sees the current revised text', (await by(second, 'online-material-text-' + material1.id).textContent()).includes(revised.effectiveText));
  await by(admin, 'online-materials-close').click(); await by(first, 'online-materials-close').click();

  // A committed upload with a lost response must be discovered, not duplicated.
  let droppedReceipt = false;
  await first.route('**/api/online/materials/*/audio', async route => {
    if (route.request().method() === 'PUT' && !droppedReceipt) {
      try {
        const committed = await route.fetch({ headers: { ...route.request().headers(), 'sec-fetch-site': 'same-origin' } });
        if (committed.status() !== 200) {
          report.faultSetupError = { status: committed.status(), body: await committed.text() };
          await route.fulfill({ response: committed }); return;
        }
        droppedReceipt = true; injectedRequests.add(route.request()); await route.abort('failed'); return;
      } catch (error) { report.faultSetupError = { error: error.message }; await route.abort('failed'); return; }
    }
    await route.fallback();
  });
  await by(first, 'online-go').click(); await by(first, 'back-workbench').waitFor();
  const secondText = '虚构学生甲在第二次比赛中主动提醒队友站位。';
  await capture(first, 2); await manual(first, secondText);
  await waitFor(() => droppedReceipt, 'audio committed before its response is intentionally lost');
  await by(first, 'online-material-sync-retry').click();
  await waitFor(async () => (await read(first, listPath)).body.materials?.some(item => item.firstTranscript?.text === secondText && item.audioReady), 'lost receipt reconciled by manual retry');
  list = (await read(first, listPath)).body;
  check('lost upload acknowledgement does not create duplicate shared material', list.materials.length === 2 && new Set(list.materials.map(item => item.id)).size === 2);
  if (!await by(first, 'online-material-sync-retry').isVisible()) await by(first, 'online-capture-sharing').locator('summary').click();
  await by(first, 'online-material-sync-retry').click();
  check('repeated synchronization preserves record count and original first material', (await read(first, listPath)).body.materials.length === 2 &&
    (await read(first, '/api/online/materials/' + material1.id)).body.material.firstTranscript.text === firstText);
  await first.unroute('**/api/online/materials/*/audio');

  // A source declaration can outlive a disconnected upload. Handoff and class
  // completion do not erase this provenance or prevent a later exact upload.
  let blockAudio = true, blockedAudioCount = 0;
  await first.route('**/api/online/materials/*/audio', async route => {
    if (route.request().method() === 'PUT' && blockAudio) { blockedAudioCount++; injectedRequests.add(route.request()); await route.abort('failed'); return; }
    await route.fallback();
  });
  const thirdText = '虚构学生甲在交接之前完成最后一次回防。';
  await capture(first, 3); await manual(first, thirdText);
  await waitFor(async () => blockedAudioCount > 0 && (await read(first, listPath)).body.materials.length === 3, 'third original declared while upload is disconnected');
  list = (await read(first, listPath)).body; const material3 = list.materials.find(item => !item.audioReady);
  check('upload interruption keeps original bytes locally and reports missing audio', Boolean(material3) && list.state.missingAudio === 1 &&
    (await localAudio(first)).flatMap(item => item.blobs).some(blob => blob.sha256 === material3.source.audio.sha256));
  await refreshMaterials(second);
  const incompleteText = await download(second, 'online-export-text', 'incomplete-text');
  check('ordinary text export clearly marks incomplete materials and unknown device state', incompleteText.text.includes('材料未齐全') && /未知/.test(incompleteText.text));
  const incompleteZip = await download(second, 'online-export-audio', 'incomplete-audio'), missingEntries = inspectStoredZip(incompleteZip.bytes);
  const missingJson = JSON.parse(new TextDecoder().decode(missingEntries.find(item => item.name.endsWith('.json')).bytes));
  check('audio export remains available with missing audio and preserves the missing item', JSON.stringify(missingJson).includes(material3.id) && JSON.stringify(missingJson).includes('false') &&
    missingEntries.filter(item => /^audio_/.test(item.name)).length === 2);
  await by(first, 'back-workbench').click(); await by(first, 'online-go').waitFor();
  const handoff = await accepted(first, 'sendHandoff', { classId, studentIds: [roster.students[0].id], toMemberId: sharedMembers.second });
  await accepted(second, 'respondHandoff', { classId, handoffId: handoff.id, action: 'accept' });
  await accepted(second, 'observationAction', { classId, action: 'start' });
  for (const [name, page] of [['admin', admin], ['first', first], ['second', second]]) await accepted(page, 'reportPresence', { classId,
    deviceId: 'fictional-export-check-' + name, recording: false, pendingUploads: 0, pendingProcessing: 0 });
  list = (await read(second, listPath)).body;
  check('unfinished observers keep material completeness provisional even with zero pending reports', list.state.incomplete === true &&
    list.state.unfinishedMemberIds.includes(sharedMembers.first) && list.state.unfinishedMemberIds.includes(sharedMembers.second));
  await accepted(admin, 'closeClass', { classId, confirmation: 'END_CLASS' });
  await accepted(first, 'observationAction', { classId, action: 'complete' });
  await accepted(second, 'observationAction', { classId, action: 'complete' });
  check('all individual observations complete and the class closes without dropping missing material', fixture.store.classDetails(sharedMembers.admin, classId).classroom.status === 'closed' &&
    (await read(second, listPath)).body.materials.length === 3);
  blockAudio = false;
  await first.waitForTimeout(1000);
  await first.reload(); await by(first, 'workbench').waitFor();
  await openClass(first, classId); await materialsDialog(first);
  if (!await by(first, 'online-materials-sync').isVisible()) await by(first, 'online-material-tools-toggle').click();
  await by(first, 'online-materials-sync').click();
  await waitFor(async () => (await read(first, listPath)).body.materials.every(item => item.audioReady && item.firstTranscript), 'late local original and transcript sync after handoff and completion');
  const afterLate = (await read(first, '/api/online/materials/' + material3.id)).body.material;
  check('late synchronization preserves original author and student responsibility snapshot', afterLate.authorId === sharedMembers.first &&
    afterLate.studentIds.join(',') === roster.students[0].id && afterLate.firstTranscript.text === thirdText &&
    (await audio(second, material3.id)).sha256 === material3.source.audio.sha256);
  check('late upload does not reopen observation or duplicate shared material', fixture.store.classDetails(sharedMembers.admin, classId).classroom.status === 'closed' &&
    fixture.store.classDetails(sharedMembers.admin, classId).classroom.members.find(item => item.memberId === sharedMembers.first).observation.state === 'completed' &&
    (await read(first, listPath)).body.materials.length === 3);
  await refreshMaterials(second);
  const finalText = await download(second, 'online-export-text', 'final-text'), finalZip = await download(second, 'online-export-audio', 'final-audio');
  check('each export receives a new filename rather than replacing prior snapshots', finalText.filename !== incompleteText.filename && finalZip.filename !== incompleteZip.filename);
  check('text export includes first/current text and stable source identifiers', finalText.text.includes(firstText) && finalText.text.includes(revised.effectiveText) && finalText.text.includes(material1.id));
  const entries = inspectStoredZip(finalZip.bytes), audioEntries = entries.filter(item => /^audio_/.test(item.name));
  const exportSnapshot = JSON.parse(new TextDecoder().decode(entries.find(item => item.name.endsWith('.json')).bytes));
  list = (await read(second, listPath)).body;
  check('complete audio ZIP contains three unaltered original files and source metadata', audioEntries.length === 3 && list.materials.every(item =>
    audioEntries.some(entry => hash(entry.bytes) === item.source.audio.sha256)) && JSON.stringify(exportSnapshot).includes(firstText) && JSON.stringify(exportSnapshot).includes(material1.id));
  check('ordinary text ZIP intentionally omits audio while keeping source metadata', finalText.entries.every(item => !/^audio_/.test(item.name)) &&
    finalText.entries.some(item => item.name === 'source-index.json'));
  const beforeRestart = JSON.stringify(list.materials);
  await by(first, 'online-materials-close').click(); await by(second, 'online-materials-close').click();
  const retainedAudio = await localAudio(first), retainedBlobs = retainedAudio.flatMap(item => item.blobs);
  // The store deliberately retains both temporary capture bytes and formal audio. Count formal originals, then verify every source.
  const formalBlobs = retainedBlobs.filter(blob => blob.key.startsWith('audio/'));
  check('local original audio survives sharing, revisions, late sync and reload', formalBlobs.length === 3 && list.materials.every(material =>
    formalBlobs.some(blob => blob.sha256 === material.source.audio.sha256 && blob.byteLength === material.source.audio.byteLength)),
    { sessions: retainedAudio.map(item => ({ id: item.id, blobs: item.blobs })), expectedSources: list.materials.map(material => material.source.audio) });
  // IndexedDB reload was checked above. This separate server persistence check
  // closes old clients and binds a new ephemeral port, avoiding Windows reuse
  // of the same short-lived TLS four-tuples during fixture restart.
  for (const context of browser.contexts()) await context.close();
  await fixture.restartServer({ newPort: true });
  const restarted = await login('first'); await openClass(restarted, classId); await materialsDialog(restarted);
  check('server and SQLite reopen preserve all sources and revision history', JSON.stringify((await read(restarted, listPath)).body.materials) === beforeRestart);
  check('server restart preserves exact original audio bytes', (await audio(restarted, material1.id)).sha256 === material1.source.audio.sha256);
  await layout(restarted, 'completed-shared-materials');
  check('no unexpected network/resource failures or browser errors', report.networkFailures.length === 0 && report.resourceHttpErrors.length === 0 && report.errors.length === 0);
  check('only fictional local service was used and no ASR or model calls occurred', fixture.forbiddenAsrCalls === 0 && report.blockedRequests.length === 0);
  report.pass = true;
  }
} catch (error) {
  const sanitize = value => Object.values(fixture?.credentials || {}).reduce((text, item) => text.replaceAll(item.token, '[redacted]'), String(value));
  report.pass = false; report.failure = sanitize(error.message); report.stack = sanitize(error.stack); report.pageStates = [];
  for (let i = 0; i < pages.length; i++) {
    try { report.pageStates.push(await pages[i].evaluate(() => ({ path: location.pathname, text: document.body.innerText.slice(0, 3000) }))); } catch {}
    try { await screenshot(pages[i], 'failure-' + i); } catch {}
  }
  process.exitCode = 1;
} finally {
  try { await browser?.close(); } finally { await fixture?.close(); }
  await writeFile(resolve(output, 'browser-report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ pass: report.pass, checks: report.checks.length, failure: report.failure, output, buildSha256: report.buildSha256 }));
}
