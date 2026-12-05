import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { appRoot } from './files.mjs';
import { buildCurrentObservation } from './current-observation.mjs';
import { localAssets } from './m014-local.mjs';
import { browserDependencies, createOnlineBrowserFixture, fictionalMembers } from '../tests/m028/online-browser-fixture.mjs';

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const output = resolve(process.env.KDL_M028_ONLINE_VERIFY_OUTPUT || resolve(appRoot, 'evidence/m028-online', stamp));
const outputDirectory = resolve(appRoot, 'dist-current-observation-online-check');
await mkdir(output, { recursive: true });
const report = {
  checkedAt: new Date().toISOString(),
  environment: 'LOCAL_HTTPS_PRODUCTION_ONLINE_UI_AND_SQLITE_FICTIONAL_MEMBERS',
  limitations: [
    'Desktop Chromium at phone viewport sizes; no physical Android or iPhone verification.',
    'Chromium synthetic microphone only; no real ASR, model calls, real student data, shared audio or classification verification.',
    'Temporary loopback TLS certificate is accepted only by this browser context; no trust-store changes.',
  ],
  checks: [], errors: [], networkFailures: [], injectedFailures: [], resourceHttpErrors: [], blockedRequests: [], screenshots: [],
};
let browser, fixture, builtAssets;
const localStatic = process.env.KDL_UI_LOCAL_STATIC_ASSETS === '1';
if (localStatic) report.limitations.push('Static assets are fulfilled from the hash-verified build to avoid Windows ephemeral-port exhaustion; auth, commands, audio and SQLite still use real loopback HTTPS.');
const pages = [];
const check = (name, pass, detail) => {
  report.checks.push({ name, pass: Boolean(pass), ...(detail === undefined ? {} : { detail }) });
  assert.ok(pass, name);
};
const waitFor = async (predicate, description, timeout = 10000) => {
  const start = Date.now();
  while (!await predicate()) {
    if (Date.now() - start >= timeout) throw Error('Timed out: ' + description);
    await new Promise(done => setTimeout(done, 70));
  }
};
const by = (page, id) => page.getByTestId(id);
// Chromium otherwise opens hundreds of short-lived TLS connections while four
// fictional members load the complete entry. Only static asset delivery is
// bounded here; business requests and conflicting claims remain concurrent.
let staticRequests = 0;
const staticWaiters = [], staticReleases = new WeakMap();
const injectedRequests = new WeakSet();
async function takeStaticSlot(request) {
  if (staticRequests >= 4) await new Promise(done => staticWaiters.push(done));
  staticRequests++;
  staticReleases.set(request, () => {
    staticRequests--; staticReleases.delete(request); staticWaiters.shift()?.();
  });
}
function finishRequest(request) { staticReleases.get(request)?.(); }
function observePage(page, member) {
  pages.push(page); page.setDefaultTimeout(15000);
  page.on('pageerror', error => report.errors.push({ member, message: error.message }));
  page.on('requestfailed', request => {
    const failure = { member, path: new URL(request.url()).pathname, error: request.failure()?.errorText };
    (injectedRequests.has(request) ? report.injectedFailures : report.networkFailures).push(failure);
  });
  page.on('requestfinished', finishRequest); page.on('requestfailed', finishRequest);
  page.on('response', response => {
    const path = new URL(response.url()).pathname;
    if (/\.(?:css|js|mjs)$/.test(path) && response.status() >= 400)
      report.resourceHttpErrors.push({ member, path, status: response.status() });
  });
}
async function audioSnapshot(page) {
  return page.evaluate(async () => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs');
    const store = await openObservationStore();
    try {
      const ids = (await store.listSessionIds()).filter(id => id.startsWith('online-'));
      const result = [];
      for (const id of ids) {
        const data = await store.read(id), hashes = [];
        for (const [key, blob] of data.blobs) {
          const bytes = blob.bytes;
          const sha = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(value => value.toString(16).padStart(2, '0')).join('');
          hashes.push({ key, sha, bytes: bytes.byteLength });
        }
        result.push({ id, hashes, audioAssets: data.envelope.snapshot.audioAssets,
          pendingCaptures: data.envelope.snapshot.pendingCaptures, session: data.envelope.snapshot.session });
      }
      return result;
    } finally { store.close(); }
  });
}
async function beginSyntheticCapture(page) {
  await by(page, 'record-button').waitFor();
  if (!(await by(page, 'record-button').textContent()).includes('按住')) await by(page, 'record-button').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="record-button"]')?.textContent.includes('按住'));
  await by(page, 'record-button').focus(); await page.keyboard.down(' ');
  await page.waitForFunction(() => document.querySelector('[data-testid="record-button"]')?.getAttribute('aria-pressed') === 'true');
  await page.waitForTimeout(1200);
}
async function endSyntheticCapture(page, expectedAssets) {
  await page.keyboard.up(' ');
  await waitFor(async () => (await audioSnapshot(page)).reduce((sum, session) => sum + session.hashes.length, 0) >= expectedAssets,
    'synthetic original audio saved');
  await waitFor(async () => !await by(page, 'back-workbench').isDisabled(), 'recording controls restore');
}
async function read(page, path = '/api/online/workspace') {
  return page.evaluate(async target => {
    const response = await fetch(target, { headers: { 'x-kdl-request': '1' }, credentials: 'same-origin', cache: 'no-store' });
    return { status: response.status, body: await response.json() };
  }, path);
}
async function command(page, name, payload, { csrf, expectedRevision } = {}) {
  return page.evaluate(async ({ name, payload, csrf, expectedRevision, operationId }) => {
    const headers = { 'x-kdl-request': '1' };
    const session = await (await fetch('/api/online/session', { headers })).json();
    const workspace = await (await fetch('/api/online/workspace', { headers })).json();
    const response = await fetch('/api/online/commands', { method: 'POST', credentials: 'same-origin',
      headers: { ...headers, 'content-type': 'application/json', 'x-csrf-token': csrf ?? session.csrfToken },
      body: JSON.stringify({ operationId, expectedRevision: expectedRevision ?? workspace.revision, command: name, payload }) });
    return { status: response.status, body: await response.json() };
  }, { name, payload, csrf, expectedRevision, operationId: randomUUID() });
}
async function refresh(page) {
  if (await by(page, 'online-hub').getAttribute('data-tab') === 'local') {
    const refresh = page.locator('[data-action="refresh-online"]'); await refresh.click(); await waitFor(() => refresh.isEnabled(), 'workbench refreshed'); return;
  }
  await by(page, 'online-refresh').click();
  await waitFor(async () => await by(page, 'online-refresh').isEnabled() && await by(page, 'online-refresh').textContent() === '刷新', 'online refresh');
}
async function openTab(page, name = 'classes') {
  await waitFor(() => by(page, 'online-tab-local').isEnabled(), 'navigation ready');
  if (name === 'classes' && !await by(page, 'online-tab-classes').count()) { await by(page, 'online-tab-local').click(); await refresh(page); return; }
  await by(page, 'online-tab-' + name).click();
  await waitFor(async () => await by(page, 'online-refresh').isEnabled() && await by(page, 'online-hub').getAttribute('data-tab') === name, 'online tab ' + name);
}
async function enterClass(page, id) {
  await page.locator(`[data-testid="online-open-${id}"]:visible,[data-testid="online-card-${id}"]:visible`).click();
}
async function saveDialog(page) {
  await by(page, 'online-dialog-save').click();
  await waitFor(async () => !await by(page, 'online-dialog').count(), 'dialog saved');
}
async function screenshot(page, name) {
  await page.screenshot({ path: resolve(output, name + '.png'), fullPage: true });
  report.screenshots.push(name + '.png');
}
async function layout(page, surface) {
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: width === 320 ? 568 : width === 390 ? 844 : 932 });
    check(surface + ' has no horizontal overflow at ' + width, await page.evaluate(() => {
      const dialog = document.querySelector('[data-testid="online-dialog"]');
      const panel = document.querySelector('[data-testid="online-main"]');
      return document.documentElement.scrollWidth <= innerWidth + 1 &&
        (!dialog || dialog.scrollWidth <= dialog.clientWidth + 1) &&
        (!panel || panel.scrollWidth <= panel.clientWidth + 1);
    }));
    check(surface + ' visible buttons have 44px touch targets at ' + width, await page.evaluate(() =>
      [...document.querySelectorAll('[data-testid="online-hub"] button')]
        .filter(node => node.getClientRects().length)
        .every(node => node.getBoundingClientRect().height >= 43.5)));
    await screenshot(page, surface + '-' + width);
  }
  await page.setViewportSize({ width: 390, height: 844 });
}

