import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { appRoot } from '../scripts/files.mjs';
import { buildCurrentObservation } from '../scripts/current-observation.mjs';
import { localAssets } from '../scripts/m014-local.mjs';
import { browserDependencies, createSharedBrowserFixture, sharedMembers } from './m028/shared-browser-fixture.mjs';

test('administrator and observer are phone roles with usable management at 320, 390 and 430px', { timeout: 180000 }, async t => {
  const output = resolve(appRoot, 'evidence', 'm028-phone-admin-ui-' + new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(output, { recursive: true });
  const outputDirectory = resolve(appRoot, 'dist-current-observation-phone-admin-check');
  const manifest = await buildCurrentObservation({ outputDirectory }), built = await localAssets({ outputDirectory });
  const fixture = await createSharedBrowserFixture(built), { chromium, executablePath } = browserDependencies();
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--disable-background-networking', '--no-proxy-server'] });
  t.after(async () => { await browser.close(); await fixture.close(); });
  const report = { buildSha256: manifest.sha256, checks: [], errors: [], failedRequests: [], external: [], screenshots: [], files: {},
    environment: 'Actual Windows Chrome and isolated HTTPS/SQLite/IndexedDB; fictional accounts, 320x568/390x844/430x844 phone touch/viewport emulation, plus 480px short viewport. 1365px is compatibility only. No real mobile keyboard/hardware or cloud services.' };
  for (const file of ['frontend/online-classroom.js', 'frontend/online-classroom.css', 'frontend/fusion-card-portal.js', 'frontend/fusion-live-portal.js',
    'frontend/single-screen.css', 'frontend/screen-motion.js', 'backend/m028-online-store.mjs', 'backend/m028-online-api.mjs', 'tests/m028-phone-admin-ui-browser.test.mjs'])
    report.files[file] = createHash('sha256').update(await readFile(resolve(appRoot, file))).digest('hex');
  const check = (name, pass, detail) => { report.checks.push({ name, pass: !!pass, detail }); assert.ok(pass, name); };
  const by = (page, id) => page.getByTestId(id), pages = [];
  const wait = async (fn, label) => { const start = Date.now(); while (!await fn()) { if (Date.now() - start > 12000) throw Error('Timed out: ' + label); await new Promise(done => setTimeout(done, 70)); } };
  const command = (actor, name, payload) => fixture.store.execute(sharedMembers[actor], {
    operationId: randomUUID(), expectedRevision: fixture.store.workspace(sharedMembers[actor]).revision, command: name, payload }).result;
  const initialRoster = command('admin', 'saveRoster', { schoolName: '虚构手机验证学校', className: '虚构原有班级',
    students: Array.from({ length: 7 }, (_, index) => ({ name: index ? '虚构原有学生' + (index + 1) : '虚构原有学生', number: String(index + 7) })) });
  const initialClass = command('admin', 'createClass', { title: '手机共同观察课堂', visibility: 'public', rosterId: initialRoster.id,
    studentIds: initialRoster.students.map(x => x.id), indicatorIds: ['U001'], plannedStartAt: new Date(Date.now() + 3600000).toISOString(), plannedEndAt: new Date(Date.now() + 7200000).toISOString() });
  for (const actor of ['first', 'second']) command(actor, 'joinClass', { classId: initialClass.id });
  command('first', 'claimStudents', { classId: initialClass.id, studentIds: [initialRoster.students[0].id] });
  async function login(actor, width) {
    const context = await browser.newContext({ viewport: { width, height: width === 320 ? 568 : 844 }, isMobile: true, hasTouch: true, ignoreHTTPSErrors: true,
      locale: 'zh-CN', timezoneId: 'Asia/Shanghai', reducedMotion: 'reduce' });
    await context.addInitScript(() => {
      window.__adminMotion = [];
      const native = Element.prototype.animate;
      Element.prototype.animate = function (frames, options) {
        const sample = { target: this.dataset.testid || this.className, frames: JSON.parse(JSON.stringify(frames)), options, phase: 'running' };
        window.__adminMotion.push(sample);
        const animation = Reflect.apply(native, this, [frames, options]);
        animation.finished.then(() => { sample.phase = 'finished'; }, () => { sample.phase = 'cancelled'; }); return animation;
      };
    });
    await context.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin !== fixture.origin) { report.external.push(url.origin + url.pathname); return route.abort(); }
      const asset = built.assets.get(url.pathname);
      if (asset) return route.fulfill({ status: 200, contentType: asset.type, body: asset.bytes });
      await new Promise(resolve => setTimeout(resolve, 50));
      return route.continue();
    });
    const page = await context.newPage(); pages.push(page); page.setDefaultTimeout(12000);
    page.on('pageerror', error => report.errors.push(error.message));
    page.on('requestfailed', request => report.failedRequests.push({ path: new URL(request.url()).pathname, error: request.failure()?.errorText }));
    await page.goto(fixture.origin + '/#member=' + fixture.credentials[actor].token);
    await by(page, 'online-card-' + initialClass.id).waitFor({ state: 'attached' });
    await wait(() => by(page, 'online-card-' + initialClass.id).isEnabled(), 'workbench ready'); return page;
  }
  const shot = async (page, name) => { await page.screenshot({ path: resolve(output, name + '.png') }); report.screenshots.push(name + '.png'); };
  const fits = locator => locator.evaluate(n => n.scrollWidth <= n.clientWidth + 1 && n.getBoundingClientRect().left >= -1 && n.getBoundingClientRect().right <= innerWidth + 1);
  const visibleInViewport = locator => locator.evaluate(n => {
    const r = n.getBoundingClientRect();
    if (r.top < -1 || r.bottom > innerHeight + 1 || r.left < -1 || r.right > innerWidth + 1 || r.height < 44) return false;
    for (let p = n.parentElement; p; p = p.parentElement) {
      const style = getComputedStyle(p), box = p.getBoundingClientRect();
      if (/hidden|clip|auto|scroll/.test(style.overflowY) && (r.top < box.top + p.clientTop - 1 || r.bottom > box.top + p.clientTop + p.clientHeight + 1)) return false;
    }
    return true;
  });
  async function tap(page, locator, label) {
    await locator.evaluate(node => { if (node.closest('.online-scroll-list,.online-roster-editor,.online-management-detail')) node.scrollIntoView({ block: 'nearest' }); });
    check(label + ' is completely visible inside its fixed page', await visibleInViewport(locator));
    const point = await locator.evaluate(node => { const r = node.getBoundingClientRect(); const x = r.x + r.width / 2, y = r.y + r.height / 2;
      const hit = document.elementFromPoint(x, y); return hit === node || node.contains(hit) ? { x, y } : null; });
    check(label + ' has an unobstructed physical touch target', !!point);
    await page.touchscreen.tap(point.x, point.y);
  }
  async function fixed(page, label, selector = '[data-testid="online-main"]') {
    const geometry = await page.locator(selector).evaluate(node => ({ width: node.clientWidth, scrollWidth: node.scrollWidth,
      height: node.clientHeight, scrollHeight: node.scrollHeight, scrollTop: node.scrollTop }));
    check(label + ' stays on one fixed screen', geometry.scrollHeight <= geometry.height + 1 && geometry.scrollWidth <= geometry.width + 1 && geometry.scrollTop === 0, geometry);
  }
  async function stepTo(page, fieldId) {
    const target = by(page, fieldId).first();
    for (let count = 0; count < 8 && !await target.isVisible(); count++) {
      const direction = await target.evaluate(node => {
        const steps = [...node.closest('fieldset.online-dialog-fields').querySelectorAll('.online-dialog-step')];
        return steps.indexOf(node.closest('.online-dialog-step')) - steps.findIndex(step => !step.hidden);
      });
      await tap(page, by(page, direction < 0 ? 'online-step-previous' : 'online-dialog-save'), 'form step navigation');
    }
    assert.equal(await target.isVisible(), true, 'requested form field is on the visible step');
    await fixed(page, 'dialog step for ' + fieldId, '[data-testid="online-dialog"]');
  }
  async function finalStep(page) {
    const next = by(page, 'online-dialog-save');
    for (let count = 0; await next.count() && await next.textContent() === '下一步' && count < 8; count++) await tap(page, next, 'next form step');
  }
  const closeDialog = async page => { await finalStep(page); await tap(page, by(page, 'online-dialog-save'), 'save form'); await by(page, 'online-dialog').waitFor({ state: 'hidden' }); };
  const cancelDialog = async page => { await tap(page, by(page, 'online-dialog-cancel'), 'cancel form'); await by(page, 'online-dialog').waitFor({ state: 'hidden' }); };
  async function findPaged(page, id) {
    await by(page, id).waitFor({ state: 'attached' });
    await wait(() => by(page, 'online-refresh').isEnabled(), 'management list settled');
    await by(page, id).scrollIntoViewIfNeeded();
    await fixed(page, 'management local list scrolling'); return by(page, id);
  }
  async function checklistPages(page, id, expected, label) {
    const group = by(page, id);
    const values = new Set(await group.locator('input:visible').evaluateAll(nodes => nodes.map(node => node.value)));
    check(label + ' exposes every authorized choice', values.size === expected.length && expected.every(value => values.has(value)), [...values]);
    check(label + ' has no pagination', await group.getByTestId('online-page-next').count() === 0);
    for (const index of [0, Math.floor(expected.length / 2), expected.length - 1]) {
      const row = group.locator('label').nth(index); await row.scrollIntoViewIfNeeded();
      check(label + ' choice ' + index + ' can scroll fully into view', await visibleInViewport(row));
      await fixed(page, label + ' fixed dialog', '[data-testid="online-dialog"]');
    }
    await group.locator('label').first().scrollIntoViewIfNeeded();
  }
  let lastAdmin;
  try {
    for (const width of [320, 390, 430]) {
      const admin = await login('admin', width); lastAdmin = admin;
      check('administrator uses the same phone workbench ' + width, await by(admin, 'workbench').isVisible() && await by(admin, 'online-tab-classes').isVisible());
      await by(admin, 'online-tab-classes').click(); await by(admin, 'online-create-class').waitFor();
      await wait(() => by(admin, 'online-create-class').isEnabled(), 'phone management settled');
      check('phone navigation and main management actions fit ' + width, await fits(admin.locator('.online-main-nav')) && await fits(admin.locator('.online-management-tools'))
        && await visibleInViewport(by(admin, 'online-create-class')) && await visibleInViewport(by(admin, 'online-rosters')));
      await fixed(admin, 'main management ' + width);
      check('management cards remain one column with native source styling ' + width, await admin.locator('.online-management-classes').evaluate(n => {
        const children = [...n.children].filter(c => !c.hidden); return children.length >= 1 && children.every(c => c.scrollWidth <= c.clientWidth + 1
          && parseFloat(getComputedStyle(c).borderRadius) >= 16 && !!c.querySelector('.online-management-source svg'));
      }));
      await shot(admin, 'management-' + width);
      await tap(admin, await findPaged(admin, 'online-open-' + initialClass.id), 'open administrator classroom ' + width);
      await by(admin, 'online-management-detail').waitFor();
      check('administrator opens dedicated management, without observation tabs ' + width, await by(admin, 'online-management-detail').isVisible() && await by(admin, 'online-section-observe').count() === 0);
      await tap(admin, by(admin, 'online-assign'), 'student assignment remains accessible ' + width);
      await by(admin, 'online-assign-students-deck').waitFor(); await cancelDialog(admin);
      check('administrator also has no same-class students page ' + width, await by(admin, 'online-students-others').count() === 0);
      await tap(admin, by(admin, 'online-delegated-open'), 'delegated handoff remains accessible ' + width);
      await by(admin, 'online-delegated-student').waitFor(); await by(admin, 'online-dialog-save').click();
      await by(admin, 'online-send-deck').waitFor(); await finalStep(admin);
      check('delegated handoff still requires the original on-site confirmation ' + width, await by(admin, 'online-handoff-confirmation').isVisible());
      await cancelDialog(admin); await tap(admin, by(admin, 'online-back-list'), 'return from administrator classroom ' + width);
      await by(admin, 'online-rosters').click(); await by(admin, 'online-new-roster').waitFor();
      check('roster remains within administrator navigation ' + width, await by(admin, 'online-tab-classes').getAttribute('aria-current') === 'page');
      await by(admin, 'online-new-roster').click(); await by(admin, 'online-school').fill('虚构手机学校' + width);
      await by(admin, 'online-class-name').fill('手机验证班' + width);
      await stepTo(admin, 'online-student-number');
      await by(admin, 'online-student-number').fill('07'); await by(admin, 'online-student-name').fill('虚构小甲');
      await by(admin, 'online-add-student').click(); await by(admin, 'online-student-number').nth(1).fill('12');
      await by(admin, 'online-student-name').nth(1).fill('虚构小乙（长姓名手机输入）');
      await by(admin, 'online-add-student').click(); await by(admin, 'online-remove-student').last().click();
      check('phone roster inputs fit and removal affects only the chosen draft row ' + width, await fits(by(admin, 'online-dialog')) && await by(admin, 'online-student-name').count() === 2);
      await shot(admin, 'roster-form-' + width); await closeDialog(admin);
      const roster = fixture.store.workspace(sharedMembers.admin).rosters.find(r => r.className === '手机验证班' + width);
      check('roster saves names and canonical numbers through backend ' + width, roster?.students.length === 2 && roster.students[0].number === '7' && roster.students[1].number === '12');
      await tap(admin, await findPaged(admin, 'online-roster-' + roster.id), 'edit saved roster');
      await stepTo(admin, 'online-student-name'); await by(admin, 'online-student-name').first().fill('虚构小甲已维护');
      check('student editor shows saved students together without pagination ' + width, await by(admin, 'online-student-name').first().isVisible() && await by(admin, 'online-roster-next').count() === 0 && await by(admin, 'online-student-name').nth(1).isVisible()
        && await by(admin, 'online-student-name').nth(1).inputValue() === '虚构小乙（长姓名手机输入）');
      await closeDialog(admin);
      check('roster edit is persisted and an existing classroom snapshot is preserved ' + width,
        fixture.store.workspace(sharedMembers.admin).rosters.find(r => r.id === roster.id).students[0].name === '虚构小甲已维护'
        && fixture.store.classDetails(sharedMembers.admin, initialClass.id).classroom.students[0].name === '虚构原有学生');
      await by(admin, 'online-management').click();
      await wait(() => by(admin, 'online-rosters').evaluate(n => document.activeElement === n), 'roster return focus');
      check('roster back returns focus to its management entry ' + width, await by(admin, 'online-rosters').evaluate(n => document.activeElement === n));
      await by(admin, 'online-create-class').click(); await by(admin, 'online-class-title').fill('手机创建课堂' + width);
      await stepTo(admin, 'online-roster-select'); await by(admin, 'online-roster-select').selectOption(initialRoster.id);
      await checklistPages(admin, 'online-students-select', initialRoster.students.map(student => student.id), 'seven-student checklist ' + width);
      await by(admin, 'online-roster-select').selectOption(roster.id);
      await stepTo(admin, 'online-indicators');
      check('new classroom defaults to all planned indicators ' + width, await by(admin, 'online-indicators').locator('input').evaluateAll(nodes => nodes.length > 0 && nodes.every(node => node.checked)));
      await checklistPages(admin, 'online-indicators', fixture.store.workspace(sharedMembers.admin).indicators.map(item => item.id), 'indicator checklist ' + width);
      await by(admin, 'online-indicators').locator('input:visible').first().check();
      await by(admin, 'online-indicators').locator('input:visible').first().uncheck();
      await stepTo(admin, 'online-planned-start');
      const start = await by(admin, 'online-planned-start').inputValue();
      await by(admin, 'online-planned-end').fill(start); await finalStep(admin); await by(admin, 'online-dialog-save').click();
      check('invalid time remains editable without creating a class ' + width, await admin.locator('.online-error').textContent().then(t => t.includes('结束时间'))
        && !fixture.store.workspace(sharedMembers.admin).classes.some(c => c.title === '手机创建课堂' + width));
      const end = new Date(Date.parse(start + 'Z') + 5400000).toISOString().slice(0, 16);
      await stepTo(admin, 'online-planned-end'); await by(admin, 'online-planned-end').fill(end);
      check('phone creation form and date inputs fit ' + width, await fits(by(admin, 'online-dialog')) && await fits(by(admin, 'online-planned-start')) && await fits(by(admin, 'online-planned-end')));
      await shot(admin, 'create-form-' + width);
      await admin.setViewportSize({ width, height: 480 }); await stepTo(admin, 'online-class-title');
      check('short viewport keeps focused input and save reachable ' + width, await fits(by(admin, 'online-dialog')) && await visibleInViewport(by(admin, 'online-dialog-save')));
      await fixed(admin, '480px high creation dialog ' + width, '[data-testid="online-dialog"]');
      await closeDialog(admin); await admin.setViewportSize({ width, height: width === 320 ? 568 : 844 });
      const created = fixture.store.workspace(sharedMembers.admin).classes.find(c => c.title === '手机创建课堂' + width);
      check('phone creates the selected roster, students and time ' + width, !!created && fixture.store.classDetails(sharedMembers.admin, created.id).classroom.students.length === 2);
      check('created classroom returns to management ' + width, (await by(admin, 'online-back-list').getAttribute('aria-label')).includes('在线课堂管理'));
      await by(admin, 'online-back-list').click();
      await wait(() => by(admin, 'online-open-' + created.id).evaluate(n => document.activeElement === n), 'created class return focus');
      check('return restores the created classroom control ' + width, await by(admin, 'online-open-' + created.id).evaluate(n => document.activeElement === n)
        && await visibleInViewport(by(admin, 'online-open-' + created.id)));
      check('management has one centered primary class entry without duplicate settings ' + width, !await by(admin, 'online-settings-' + created.id).count() && await by(admin, 'online-open-'+created.id).evaluate(n=>{const a=n.getBoundingClientRect(),b=n.parentElement.getBoundingClientRect();return Math.abs((a.left+a.right-b.left-b.right)/2)<2&&a.height>=56;}));
      await by(admin, 'online-open-' + created.id).click(); await by(admin, 'online-class-settings').click();
      await stepTo(admin, 'online-indicators');
      check('editing preserves a deliberately unchecked indicator ' + width, await by(admin, 'online-indicators').locator('input').evaluateAll(nodes => nodes.filter(node => !node.checked).length === 1));
      await stepTo(admin, 'online-class-title');
      await by(admin, 'online-class-title').fill('手机已设定课堂' + width); await by(admin, 'online-visibility').selectOption('private');
      await stepTo(admin, 'online-planned-end'); await by(admin, 'online-planned-end').fill(new Date(Date.parse(end + 'Z') + 1800000).toISOString().slice(0, 16));
      await shot(admin, 'time-settings-' + width); await closeDialog(admin);
      check('phone settings persist time and visibility ' + width, fixture.store.classDetails(sharedMembers.admin, created.id).classroom.visibility === 'private'
        && fixture.store.classDetails(sharedMembers.admin, created.id).classroom.title === '手机已设定课堂' + width);
      await by(admin, 'online-class-settings').click(); await by(admin, 'online-class-title').fill('取消的手机修改');
      await cancelDialog(admin);
      check('cancel preserves server data and returns exact focus ' + width, fixture.store.classDetails(sharedMembers.admin, created.id).classroom.title === '手机已设定课堂' + width
        && await by(admin, 'online-class-settings').evaluate(n => document.activeElement === n));
      await by(admin, 'online-back-list').click();
      await by(admin, 'online-accounts').click(); await tap(admin, await findPaged(admin, 'online-edit-account-' + sharedMembers.first), 'edit observer account');
      check('secondary account controls remain usable on phone ' + width, await fits(by(admin, 'online-dialog')));
      await cancelDialog(admin); await by(admin, 'online-management').click();
      await wait(() => by(admin, 'online-accounts').evaluate(n => document.activeElement === n), 'account return focus');
      check('account back returns to its secondary entry ' + width, await by(admin, 'online-accounts').evaluate(n => document.activeElement === n));
      await by(admin, 'online-tab-local').click(); await by(admin, 'workbench').waitFor();
      const observer = await login('first', width);
      check('observer on same phone has no management entry or controls ' + width, !await by(observer, 'online-tab-classes').count()
        && !await by(observer, 'online-tab-local').count() && !await by(observer, 'online-create-class').count() && !await by(observer, 'online-rosters').count());
      const permission = await observer.evaluate(async () => {
        const headers = { 'x-kdl-request': '1' }, session = await fetch('/api/online/session', { headers }).then(r => r.json()), state = await fetch('/api/online/workspace', { headers }).then(r => r.json());
        return (await fetch('/api/online/commands', { method: 'POST', headers: { ...headers, 'content-type': 'application/json', 'x-csrf-token': session.csrfToken },
          body: JSON.stringify({ operationId: crypto.randomUUID(), expectedRevision: state.revision, command: 'saveRoster', payload: { schoolName: '不得创建', className: '不得创建', students: [{ name: '虚构越权', number: '1' }] } }) })).status;
      });
      check('backend rejects observer management and private class stays hidden ' + width, permission === 403 && !await by(observer, 'online-card-' + created.id).count());
      await shot(observer, 'observer-workbench-' + width);
      await observer.context().close(); if (width !== 430) await admin.context().close();
    }
    await by(lastAdmin, 'online-tab-classes').click();
    await findPaged(lastAdmin, 'online-open-' + initialClass.id);
    await by(lastAdmin, 'online-open-' + initialClass.id).click();
    await lastAdmin.emulateMedia({ reducedMotion: 'no-preference' });
    await lastAdmin.evaluate(() => { window.__adminMotion = []; });
    await tap(lastAdmin, by(lastAdmin, 'online-class-settings'), 'open animated class settings');
    await wait(() => by(lastAdmin, 'online-dialog').getAttribute('data-motion-state').then(value => value === 'open'), 'settings open animation');
    await lastAdmin.evaluate(async () => {
      for (const id of ['online-dialog-save', 'online-step-previous', 'online-dialog-save']) {
        document.querySelector(`[data-testid="${id}"]`).click(); await new Promise(done => setTimeout(done, 45));
      }
    });
    await wait(() => lastAdmin.evaluate(() => document.getAnimations().every(animation => animation.playState !== 'running')), 'settings rapid steps settle');
    check('rapid management step changes end at the requested time step', await by(lastAdmin, 'online-planned-start').isVisible()
      && !await by(lastAdmin, 'online-class-title').isVisible());
    await fixed(lastAdmin, 'animated settings final step', '[data-testid="online-dialog"]');
    await cancelDialog(lastAdmin);
    await wait(() => lastAdmin.evaluate(() => window.__adminMotion.every(item => item.phase !== 'running')), 'closed management animations settle');
    const motion = await lastAdmin.evaluate(() => window.__adminMotion);
    const modal = motion.filter(item => item.target === 'online-dialog');
    check('management uses both opening and closing animation and cleans up every run', modal.some(item => item.options.duration === 340 && item.frames.at(-1).opacity === 1)
      && modal.some(item => item.options.duration === 220 && item.frames.at(-1).opacity === 0)
      && motion.every(item => ['finished', 'cancelled'].includes(item.phase)), modal);
    report.motion = { samples: motion, interpretation: 'Actual Web Animations lifecycle and interrupted-step final state; not physical-device smoothness acceptance.' };
    await lastAdmin.emulateMedia({ reducedMotion: 'reduce' });
    await lastAdmin.setViewportSize({ width: 1365, height: 900 }); await by(lastAdmin, 'online-back-list').click();
    check('wide viewport retains the phone management structure without overflow', await fits(by(lastAdmin, 'online-main'))
      && await lastAdmin.locator('.online-classroom-hub').evaluate(n => n.getBoundingClientRect().width <= 430));
    await wait(() => by(lastAdmin, 'online-refresh').isEnabled(), 'management refresh settled');
    command('admin', 'setRole', { memberId: sharedMembers.second, role: 'admin' }); command('second', 'setRole', { memberId: sharedMembers.admin, role: 'observer' });
    await by(lastAdmin, 'online-refresh').click(); await by(lastAdmin, 'workbench').waitFor();
    check('role demotion removes management and returns the common workbench', !await by(lastAdmin, 'online-tab-classes').count() && !await by(lastAdmin, 'online-create-class').count());
    check('no unexpected browser, network or cloud requests', !report.errors.length && !report.failedRequests.length && !report.external.length && fixture.forbiddenAsrCalls === 0,
      { errors: report.errors, failedRequests: report.failedRequests, external: report.external });
  } catch (error) {
    report.failure = error.message; for (const [i, page] of pages.entries()) if (!page.isClosed()) await shot(page, 'failure-' + i).catch(() => {}); throw error;
  } finally { await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify({ output, checks: report.checks.length, failure: report.failure })); }
});
