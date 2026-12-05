import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { appRoot } from '../scripts/files.mjs';
import { buildCurrentObservation } from '../scripts/current-observation.mjs';
import { localAssets } from '../scripts/m014-local.mjs';
import { browserDependencies, createSharedBrowserFixture, sharedMembers } from './m028/shared-browser-fixture.mjs';

test('classroom and observation keep role actions, original capture and responsive hierarchy', { timeout: 180000 }, async t => {
  const mode = process.env.KDL_CLASSROOM_UI_CAPTURE === 'before' ? 'before' : 'after';
  const output = resolve(appRoot, 'evidence', 'm028-classroom-ui-' + mode + '-' + new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(output, { recursive: true });
  const manifest = await buildCurrentObservation({ outputDirectory: resolve(appRoot, 'dist-current-observation-classroom-ui-check') });
  const builtAssets = await localAssets({ outputDirectory: resolve(appRoot, 'dist-current-observation-classroom-ui-check') });
  const fixture = await createSharedBrowserFixture(builtAssets);
  const report = { mode, buildSha256: manifest.sha256, environment: 'Actual product in desktop Chrome; isolated HTTPS, SQLite, IndexedDB and synthetic microphone; fictional members, no cloud or real-device acceptance',
    checks: [], errors: [], networkFailures: [], injectedFailures: [], blocked: [], screenshots: [], files: {} };
  for (const file of ['frontend/online-classroom.js', 'frontend/online-observation-bridge.js', 'frontend/online-classroom.css', 'frontend/fusion-workspace.js', 'frontend/m021-recorder.js'])
    report.files[file] = createHash('sha256').update(await readFile(resolve(appRoot, file))).digest('hex');
  const check = (name, pass, detail) => { report.checks.push({ name, pass: !!pass, detail }); assert.ok(pass, name); };
  const { chromium, executablePath } = browserDependencies();
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--no-proxy-server'] });
  t.after(async () => { await browser.close(); await fixture.close(); });
  let staticBusy = false;
  const waiting = [], releases = new WeakMap();
  const finish = request => releases.get(request)?.();
  const take = async request => {
    if (staticBusy) await new Promise(done => waiting.push(done));
    staticBusy = true; releases.set(request, () => { releases.delete(request); staticBusy = false; waiting.shift()?.(); });
    await new Promise(done => setTimeout(done, 65));
  };
  const contexts = new Map(), pages = [], injected = new WeakSet(), commands = [];
  const by = (page, id) => page.getByTestId(id);
  const until = async (predicate, label, timeout = 12000) => {
    const start = Date.now(); while (!await predicate()) { if (Date.now() - start > timeout) throw Error('Timed out: ' + label); await new Promise(done => setTimeout(done, 80)); }
  };
  async function context(name) {
    if (contexts.has(name)) return contexts.get(name);
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
      ignoreHTTPSErrors: true, locale: 'zh-CN', timezoneId: 'Asia/Shanghai', permissions: ['microphone'], reducedMotion: 'reduce' });
    const response = await ctx.request.post(fixture.origin + '/m025-connect', { headers: { 'x-kdl-request': '1', 'sec-fetch-site': 'same-origin', origin: fixture.origin }, data: { token: fixture.credentials[name].token } });
    assert.equal(response.status(), 200);
    contexts.set(name, ctx); return ctx;
  }
  async function read(name, path) {
    const response = await (await context(name)).request.get(fixture.origin + path, { headers: { 'x-kdl-request': '1', 'sec-fetch-site': 'same-origin' } });
    assert.equal(response.status(), 200, path); return response.json();
  }
  async function command(name, command, payload) {
    const session = await read(name, '/api/online/session'), state = await read(name, '/api/online/workspace');
    const response = await (await context(name)).request.post(fixture.origin + '/api/online/commands', {
      headers: { 'x-kdl-request': '1', 'sec-fetch-site': 'same-origin', origin: fixture.origin, 'x-csrf-token': session.csrfToken },
      data: { operationId: randomUUID(), expectedRevision: state.revision, command, payload } });
    assert.equal(response.status(), 200, command + ': ' + await response.text()); return (await response.json()).result;
  }
  async function pageFor(name) {
    const ctx = await context(name);
    await ctx.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin !== fixture.origin && url.protocol !== 'blob:') { report.blocked.push(url.origin); return route.abort(); }
      const asset = process.env.KDL_UI_LOCAL_STATIC_ASSETS === '1' && builtAssets.assets.get(url.pathname);
      if (asset) return route.fulfill({ status: 200, contentType: asset.type, body: asset.bytes });
      if (url.origin === fixture.origin && !url.pathname.startsWith('/api/')) await take(request);
      if (url.pathname === '/api/online/commands' && request.method() === 'POST') commands.push({ member: name, ...request.postDataJSON() });
      return route.continue();
    });
    const page = await ctx.newPage(); pages.push(page); page.setDefaultTimeout(15000);
    page.on('requestfinished', finish); page.on('requestfailed', request => { finish(request); (injected.has(request) ? report.injectedFailures : report.networkFailures).push({ path: new URL(request.url()).pathname, error: request.failure()?.errorText }); });
    page.on('pageerror', error => report.errors.push(error.message));
    await page.goto(fixture.origin + '/fusion-live.html'); await by(page, 'workbench').waitFor(); return page;
  }
  const shot = async (page, name) => { const file = name + '.png'; await page.screenshot({ path: resolve(output, file) }); report.screenshots.push(file); };
  async function openClass(page, id) {
    await by(page, 'online-tab-local').click();
    const refresh = page.locator('[data-action="refresh-online"]');
    await refresh.click(); await until(() => refresh.isEnabled(), 'class loaded');
    await by(page, 'online-card-' + id).click(); await by(page, 'online-go').waitFor();
  }
  const sourceState = page => page.evaluate(async () => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs'); const store = await openObservationStore();
    try { const rows = []; for (const id of (await store.listSessionIds()).filter(id => id.startsWith('online-'))) {
      const row = await store.read(id); rows.push({ records: row.envelope.snapshot.records, pending: row.envelope.snapshot.session.pendingCaptures,
        blobs: [...row.blobs.values()].filter(item => item.key.startsWith('audio/')).map(item => ({ key: item.key, byteLength: item.bytes.byteLength })) }); } return rows;
    } finally { store.close(); }
  });
  try {
    const roster = await command('admin', 'saveRoster', { schoolName: '虚构界面验证学校', className: '虚构四年级',
      students: [{ number: '1', name: '虚构小甲' }, { number: '2', name: '虚构小乙（长姓名换行检查）' }, { number: '3', name: '虚构小丙' }] });
    const classroom = await command('admin', 'createClass', { title: '虚构四年级 · 足球传接配合与回防观察（长标题换行检查）', rosterId: roster.id,
      studentIds: roster.students.map(item => item.id), plannedStartAt: '2026-10-11T00:00:00.000Z', plannedEndAt: '2026-10-11T23:59:00.000Z', indicatorIds: ['U009', 'U017'], visibility: 'public' });
    for (const name of ['admin', 'first']) await command(name, 'joinClass', { classId: classroom.id });
    await command('first', 'claimStudents', { classId: classroom.id, studentIds: [roster.students[0].id] });
    await command('admin', 'claimStudents', { classId: classroom.id, studentIds: [roster.students[1].id] });
    const first = await pageFor('first'); await openClass(first, classroom.id);
    for (const [width, height] of [[320, 700], [390, 844], [768, 1024], [1365, 900]]) {
      await first.setViewportSize({ width, height }); await shot(first, 'class-observer-' + width);
      if (mode !== 'before') {
        check('observer class stays in viewport at ' + width, await first.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        check('observer has primary observation and no administrator end action at ' + width, await by(first, 'online-go').isVisible() && await by(first, 'online-close-class').count() === 0);
      }
    }
    const admin = await pageFor('admin'); await openClass(admin, classroom.id);
    for (const [width, height] of [[390, 844], [1365, 900]]) { await admin.setViewportSize({ width, height }); await shot(admin, 'class-admin-' + width); }
    if (mode !== 'before') {
      check('administrator class actions are separate from the personal primary action', await by(admin, 'online-class-admin').isVisible()
        && await by(admin, 'online-class-admin').getByTestId('online-close-class').isVisible()
        && await by(admin, 'online-class-primary').getByTestId('online-close-class').count() === 0
        && await by(admin, 'online-class-primary').getByTestId('online-go').isVisible());
      await by(admin, 'online-class-settings').click();
      await by(admin, 'online-dialog-cancel').click();
      check('class settings closes back to its trigger with visible keyboard focus', await by(admin, 'online-class-settings').evaluate(node => document.activeElement === node));
    }
    await first.bringToFront(); await first.setViewportSize({ width: 390, height: 844 });
    await by(first, 'online-go').evaluate(node => { node.click(); node.click(); }); await by(first, 'record-button').waitFor();
    if (mode !== 'before') check('repeated GO sends one start command', commands.filter(item => item.member === 'first' && item.command === 'observationAction' && item.payload.action === 'start').length === 1);
    for (const [width, height] of [[320, 700], [390, 844], [768, 1024], [1365, 900]]) {
      await first.setViewportSize({ width, height }); await shot(first, 'observation-empty-' + width);
      if (mode !== 'before') {
        const box = await by(first, 'record-button').boundingBox();
        check('recorder is visible and reachable at ' + width, box && box.height >= 44 && box.y >= 0 && box.y + box.height <= height + 1);
        check('observation does not overflow at ' + width, await first.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      }
    }
    await first.setViewportSize({ width: 390, height: 844 });
    if (mode !== 'before') check('open classroom offers personal exit without a misleading completion action', await by(first, 'back-workbench').isVisible() && !(await by(first, 'finish-observation').isVisible()));
    await by(first, 'record-button').click(); await until(async () => (await by(first, 'record-button').textContent()).includes('按住'), 'microphone ready');
    await by(first, 'record-button').focus(); await first.keyboard.down(' '); await until(async () => await by(first, 'record-button').getAttribute('aria-pressed') === 'true', 'record started');
    if (mode !== 'before') check('recording disables personal navigation and management', await by(first, 'back-workbench').isDisabled() && await by(first, 'demo-settings').isDisabled());
    await first.waitForTimeout(800); await first.keyboard.up(' '); await until(async () => (await sourceState(first)).some(item => item.pending.length), 'local original captured');
    const manual = first.locator('[data-testid^="manual-"]').filter({ hasText: '手动输入' }).last();
    await manual.click(); await by(first, 'record-text-input').fill('虚构小甲发现右侧空位后提醒同伴，并完成一次传接配合。'); await by(first, 'save-record-text').click();
    await until(async () => (await sourceState(first)).some(item => item.records.length === 1), 'manual first text saved');
    for (const [width, height] of [[390, 844], [1365, 900]]) { await first.setViewportSize({ width, height }); await shot(first, 'observation-record-' + width); }
    if (mode === 'before') return;
    await first.setViewportSize({ width: 390, height: 844 });
    await by(first, 'back-workbench').click(); await by(first, 'online-go').waitFor();
    check('personal exit pauses only this member and keeps class open', (await read('first', '/api/online/classes/' + classroom.id)).classroom.status === 'open'
      && (await read('first', '/api/online/classes/' + classroom.id)).classroom.members.find(item => item.memberId === sharedMembers.first).observation.state === 'paused');
    await by(first, 'online-go').click(); await by(first, 'record-button').waitFor();
    check('return restores locally saved original record', (await sourceState(first)).some(item => item.records[0]?.rawText.includes('虚构小甲发现')));
    check('no browser errors or unexpected providers', !report.errors.length && !report.networkFailures.length && !report.blocked.length && fixture.forbiddenAsrCalls === 0,
      { errors: report.errors, networkFailures: report.networkFailures, blocked: report.blocked });
  } catch (error) { report.failure = error.message; for (let i = 0; i < pages.length; i++) await shot(pages[i], 'failure-' + i).catch(() => {}); throw error; }
  finally { await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify({ mode, output, checks: report.checks.length, failure: report.failure })); }
});
