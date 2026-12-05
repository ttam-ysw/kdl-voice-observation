// Fictional accounts, isolated SQLite/browser profiles, disabled providers.
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { nuxtAssets, frontendRelease } from './nuxt-frontend.mjs';
import { appRoot } from './files.mjs';
import { createOnlineBrowserFixture, browserDependencies, fictionalMembers } from '../tests/m028/online-browser-fixture.mjs';
import { loadClassroomNitro } from '../backend/nitro/load-classroom-nitro.mjs';
import { installNuxtPhonePreview } from './phone-preview-frame.mjs';

const preview = process.argv.includes('--preview');
const evidence = resolve(appRoot, 'evidence', 'teacher-account-browser-' + new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-'));
await mkdir(evidence, { recursive: true });
const bundle = await nuxtAssets(), nitro = await loadClassroomNitro();
const fixture = await createOnlineBrowserFixture({ ...bundle, teamOptions: { frontendRelease, classroomNitro: nitro } });
for (const [key, name] of [['admin', '体验管理员'], ['first', '周老师'], ['second', '陈老师'], ['late', '待安排老师']]) {
  fixture.store.execute(fictionalMembers.admin, { operationId: randomUUID(), expectedRevision: fixture.store.workspace(fictionalMembers.admin).revision,
    command: 'setRole', payload: { memberId: fictionalMembers[key], displayName: name, role: key === 'admin' ? 'admin' : 'observer' } });
}
const { chromium, executablePath } = browserDependencies();
const browser = await chromium.launch({ executablePath, headless: !preview, args: ['--no-first-run'] });
const adminContext = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
const teacherContext = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
const admin = await adminContext.newPage(), teacher = await teacherContext.newPage();
const checks = [], errors = [];
for (const page of [admin, teacher]) page.on('pageerror', error => errors.push(error.message));
const check = (name, value) => { assert.ok(value, name); checks.push({ name, passed: true }); };
const headers = () => ({ origin: fixture.origin, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1' });
const api = async (context, path, data, csrf) => {
  const response = await context.request.fetch(fixture.origin + path, { method: data === undefined ? 'GET' : 'POST', data,
    headers: { ...headers(), ...(data === undefined ? {} : { 'content-type': 'application/json' }), ...(csrf ? { 'x-csrf-token': csrf } : {}) } });
  assert.equal(response.status(), 200); return response.json();
};
const visit = async (page, path = '/app/') => { await page.goto(fixture.origin + path); await page.waitForLoadState('domcontentloaded'); };
const closed = page => page.locator('[data-testid="teacher-account-dialog"]').waitFor({ state: 'detached' });
const fillAccount = async (page, name, username, password) => {
  await page.getByTestId('teacher-account-name').fill(name);
  await page.getByTestId('teacher-account-username').fill(username);
  await page.getByTestId('teacher-account-password').fill(password);
};
const login = async (page, username, password) => {
  await visit(page); await page.getByTestId('teacher-login-username').fill(username);
  await page.getByTestId('teacher-login-password').fill(password); await page.getByTestId('teacher-login-submit').click();
  await page.getByTestId('pilot-tgmd').waitFor();
};
let teacherId;
try {
  await api(adminContext, '/m025-connect', { token: fixture.credentials.admin.token });
  await visit(admin, '/app/accounts'); await admin.getByTestId('online-add-teacher').waitFor();
  check('administrator account list has compact create control', await admin.getByTestId('online-add-teacher').isVisible());
  await admin.screenshot({ path: resolve(evidence, '01-accounts.png') });
  await admin.getByTestId('online-add-teacher').click();
  await admin.getByTestId('teacher-account-name').waitFor();
  await admin.locator('[data-testid="teacher-account-dialog"][data-dialog-phase="open"]').waitFor();
  await fillAccount(admin, '虚构林老师', 'fictional.lin', 'Fictional-Password-42');
  check('password is masked and creation has no administrator selector', await admin.getByTestId('teacher-account-password').getAttribute('type') === 'password'
    && await admin.getByTestId('teacher-account-dialog').locator('select').count() === 0);
  await admin.getByTestId('teacher-account-password').fill('');
  await admin.screenshot({ path: resolve(evidence, '02-add-teacher.png') });
  await admin.getByTestId('teacher-account-password').fill('Fictional-Password-42');
  await admin.getByTestId('teacher-account-save').click();
  await admin.getByTestId('teacher-account-result').waitFor();
  check('creation success displays account and clears password', (await admin.getByTestId('teacher-account-result').innerText()).includes('fictional.lin')
    && await admin.getByTestId('teacher-account-password').count() === 0);
  await admin.getByTestId('teacher-account-done').click(); await closed(admin);
  teacherId = fixture.store.workspace(fictionalMembers.admin).members.find(member => member.displayName === '虚构林老师').id;
  check('new teacher defaults to ordinary observer', fixture.store.profile(teacherId).role === 'observer');
  await visit(teacher); await teacher.getByTestId('teacher-login-page').waitFor();
  await teacher.screenshot({ path: resolve(evidence, '03-password-login.png') });
  await login(teacher, 'FICTIONAL.LIN', 'Fictional-Password-42');
  const session = await api(teacherContext, '/api/online/session');
  check('password login resolves to the original shared teacher ID', session.member.id === teacherId);
  check('observer has no admin destination', await teacher.getByTestId('online-tab-classes').count() === 0);
  await teacher.getByTestId('pilot-tgmd').click();
  await teacher.getByTestId('tgmd-page').waitFor();
  const tgmd = await api(teacherContext, '/api/tgmd/collaboration');
  check('same login opens TGMD with the identical member ID', tgmd.memberId === teacherId);
  await admin.getByTestId('teacher-account-search').fill('fictional.lin');
  check('search finds the newly created teacher', await admin.locator('[data-member-id]').count() === 1);
  await admin.getByTestId('online-account-' + teacherId).click();
  await admin.getByTestId('teacher-account-edit-credentials').click();
  await admin.getByTestId('teacher-account-password').waitFor();
  await admin.getByTestId('teacher-account-password').fill('Fictional-New-Password-43');
  await admin.getByTestId('teacher-account-save').click(); await admin.getByTestId('teacher-account-result').waitFor();
  await admin.getByTestId('teacher-account-done').click(); await closed(admin);
  await visit(teacher); await teacher.getByTestId('teacher-login-page').waitFor();
  check('reset invalidates old browser session', await teacher.getByTestId('teacher-login-page').isVisible());
  await teacher.getByTestId('teacher-login-username').fill('fictional.lin');
  await teacher.getByTestId('teacher-login-password').fill('Fictional-Password-42');
  await teacher.getByTestId('teacher-login-submit').click(); await teacher.getByTestId('teacher-login-error').waitFor();
  check('old password is rejected and input cleared', await teacher.getByTestId('teacher-login-password').inputValue() === '');
  await login(teacher, 'fictional.lin', 'Fictional-New-Password-43');
  await teacher.getByTestId('teacher-logout').click(); await teacher.getByTestId('teacher-login-page').waitFor();
  check('logout returns to password login', await teacher.getByTestId('teacher-login-page').isVisible());

  // Lose one response after the real server has committed, then recover after reload.
  await admin.getByTestId('teacher-account-search').fill('');
  await admin.getByTestId('online-add-teacher').click();
  await fillAccount(admin, '虚构王老师', 'fictional.wang', 'Fictional-Wang-Password-42');
  await admin.route('**/api/online/accounts/commands', async route => {
    const session = await api(adminContext, '/api/online/session');
    await api(adminContext, '/api/online/accounts/commands', route.request().postDataJSON(), session.csrfToken);
    await route.abort('failed');
  }, { times: 1 });
  await admin.getByTestId('teacher-account-save').click(); await admin.getByTestId('teacher-account-pending').waitFor();
  check('unknown response preserves request without persisting password', await admin.evaluate(() => {
    const key = Object.keys(localStorage).find(key => key.startsWith('kdl.accounts.pending.v1.'));
    return key && !/Fictional|fictional.wang|password|username|displayName/.test(localStorage.getItem(key));
  }));
  await admin.reload(); await admin.getByTestId('teacher-account-resume').waitFor();
  await admin.getByTestId('teacher-account-resume').click(); await admin.getByTestId('teacher-account-reconcile').click();
  await admin.getByTestId('teacher-account-result').waitFor();
  check('reload restores original receipt without duplicate creation', fixture.store.workspace(fictionalMembers.admin).members.filter(row => row.displayName === '虚构王老师').length === 1);
  await admin.getByTestId('teacher-account-done').click(); await closed(admin);
  for (const width of [320, 390, 430]) {
    await admin.setViewportSize({ width, height: 844 }); await admin.getByTestId('online-add-teacher').click();
    await admin.getByTestId('teacher-account-name').waitFor();
    await admin.locator('[data-testid="teacher-account-dialog"][data-dialog-phase="open"]').waitFor();
    const geometry = await admin.getByTestId('teacher-account-dialog').evaluate(element => {
      const box = element.getBoundingClientRect(), save = element.querySelector('[data-testid="teacher-account-save"]').getBoundingClientRect();
      const content = element.querySelector('form'), relay = element.querySelector('[data-dialog-relay]');
      return { left: box.left, right: box.right, bottom: box.bottom, saveBottom: save.bottom, width: innerWidth, height: innerHeight,
        clientWidth: content.clientWidth, scrollWidth: content.scrollWidth, overflow: content.scrollWidth > content.clientWidth + 1,
        // The accepted button morph keeps an inert, transparent relay at the
        // original trigger width. Its layout range is not visible form overflow.
        relayHidden: !relay || relay.inert && relay.getAttribute('aria-hidden') === 'true' && Number(getComputedStyle(relay).opacity) === 0,
        outside: [...element.querySelectorAll('*')].map(node => ({ tag: node.tagName, class: String(node.className), left: node.getBoundingClientRect().left,
          right: node.getBoundingClientRect().right, width: node.getBoundingClientRect().width, position: getComputedStyle(node).position, transform: getComputedStyle(node).transform }))
          .filter(node => node.right > box.right + 1 || node.left < box.left - 1) };
    });
    await writeFile(resolve(evidence, `geometry-${width}.json`), JSON.stringify(geometry));
    check(`create form fits ${width}px with reachable save control`, geometry.left >= 0 && geometry.right <= geometry.width + 1
      && geometry.bottom <= geometry.height + 1 && geometry.saveBottom <= geometry.height && !geometry.overflow && geometry.relayHidden);
    await admin.keyboard.press('Escape'); await closed(admin);
  }
  await admin.getByTestId('online-account-' + fictionalMembers.admin).click();
  await admin.getByTestId('teacher-account-edit-credentials').click();
  await admin.getByTestId('teacher-account-username').fill('fictional.admin');
  await admin.getByTestId('teacher-account-password').fill('Fictional-Admin-Password-42');
  await admin.getByTestId('teacher-account-save').click();
  await admin.getByTestId('teacher-login-page').waitFor();
  await login(admin, 'fictional.admin', 'Fictional-Admin-Password-42');
  const resetAdmin = await api(adminContext, '/api/online/session');
  check('existing administrator sets password on the same account and returns through login', resetAdmin.member.id === fictionalMembers.admin && resetAdmin.member.role === 'admin');
  await visit(admin, '/app/accounts'); await admin.getByTestId('online-add-teacher').waitFor();
  check('no runtime page errors or supplier calls', errors.length === 0 && fixture.forbiddenAsrCalls === 0);
  await writeFile(resolve(evidence, 'report.json'), JSON.stringify({ mode: 'FICTIONAL_REAL_NUXT_NITRO_ACCOUNTS', checks, pageErrors: errors,
    frontend: bundle.manifest.sha256, nitro: nitro.manifest.release, supplierCalls: fixture.forbiddenAsrCalls, realDevice: false, productionChanged: false }, null, 2));
  console.log(JSON.stringify({ evidence, passed: checks.length, frontend: bundle.manifest.sha256, supplierCalls: fixture.forbiddenAsrCalls }));
  if (preview) {
    await adminContext.addInitScript(installNuxtPhonePreview, 'administrator');
    await teacherContext.addInitScript(installNuxtPhonePreview, 'observer');
    await admin.setViewportSize({ width: 1100, height: 1000 }); await teacher.setViewportSize({ width: 1100, height: 1000 });
    await admin.reload(); await login(teacher, 'fictional.lin', 'Fictional-New-Password-43');
    await admin.evaluate(() => { document.title = 'KDL 管理端 · 新增老师（虚构资料）'; });
    await teacher.evaluate(() => { document.title = 'KDL 观察端 · 共用账号（虚构资料）'; });
    console.log(JSON.stringify({ preview: fixture.origin + '/app/', admin: fixture.origin + '/app/accounts', fictional: true }));
    await new Promise(resolve => browser.once('disconnected', resolve));
  }
} catch (error) {
  await Promise.allSettled([admin.screenshot({ path: resolve(evidence, 'failure-admin.png') }), teacher.screenshot({ path: resolve(evidence, 'failure-observer.png') })]);
  await writeFile(resolve(evidence, 'failure.json'), JSON.stringify({ message: error.message, checks, pageErrors: errors }, null, 2));
  throw error;
} finally { await browser.close(); await fixture.close(); }