try {
  const manifest = await buildCurrentObservation({ outputDirectory });
  report.buildSha256 = manifest.sha256;
  builtAssets = await localAssets({ outputDirectory });
  fixture = await createOnlineBrowserFixture(builtAssets);
  const { chromium, executablePath } = browserDependencies();
  browser = await chromium.launch({ headless: true, executablePath, args: ['--disable-background-networking',
    '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const anonymous = await browser.newContext({ ignoreHTTPSErrors: true });
  const unauthorized = await anonymous.request.get(fixture.origin + '/api/online/workspace', {
    headers: { 'x-kdl-request': '1', 'sec-fetch-site': 'same-origin' },
  });
  check('online workspace rejects a missing member cookie', unauthorized.status() === 401);
  await anonymous.close();
  async function login(name) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true,
      hasTouch: true, reducedMotion: 'reduce', ignoreHTTPSErrors: true, locale: 'zh-CN', timezoneId: 'Asia/Shanghai', permissions: ['microphone'] });
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin === fixture.origin) {
        const asset = localStatic && builtAssets.assets.get(url.pathname);
        if (asset) return route.fulfill({ status: 200, contentType: asset.type, body: asset.bytes });
        if (!url.pathname.startsWith('/api/') && url.pathname !== '/m025-connect') await takeStaticSlot(route.request());
        try { return await route.continue(); } catch (error) { finishRequest(route.request()); throw error; }
      }
      report.blockedRequests.push({ protocol: url.protocol, host: url.hostname }); return route.abort();
    });
    const page = await context.newPage(); observePage(page, name);
    await page.goto(fixture.origin + '/#member=' + fixture.credentials[name].token);
    await by(page, 'online-tab-local').waitFor(); await openTab(page);
    check(name + ' entry stylesheets are fully loaded', await page.evaluate(() =>
      [...document.querySelectorAll('link[rel="stylesheet"]')].every(link => Boolean(link.sheet))));
    return page;
  }
  const admin = await login('admin'), first = await login('first'), second = await login('second'), late = await login('late');
  check('all member entries loaded without failed script or stylesheet requests', report.networkFailures.length === 0 && report.resourceHttpErrors.length === 0);
  check('expired ASR authorization does not block independent online sessions', (await read(admin)).status === 200);
  const asrBlocked = await admin.evaluate(async () => {
    const response = await fetch('/api/m014/connect', { method: 'POST', headers: { 'x-kdl-request': '1', 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 'fictional-disabled-asr', createdAt: new Date().toISOString() }) });
    return { status: response.status, body: await response.json() };
  });
  check('online login never renews or bypasses expired ASR authorization', asrBlocked.status === 503 && asrBlocked.body.error.code === 'ASR_DISABLED');
  check('administrator has roster, account and classroom controls', await by(admin, 'online-rosters').isVisible() &&
    await by(admin, 'online-accounts').isVisible() && await by(admin, 'online-create-class').isVisible());
  check('ordinary observer has no administrator controls', !await by(first, 'online-rosters').count() &&
    !await by(first, 'online-accounts').count() && !await by(first, 'online-create-class').count());
  const forbidden = await command(first, 'saveRoster', { schoolName: '虚构越权学校', className: '虚构班', students: [{ name: '虚构越权学生', number: '99' }] });
  check('server rejects observer roster writes', forbidden.status === 403 && forbidden.body.error.code === 'ONLINE_FORBIDDEN');
  const noCsrf = await command(admin, 'setRole', { memberId: fictionalMembers.first, role: 'admin' }, { csrf: 'invalid' });
  check('server rejects forged CSRF token', noCsrf.status === 403);

  await by(admin, 'online-rosters').click(); await by(admin, 'online-new-roster').click();
  await by(admin, 'online-school').fill('虚构KDL学校'); await by(admin, 'online-class-name').fill('虚构四年级一班');
  for (const [index, name] of ['虚构学生甲', '虚构学生乙', '虚构学生丙'].entries()) {
    if (index) await by(admin, 'online-add-student').click();
    await by(admin, 'online-student-number').nth(index).fill(String(index + 1));
    await by(admin, 'online-student-name').nth(index).fill(name);
  }
  await layout(admin, 'roster-editor'); await saveDialog(admin);
  const roster = (await read(admin)).body.rosters[0], [studentA, studentB, excluded] = roster.students;
  check('school, class and fixed student numbers persist on server', roster.schoolName === '虚构KDL学校' &&
    roster.className === '虚构四年级一班' && roster.students.map(item => item.number).join(',') === '1,2,3');
  const observerWorkspace = (await read(first)).body;
  check('ordinary observer cannot read administrator roster list', observerWorkspace.rosters.length === 0);

  async function createClass(title, visibility, studentIds) {
    await openTab(admin); await by(admin, 'online-create-class').click();
    await by(admin, 'online-class-title').fill(title); await by(admin, 'online-visibility').selectOption(visibility);
    await by(admin, 'online-roster-select').selectOption(roster.id);
    const boxes = by(admin, 'online-students-select').locator('input[type="checkbox"]');
    for (let index = 0; index < await boxes.count(); index++) {
      const box = boxes.nth(index); await box.setChecked(studentIds.includes(await box.getAttribute('value')));
    }
    await by(admin, 'online-indicators').locator('input[value="U009"]').check();
    await by(admin, 'online-indicators').locator('input[value="U017"]').check();
    if (visibility === 'public') await layout(admin, 'class-editor');
    await saveDialog(admin);
    const saved = (await read(admin)).body.classes.find(item => item.title === title);
    assert.ok(saved, 'created class appears in workspace'); return saved;
  }
  const publicClass = await createClass('虚构公开课堂', 'public', [studentA.id, studentB.id]);
  const privateClass = await createClass('虚构受邀课堂', 'private', [studentB.id]);
  check('class uses selected students and fixed indicator plan', publicClass.studentCount === 2 &&
    privateClass.studentCount === 1 && publicClass.indicatorIds.join(',') === 'U009,U017');
  const publicDetail = (await read(admin, '/api/online/classes/' + publicClass.id)).body.classroom;
  check('unselected student is absent from classroom snapshot', !publicDetail.students.some(item => item.id === excluded.id));
  await refresh(first);
  check('observer sees public class but not an uninvited private class', await by(first, 'online-card-' + publicClass.id).isVisible() &&
    !(await read(first)).body.classes.some(item => item.id === privateClass.id));
  check('visible public listing does not grant class detail access', (await read(first, '/api/online/classes/' + publicClass.id)).status === 404);

  await openTab(admin); await enterClass(admin, privateClass.id);
  await by(admin, 'online-invite').click(); await by(admin, 'online-invite-member').selectOption(fictionalMembers.first); await saveDialog(admin);
  await openTab(first, 'notifications');
  const invitation = (await read(first)).body.invitations.find(item => item.classId === privateClass.id);
  check('class invitation arrives in dedicated notifications tab', await by(first, 'online-accept-' + invitation.id).isVisible());
  await by(first, 'online-accept-' + invitation.id).click();
  await waitFor(async () => (await read(first)).body.classes.find(item => item.id === privateClass.id)?.joined, 'private invitation accepted');
  check('accepting invitation joins the selected private class', (await read(first, '/api/online/classes/' + privateClass.id)).status === 200);
  await openTab(first); await enterClass(first, publicClass.id); await by(first, 'online-join-' + publicClass.id).click(); await by(first, 'online-claim').waitFor();
  await refresh(second); await enterClass(second, publicClass.id); await by(second, 'online-join-' + publicClass.id).click(); await by(second, 'online-claim').waitFor();
  await refresh(first); await refresh(second);
  for (const page of [first, second]) {
    await by(page, 'online-claim').click();
    await by(page, 'online-claim-students-card-' + studentA.id).click();
  }
  await Promise.all([by(first, 'online-dialog-save').click(), by(second, 'online-dialog-save').click()]);
  await waitFor(async () => fixture.store.classDetails(fictionalMembers.admin, publicClass.id).classroom.assignments.length === 1, 'one claim wins');
  const assignment = fixture.store.classDetails(fictionalMembers.admin, publicClass.id).classroom.assignments[0];
  const winner = assignment.memberId === fictionalMembers.first ? first : second;
  let loser = winner === first ? second : first;
  const winnerId = assignment.memberId, loserId = winner === first ? fictionalMembers.second : fictionalMembers.first;
  await waitFor(async () => await loser.locator('.online-dialog .online-error').textContent() !== '', 'conflict appears');
  check('simultaneous UI claims leave one owner and show the conflict', assignment.studentId === studentA.id &&
    (await loser.locator('.online-dialog .online-error').textContent()).includes('变化'));
  await by(loser, 'online-dialog-cancel').click(); await refresh(loser);
  await by(loser, 'online-claim').click(); await by(loser, 'online-claim-students-card-' + studentB.id).click(); await saveDialog(loser);
  await refresh(winner); await by(winner, 'online-send-' + studentA.id).click();
  await by(winner, 'online-handoff-target').selectOption(loserId); await saveDialog(winner);
  let classState = fixture.store.classDetails(fictionalMembers.admin, publicClass.id).classroom;
  const handoff = classState.handoffs.at(-1);
  check('sending handoff preserves owner until recipient accepts', classState.assignments.find(item => item.studentId === studentA.id).memberId === winnerId && handoff.status === 'pending');
  await refresh(loser); await by(loser, 'online-handoff-accept-' + handoff.id).click();
  await waitFor(async () => fixture.store.classDetails(fictionalMembers.admin, publicClass.id).classroom.assignments.find(item => item.studentId === studentA.id).memberId === loserId, 'handoff accepted');
  check('accepted handoff changes the single owner and retains history', fixture.store.classDetails(fictionalMembers.admin, publicClass.id).classroom.assignmentHistory.some(item => item.action === 'handoff'));
  await layout(loser, 'observer-class');

  // Exercise the real MediaRecorder and original-audio store with a synthetic
  // browser microphone. The fixture rejects any ASR dispatch.
  await refresh(loser); await by(loser, 'online-go').click();
  await by(loser, 'back-workbench').waitFor();
  check('Go starts only the member observation and opens the existing observer UI',
    fixture.store.classDetails(fictionalMembers.admin, publicClass.id).classroom.members.find(item => item.memberId === loserId).observation.state === 'observing');
  for (const width of [320, 390, 430]) {
    await loser.setViewportSize({ width, height: width === 320 ? 568 : width === 390 ? 844 : 932 });
    check('online observation recording controls fit ' + width, await loser.evaluate(() => {
      const button = document.querySelector('[data-testid="record-button"]').getBoundingClientRect();
      return document.documentElement.scrollWidth <= innerWidth + 1 && button.top >= 0 && button.bottom <= innerHeight + 1;
    }));
    await screenshot(loser, 'online-observation-' + width);
  }
  await loser.setViewportSize({ width: 390, height: 844 });
  // Keep the captured bytes in memory when the first IndexedDB write fails.
  // The production adapter uses add (never put) for immutable original audio.
  await loser.evaluate(() => {
    const originalAdd = IDBObjectStore.prototype.add;
    window.fixtureQuotaFaults = 0;
    window.restoreFixtureAudioWrites = () => { IDBObjectStore.prototype.add = originalAdd; };
    IDBObjectStore.prototype.add = function (...args) {
      if (this.name === 'bytes') { window.fixtureQuotaFaults++; throw new DOMException('Fictional browser fixture quota fault', 'QuotaExceededError'); }
      return originalAdd.apply(this, args);
    };
  });
  await beginSyntheticCapture(loser); await loser.keyboard.up(' ');
  const retryAudio = loser.getByRole('button', { name: '核对原操作', exact: true });
  await retryAudio.waitFor();
  await waitFor(async () => !await by(loser, 'back-workbench').isDisabled(), 'failed save leaves controls available for recovery');
  await by(loser, 'back-workbench').click();
  await waitFor(async () => (await by(loser, 'online-observation-status').textContent()).includes('原音保存'), 'unsaved original prevents leaving');
  check('failed original-audio save blocks personal pause and keeps the source page alive', await by(loser, 'back-workbench').isVisible() &&
    fixture.store.classDetails(fictionalMembers.admin, publicClass.id).classroom.members.find(item => item.memberId === loserId).observation.state === 'observing' &&
    (await audioSnapshot(loser)).every(item => item.hashes.length === 0) && await loser.evaluate(() => window.fixtureQuotaFaults > 0));
  await loser.evaluate(() => window.restoreFixtureAudioWrites()); await retryAudio.click();
  await waitFor(async () => (await audioSnapshot(loser)).reduce((sum, item) => sum + item.hashes.length, 0) === 1, 'retry saves preserved in-memory audio');
  if (await by(loser, 'online-capture-recover').isVisible()) await by(loser, 'online-capture-recover').click();
  let firstAudio = await audioSnapshot(loser);
  check('synthetic short observation stores nonempty original audio without ASR', firstAudio.some(item => item.hashes.some(blob => blob.bytes > 0)) && fixture.forbiddenAsrCalls === 0);
  const duplicateTab = await loser.context().newPage(); observePage(duplicateTab, 'same-device-readonly-tab');
  await duplicateTab.goto(fixture.origin + '/fusion-live.html'); await by(duplicateTab, 'online-tab-local').waitFor();
  await openTab(duplicateTab); await enterClass(duplicateTab, publicClass.id); await by(duplicateTab, 'online-go').click();
  await by(duplicateTab, 'back-workbench').waitFor();
  check('same-device second tab displays the existing capture owner as read-only', (await by(duplicateTab, 'online-observation-status').textContent()).includes('另一页面'));
  await by(duplicateTab, 'back-workbench').click(); await by(duplicateTab, 'online-go').waitFor();
  check('leaving a read-only second tab does not pause the owner observation',
    fixture.store.classDetails(fictionalMembers.admin, publicClass.id).classroom.members.find(item => item.memberId === loserId).observation.state === 'observing');
  await duplicateTab.close();
  let droppedFinish = false;
  await loser.route('**/api/online/commands', async route => {
    const body = route.request().postDataJSON();
    if (!droppedFinish && body?.command === 'finishCapture') {
      droppedFinish = true; injectedRequests.add(route.request());
      await route.abort('failed'); return;
    }
    await route.fallback();
  });
  await beginSyntheticCapture(loser); await endSyntheticCapture(loser, 2);
  await by(loser, 'online-capture-recover').waitFor();
  const interruptedLease = fixture.store.classDetails(fictionalMembers.admin, publicClass.id).classroom.captureLeases.find(item => item.active);
  check('injected lost finish request leaves a visible recoverable lease after audio is saved', droppedFinish && Boolean(interruptedLease));
  firstAudio = await audioSnapshot(loser);
  const originalContext = loser.context();
  await loser.close(); loser = await originalContext.newPage(); observePage(loser, 'reopened-owner');
  await loser.goto(fixture.origin + '/fusion-live.html'); await by(loser, 'online-tab-local').waitFor();
  await openTab(loser); await enterClass(loser, publicClass.id); await by(loser, 'online-go').click();
  await by(loser, 'online-capture-recover').waitFor(); await by(loser, 'online-capture-recover').click();
  await waitFor(async () => fixture.store.classDetails(fictionalMembers.admin, publicClass.id).classroom.captureLeases.find(item => item.captureId === interruptedLease.captureId)?.active === false,
    'new tab finishes the preserved same-device lease');
  check('new tab manually recovers the exact stored lease without deleting audio',
    JSON.stringify((await audioSnapshot(loser)).map(item => item.hashes)) === JSON.stringify(firstAudio.map(item => item.hashes)));
  await by(loser, 'back-workbench').click(); await by(loser, 'online-go').waitFor();
  await waitFor(async () => fixture.store.classDetails(fictionalMembers.admin, publicClass.id).classroom.members.find(item => item.memberId === loserId).observation.state === 'paused', 'personal pause');
  check('personal pause leaves the whole class open and preserves assignments', fixture.store.classDetails(fictionalMembers.admin, publicClass.id).classroom.status === 'open' &&
    fixture.store.classDetails(fictionalMembers.admin, publicClass.id).classroom.assignments.length === 2);
  await loser.reload(); await openTab(loser); await enterClass(loser, publicClass.id);
  await by(loser, 'online-go').waitFor();
  check('browser refresh preserves paused state and assignments', (await by(loser, 'online-main').textContent()).includes('暂时退出') &&
    (await by(loser, 'online-student-' + studentA.id).textContent()).includes('我负责'));
  check('pause and browser refresh retain exact original audio hashes', JSON.stringify((await audioSnapshot(loser)).map(item => item.hashes)) === JSON.stringify(firstAudio.map(item => item.hashes)));

  const transferAll = async (fromPage, toPage, fromMemberId, toMemberId) => {
    assert.equal((await command(fromPage, 'sendHandoff', { classId: publicClass.id,
      studentIds: [studentA.id, studentB.id], toMemberId })).status, 200);
    const pending = fixture.store.classDetails(fictionalMembers.admin, publicClass.id).classroom.handoffs
      .find(item => item.status === 'pending' && item.fromMemberId === fromMemberId && item.toMemberId === toMemberId);
    assert.ok(pending);
    assert.equal((await command(toPage, 'respondHandoff', { classId: publicClass.id, handoffId: pending.id, action: 'accept' })).status, 200);
  };
  await transferAll(loser, winner, loserId, winnerId); await refresh(loser);
  const beforeReadOnly = fixture.store.classDetails(fictionalMembers.admin, publicClass.id).classroom.members
    .find(item => item.memberId === loserId).observation;
  await loser.evaluate(() => {
    const getUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.fixtureReadOnlyMicrophoneRequests = 0;
    navigator.mediaDevices.getUserMedia = (...args) => { window.fixtureReadOnlyMicrophoneRequests++; return getUserMedia(...args); };
    window.restoreFixtureMicrophone = () => { navigator.mediaDevices.getUserMedia = getUserMedia; };
  });
  check('all objects handed off leaves a local-records entry while Go is disabled',
    await by(loser, 'online-view-records').isVisible() && await by(loser, 'online-go').isDisabled());
  await by(loser, 'online-view-records').click(); await by(loser, 'back-workbench').waitFor();
  check('former observer can read preserved local originals without starting a new observation',
    (await by(loser, 'online-observation-status').textContent()).includes('全部交接') &&
    JSON.stringify((await audioSnapshot(loser)).map(item => item.hashes)) === JSON.stringify(firstAudio.map(item => item.hashes)) &&
    await by(loser, 'record-button').isDisabled());
  await screenshot(loser, 'all-handoff-readonly-390');
  await by(loser, 'back-workbench').click(); await by(loser, 'online-view-records').waitFor();
  check('viewing and leaving after all handoffs neither requests a microphone nor changes participation history',
    await loser.evaluate(() => window.fixtureReadOnlyMicrophoneRequests === 0) &&
    JSON.stringify(fixture.store.classDetails(fictionalMembers.admin, publicClass.id).classroom.members
      .find(item => item.memberId === loserId).observation) === JSON.stringify(beforeReadOnly));
  await loser.evaluate(() => window.restoreFixtureMicrophone());
  await transferAll(winner, loser, winnerId, loserId);

  await refresh(loser); await by(loser, 'online-go').click(); await by(loser, 'back-workbench').waitFor();
  await beginSyntheticCapture(loser);

  await openTab(admin); await enterClass(admin, publicClass.id);
  await by(admin, 'online-close-class').click();
  check('close dialog marks unavailable device state as unknown', (await by(admin, 'online-dialog').textContent()).includes('状态未知'));
  check('close dialog displays an active server capture lease as recording', (await by(admin, 'online-dialog').textContent()).includes('录音进行中'));
  await by(admin, 'online-dialog-save').click();
  check('first close confirmation does not close the class', fixture.store.classDetails(fictionalMembers.admin, publicClass.id).classroom.status === 'open');
  await layout(admin, 'close-confirmation'); await saveDialog(admin);
  check('administrator close enters recovery-compatible closing state', fixture.store.classDetails(fictionalMembers.admin, publicClass.id).classroom.status === 'closing');
  check('administrator close does not interrupt an active short recording', await by(loser, 'record-button').getAttribute('aria-pressed') === 'true' &&
    fixture.store.classDetails(fictionalMembers.admin, publicClass.id).classroom.captureLeases.some(item => item.active));
  await endSyntheticCapture(loser, 3);
  await by(loser, 'back-workbench').click(); await by(loser, 'online-go').waitFor();
  const lateJoin = await command(late, 'joinClass', { classId: publicClass.id });
  check('late member cannot join after close signal', lateJoin.status === 409 && lateJoin.body.error.code === 'ONLINE_CLOSED');
  await refresh(late);
  check('late observer UI has no join action for closing class', !await by(late, 'online-join-' + publicClass.id).count());
  await refresh(loser); await by(loser, 'online-go').click(); await by(loser, 'back-workbench').waitFor();
  check('unfinished paused observation resumes after administrator close', fixture.store.classDetails(fictionalMembers.admin, publicClass.id).classroom.members.find(item => item.memberId === loserId).observation.state === 'observing');
  await beginSyntheticCapture(loser);
  const duplicateDevice = await command(loser, 'beginCapture', { classId: publicClass.id, deviceId: 'fictional-second-device',
    captureId: 'fictional-duplicate-' + randomUUID(), studentIds: [studentA.id] });
  check('server rejects a second device capture while the first is recording', duplicateDevice.status === 409 && duplicateDevice.body.error.code === 'ONLINE_CONFLICT');
  await endSyntheticCapture(loser, 4);
  check('new short recordings remain allowed after administrator close', (await audioSnapshot(loser)).reduce((sum, item) => sum + item.hashes.length, 0) === 4);
  await by(loser, 'back-workbench').click(); await by(loser, 'online-complete').waitFor();
  await by(loser, 'online-complete').click(); await saveDialog(loser);
  check('personal completion closes the remaining unfinished observation', fixture.store.classDetails(fictionalMembers.admin, publicClass.id).classroom.status === 'closed');
  check('completed observation cannot reopen', (await command(loser, 'observationAction', { classId: publicClass.id, action: 'start' })).status === 409);

  const beforeRestart = fixture.store.classDetails(fictionalMembers.admin, publicClass.id).classroom;
  await fixture.restartServer(); await loser.reload(); await openTab(loser); await enterClass(loser, publicClass.id);
  const afterRestart = fixture.store.classDetails(fictionalMembers.admin, publicClass.id).classroom;
  check('server and SQLite reopen preserve exact class, assignments and observation history', JSON.stringify(afterRestart) === JSON.stringify(beforeRestart));
  check('stored admin role survives restart without reinitialization', fixture.store.profile(fictionalMembers.admin).role === 'admin');
  await layout(loser, 'completed-class');
  check('all critical resources and network requests completed without failure', report.networkFailures.length === 0 && report.resourceHttpErrors.length === 0);
  check('only the explicit lost-finish fault was injected', report.injectedFailures.length === 1);
  check('no ASR or model calls were made', fixture.forbiddenAsrCalls === 0 && report.blockedRequests.length === 0);
  check('no browser errors', report.errors.length === 0);
  report.pass = true;
} catch (error) {
  const sanitize = value => Object.values(fixture?.credentials || {}).reduce((text, item) => text.replaceAll(item.token, '[redacted]'), String(value));
  report.pass = false; report.failure = sanitize(error.message); report.stack = sanitize(error.stack);
  report.pageStates = [];
  for (let index = 0; index < pages.length; index++) {
    try { report.pageStates.push(await pages[index].evaluate(() => ({ path: location.pathname,
      title: document.title, text: document.body.innerText.slice(0, 2000), readyState: document.readyState }))); } catch {}
    try { await screenshot(pages[index], 'failure-page-' + index); } catch {}
  }
  process.exitCode = 1;
} finally {
  try { await browser?.close(); } finally { await fixture?.close(); }
  await writeFile(resolve(output, 'browser-report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ pass: report.pass, checks: report.checks.length, failure: report.failure,
    errors: report.errors, output, buildSha256: report.buildSha256 }));
}
