import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { appRoot } from '../scripts/files.mjs';
import { buildCurrentObservation } from '../scripts/current-observation.mjs';
import { localAssets } from '../scripts/m014-local.mjs';
import { browserDependencies, createSharedBrowserFixture, sharedMembers } from './m028/shared-browser-fixture.mjs';

test('one workbench shows authorized classrooms and preserves native cards, roles and local metadata', { timeout: 180000 }, async t => {
  const output = resolve(appRoot, 'evidence', 'm028-unified-classroom-ui-' + new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(output, { recursive: true });
  const outputDirectory = resolve(appRoot, 'dist-current-observation-unified-ui-check');
  const manifest = await buildCurrentObservation({ outputDirectory }), built = await localAssets({ outputDirectory });
  const fixture = await createSharedBrowserFixture(built), { chromium, executablePath } = browserDependencies();
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--disable-background-networking', '--no-proxy-server'] });
  t.after(async () => { await browser.close(); await fixture.close(); });
  const report = { buildSha256: manifest.sha256, checks: [], errors: [], failedRequests: [], injectedFailures: [], external: [], screenshots: [], files: {},
    environment: 'Actual desktop Chrome, full product assets, isolated real HTTPS/SQLite/IndexedDB; fictional data; 320/390/768/1365px viewports and emulated touch. Analysis gateway intentionally absent. No cloud, physical mobile devices, or uploaded-image pixel comparison.' };
  for (const file of ['frontend/fusion-card-portal.js', 'frontend/fusion-live-portal.js', 'frontend/online-classroom.js', 'frontend/online-classroom.css',
    'frontend/online-observation-bridge.js', 'frontend/fusion-portal-store.js', 'backend/m028-online-store.mjs', 'tests/m028-unified-classroom-ui-browser.test.mjs'])
    report.files[file] = createHash('sha256').update(await readFile(resolve(appRoot, file))).digest('hex');
  const check = (name, pass, detail) => { report.checks.push({ name, pass: !!pass, detail }); assert.ok(pass, name); };
  const by = (page, id) => page.getByTestId(id), pages = [], expectedFailures = new WeakSet(), detailRequests = [];
  const wait = async (fn, label) => { const start = Date.now(); while (!await fn()) { if (Date.now() - start > 12000) throw Error('Timed out: ' + label); await new Promise(done => setTimeout(done, 70)); } };
  const command = (actor, name, payload) => fixture.store.execute(sharedMembers[actor], {
    operationId: randomUUID(), expectedRevision: fixture.store.workspace(sharedMembers[actor]).revision, command: name, payload }).result;
  const roster = command('admin', 'saveRoster', { schoolName: '虚构验证学校', className: '虚构卡牌班',
    students: [{ name: '虚构小甲', number: '07' }, { name: '虚构小乙', number: '12' }, { name: '虚构小丙', number: '18' }] });
  const start = new Date(Date.now() + 14400000).toISOString(), end = new Date(Date.now() + 18000000).toISOString();
  const makeClass = (title, visibility = 'public') => command('admin', 'createClass', { title, visibility, rosterId: roster.id,
    studentIds: roster.students.map(s => s.id), indicatorIds: ['U001', 'U002'], plannedStartAt: start, plannedEndAt: end });
  const joined = makeClass('访谈体验课（本机）'), publicClass = makeClass('公开接传球观察'), secret = makeClass('仅管理可见的虚构课堂', 'private'), invited = makeClass('邀请中的虚构课堂', 'private');
  command('first', 'joinClass', { classId: joined.id });
  command('second', 'joinClass', { classId: joined.id });
  command('first', 'claimStudents', { classId: joined.id, studentIds: [roster.students[0].id] });
  command('second', 'claimStudents', { classId: joined.id, studentIds: [roster.students[1].id] });
  const invitation = command('admin', 'invite', { classId: invited.id, memberId: sharedMembers.first });
  async function login(actor) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, ignoreHTTPSErrors: true,
      locale: 'zh-CN', timezoneId: 'Asia/Shanghai', reducedMotion: 'reduce' });
    await context.route('**/*', route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin !== fixture.origin) { report.external.push(url.origin + url.pathname); return route.abort(); }
      const asset = built.assets.get(url.pathname);
      return asset ? route.fulfill({ status: 200, contentType: asset.type, body: asset.bytes }) : route.continue();
    });
    const page = await context.newPage(); pages.push(page); page.setDefaultTimeout(12000);
    page.on('pageerror', error => report.errors.push(error.message));
    page.on('requestfailed', request => (expectedFailures.has(request) ? report.injectedFailures : report.failedRequests).push(new URL(request.url()).pathname));
    page.on('request', request => { if (/\/api\/online\/classes\//.test(request.url())) detailRequests.push({ actor, path: new URL(request.url()).pathname }); });
    await page.goto(fixture.origin + '/#member=' + fixture.credentials[actor].token);
    await by(page, 'workbench').waitFor(); await by(page, 'online-card-' + joined.id).waitFor();
    await wait(() => by(page, 'online-card-' + joined.id).isEnabled(), 'initial cards loaded'); return page;
  }
  async function refreshCards(page) {
    const button = page.locator('[data-action="refresh-online"]'); await button.click(); await wait(() => button.isEnabled(), 'cards refreshed');
  }
  const localMetadata = page => page.evaluate(async owner => {
    const store = await (await import('/fusion-portal-store.js')).openFusionPortalStore(owner);
    try { return await store.read(); } finally { store.close(); }
  }, sharedMembers.first);
  async function createLocal(page, title) {
    await page.locator('[data-action="create"]').click(); await page.locator('#class-name').fill(title);
    await page.locator('[data-panel-ok]').click(); await page.locator('#panel').waitFor({ state: 'hidden' });
  }
  async function shot(page, name) { await page.screenshot({ path: resolve(output, name + '.png') }); report.screenshots.push(name + '.png'); }
  let first, admin;
  try {
    first = await login('first');
    check('observer has one workbench and no separate online list or administrator tab', await by(first, 'online-tab-classes').count() === 0
      && await first.locator('.classrooms').count() === 1 && await first.locator('.service-notice').textContent().then(t => t.includes('在线课堂仍可进入')));
    check('visible classroom cards obey public and invitation scope', await by(first, 'online-card-' + secret.id).count() === 0
      && await by(first, 'online-card-' + invited.id).isVisible());
    await createLocal(first, '线上练习（本地草稿）'); await createLocal(first, '本地配合观察');
    await first.locator('[data-action="objects"]').first().click(); await first.locator('#candidate-names').fill('绿07、红12');
    await first.locator('[data-panel-ok]').click(); await first.locator('#panel').waitFor({ state: 'hidden' });
    await first.locator('.candidate-card').first().click();
    const before = await localMetadata(first), localId = before.classes.at(-1).id;
    check('local creation and selection still persist independently', before.classes.length === 2 && before.classes.at(-1).selected.length === 1);
    const cards = await first.locator('.classrooms .class-card').evaluateAll(nodes => nodes.map(n => ({ source: n.dataset.classSource,
      title: n.querySelector('strong').textContent, color: getComputedStyle(n).getPropertyValue('--accent').trim(), icon: !!n.querySelector('svg'), label: n.querySelector('.class-card-source span').textContent })));
    check('authorized online classrooms precede local cards in the original list', cards.slice(0, 3).every(c => c.source === 'online') && cards.slice(3).every(c => c.source === 'local'), cards);
    check('public online classrooms precede private invited classrooms', await first.locator('.classrooms .class-card').nth(2).getAttribute('data-online-class') === invited.id);
    check('online green and local red use explicit source, including misleading titles', cards.filter(c => c.source === 'online').every(c => c.color === '#248641')
      && cards.filter(c => c.source === 'local').every(c => c.color === '#c93430') && cards.every(c => c.icon && c.label.includes('课堂')));
    for (const [width, height] of [[320, 740], [390, 844], [768, 1024], [1365, 900]]) {
      await first.setViewportSize({ width, height });
      await by(first, 'workbench').evaluate(n => { n.scrollTop = 0; }); await shot(first, 'observer-workbench-' + width);
      check('workbench cards remain readable without horizontal overflow ' + width, await first.locator('.classrooms').evaluate(n =>
        n.scrollWidth <= n.clientWidth + 1 && [...n.children].every(c => c.getBoundingClientRect().height >= 44 && c.scrollWidth <= c.clientWidth + 1)));
      await by(first, 'online-card-' + joined.id).focus(); await first.keyboard.press('Enter'); await by(first, 'online-go').waitFor();
      await shot(first, 'observer-detail-' + width);
      check('detail keeps source permissions and native subject-card hierarchy ' + width,
        await first.locator('.online-student-deck .candidate-card').count() === 3 && await by(first, 'online-class-admin').count() === 0
        && await first.locator('.online-student-deck .card-face[aria-hidden=false] .card-corner').allTextContents().then(v => v.sort().join(',') === roster.students.map(s => s.name).sort().join(',')));
      check('detail and student cards fit the viewport ' + width, await by(first, 'online-main').evaluate(n => n.scrollWidth <= n.clientWidth + 1)
        && await first.locator('.online-student-deck .candidate-card').evaluateAll(nodes => nodes.every(n => n.scrollWidth <= n.clientWidth + 1)));
      await by(first, 'online-back-list').click(); await by(first, 'workbench').waitFor();
      check('return restores exact classroom card focus ' + width, await by(first, 'online-card-' + joined.id).evaluate(n => document.activeElement === n));
    }
    check('online navigation and refresh never serialize online classes into local metadata', JSON.stringify(before) === JSON.stringify(await localMetadata(first))
      && await first.locator(`[data-class="${localId}"]`).getAttribute('aria-pressed') === 'true');
    await by(first, 'online-card-' + publicClass.id).click(); await by(first, 'online-class-preview').waitFor();
    check('unjoined public card shows only summary and an explicit join action', await by(first, 'online-join-' + publicClass.id).isVisible()
      && !await first.locator('.online-student').count() && !await by(first, 'online-materials').count()
      && !detailRequests.some(r => r.actor === 'first' && r.path.endsWith('/' + publicClass.id)));
    const forbidden = await first.evaluate(async id => (await fetch('/api/online/classes/' + id, { headers: { 'x-kdl-request': '1' } })).status, publicClass.id);
    check('backend still rejects unjoined public detail access', forbidden === 404);
    await shot(first, 'public-before-join-1365');
    await by(first, 'online-join-' + publicClass.id).click(); await by(first, 'online-claim').waitFor();
    check('explicit join opens details without starting observation', fixture.store.workspace(sharedMembers.first).classes.find(c => c.id === publicClass.id).myObservationState === 'joined'
      && await by(first, 'online-go').isDisabled());
    await by(first, 'online-back-list').click();
    command('admin', 'withdrawInvitation', { invitationId: invitation.id }); await refreshCards(first);
    check('revoked visibility removes the private card on refresh', !await by(first, 'online-card-' + invited.id).count());
    await first.route('**/api/online/workspace', route => { expectedFailures.add(route.request()); return route.abort('connectionfailed'); });
    await refreshCards(first);
    check('failed refresh retains cards and local selection with visible recovery', await first.locator('.classrooms-status').textContent().then(t => t.includes('暂未更新'))
      && await first.locator(`[data-class="${localId}"]`).getAttribute('aria-pressed') === 'true');
    await first.unroute('**/api/online/workspace'); await refreshCards(first);
    check('manual refresh recovers and leaves local storage unchanged', !await first.locator('.classrooms-status').textContent().then(t => t.includes('暂未更新'))
      && JSON.stringify(before) === JSON.stringify(await localMetadata(first)));
    await first.reload(); await by(first, 'online-card-' + joined.id).waitFor();
    check('browser reload restores local classroom selection and source labels', await first.locator(`[data-class="${localId}"]`).getAttribute('aria-pressed') === 'true'
      && JSON.stringify(before) === JSON.stringify(await localMetadata(first)));
    await first.emulateMedia({ reducedMotion: 'no-preference' }); await first.reload();
    await wait(() => first.locator('.m027-card-portal').getAttribute('data-entry').then(v => v === 'settled'), 'normal motion settles');
    await by(first, 'online-card-' + joined.id).click(); await by(first, 'online-go').waitFor(); await by(first, 'online-back-list').click();
    check('normal motion preserves classroom entry, selection and return', await first.locator(`[data-class="${localId}"]`).getAttribute('aria-pressed') === 'true'
      && JSON.stringify(before) === JSON.stringify(await localMetadata(first)));

    admin = await login('admin'); await by(admin, 'online-tab-classes').click(); await by(admin, 'online-create-class').waitFor();
    check('administrator has a named management destination', await by(admin, 'online-tab-classes').textContent() === '在线课堂管理'
      && await by(admin, 'online-rosters').textContent() === '课堂名单' && await by(admin, 'online-settings-' + joined.id).isVisible());
    for (const width of [390, 1365]) { await admin.setViewportSize({ width, height: 900 }); await shot(admin, 'admin-management-' + width);
      check('management fits viewport ' + width, await by(admin, 'online-main').evaluate(n => n.scrollWidth <= n.clientWidth + 1)); }
    await by(admin, 'online-settings-' + joined.id).click(); await by(admin, 'online-class-title').fill('访谈体验课（本机）· 已更新');
    const plannedStart = await by(admin, 'online-planned-start').inputValue();
    await by(admin, 'online-planned-end').fill(new Date(Date.parse(plannedStart + 'Z') + 7200000).toISOString().slice(0, 16));
    await by(admin, 'online-dialog-save').click(); await by(admin, 'online-dialog').waitFor({ state: 'hidden' });
    check('management settings save through guarded backend', fixture.store.classDetails(sharedMembers.admin, joined.id).classroom.title.endsWith('已更新'));
    await by(admin, 'online-rosters').click(); await by(admin, 'online-new-roster').waitFor();
    await by(admin, 'online-roster-' + roster.id).click(); await by(admin, 'online-school').fill('虚构验证学校（已维护）');
    await by(admin, 'online-dialog-save').click(); await by(admin, 'online-dialog').waitFor({ state: 'hidden' });
    check('roster maintenance remains in management and preserves existing classroom snapshot', fixture.store.workspace(sharedMembers.admin).rosters[0].schoolName.endsWith('已维护）')
      && fixture.store.classDetails(sharedMembers.admin, joined.id).classroom.students[0].name === roster.students[0].name);
    await by(admin, 'online-management').click(); await by(admin, 'online-create-class').click();
    await by(admin, 'online-class-title').fill('管理员创建的虚构课'); await by(admin, 'online-indicators').locator('input').first().check();
    await by(admin, 'online-dialog-save').click(); await by(admin, 'online-dialog').waitFor({ state: 'hidden' });
    check('administrator creates a classroom through the management entry', fixture.store.workspace(sharedMembers.admin).classes.some(c => c.title === '管理员创建的虚构课'));
    await by(admin, 'online-tab-local').click(); await refreshCards(admin); await by(admin, 'online-card-' + joined.id).click();
    for (const width of [390, 1365]) { await admin.setViewportSize({ width, height: 900 }); await shot(admin, 'admin-detail-' + width); }
    check('administrator detail keeps management separate from personal observation', await by(admin, 'online-class-admin').isVisible()
      && await first.locator('[data-testid="online-class-admin"]').count() === 0);
    command('admin', 'setRole', { memberId: sharedMembers.second, role: 'admin' });
    command('second', 'setRole', { memberId: sharedMembers.admin, role: 'observer' });
    await by(admin, 'online-refresh').click(); await wait(() => by(admin, 'online-refresh').isEnabled(), 'role refreshed');
    check('role demotion removes management controls and full detail for an unjoined classroom', !await by(admin, 'online-tab-classes').count()
      && !await by(admin, 'online-class-admin').count() && await by(admin, 'online-class-preview').isVisible());
    check('no unexpected requests, browser errors or provider calls', !report.errors.length && !report.failedRequests.length && !report.external.length && fixture.forbiddenAsrCalls === 0,
      { errors: report.errors, requests: report.failedRequests, external: report.external });
  } catch (error) {
    report.failure = error.message; for (const [index, page] of pages.entries()) await shot(page, 'failure-' + index).catch(() => {}); throw error;
  } finally { await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify({ output, checks: report.checks.length, failure: report.failure })); }
});
