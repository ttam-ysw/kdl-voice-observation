import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { changeMember } from '../backend/m025-members.mjs';
const dir = process.env.KDL_M027_ENTRY_RUNTIME, runtime = JSON.parse(await readFile(resolve(dir, 'stdout.log'), 'utf8'));
const out = resolve('evidence/m027-ui-alignment-20260929/shared'); await mkdir(out, { recursive: true });
let links;
try { links = JSON.parse(await readFile(resolve(dir, 'entry-links.json'), 'utf8')); }
catch { const observer = changeMember(runtime.stateDirectory, 'create', 'fictional-observer'); links = { teacher: runtime.pairedUrl, observer: `${runtime.origin}/#member=${observer.token}`, setup: runtime.setupUrl }; await writeFile(resolve(dir, 'entry-links.json'), JSON.stringify(links), { mode: 0o600 }); }
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const contexts = [], pages = [], report = { scope: 'Two isolated desktop members, fictional text, synthetic microphone, actual LAN backend.', checks: [], errors: [] };
const check = (name, value) => { report.checks.push({ name, pass: !!value }); assert.ok(value, name); };
const closed = p => p.waitForFunction(() => !document.querySelector('dialog[open]'));
async function create(page, shared) {
  await page.getByTestId('new-class').click(); await page.getByTestId('class-name').fill('虚构双成员课堂'); await page.getByTestId('create-class').click(); await closed(page);
  await page.getByTestId('add-candidates').click(); await page.getByTestId('candidate-names').fill('蓝07'); await page.getByTestId('save-candidates').click(); await closed(page);
  await page.getByTestId('choose-0').check(); await page.getByTestId('start-class').click(); await page.getByTestId('fictional-confirm').check();
  if (shared) await page.getByTestId('join-class-id').fill(shared);
  await page.getByTestId('confirm-start').click(); await page.getByTestId('fusion-workspace').waitFor(); await closed(page);
}
try {
  for (const role of ['teacher', 'observer']) {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 } }); contexts.push(context);
    await context.route('**/*', r => new URL(r.request().url()).origin === runtime.origin ? r.continue() : r.abort());
    const page = await context.newPage(); pages.push(page); page.setDefaultTimeout(20000); page.on('pageerror', e => report.errors.push(e.message));
    await page.goto(links[role]); await page.getByTestId('workbench').waitFor();
  }
  const [teacher, observer] = pages; await create(teacher);
  await teacher.getByTestId('demo-settings').click();
  const classId = (await teacher.getByTestId('fusion-class-id').innerText()).split('：')[1].trim();
  await teacher.getByTestId('fusion-grant-member-id').fill('fictional-observer'); await teacher.getByTestId('fusion-grant').click();
  await teacher.waitForFunction(() => document.querySelector('dialog').textContent.includes('观察员已获授权')); await teacher.getByTestId('detail-close').click(); await closed(teacher);
  await create(observer, classId);
  await observer.getByTestId('demo-settings').click(); check('observer bound to same classroom', (await observer.getByTestId('fusion-class-id').innerText()).includes(classId));
  check('observer cannot grant members', await observer.getByTestId('fusion-grant').count() === 0); await observer.getByTestId('detail-close').click(); await closed(observer);
  await observer.getByTestId('record-button').click(); await observer.waitForFunction(() => document.querySelector('[data-testid="recorder"]').dataset.phase === 'ready');
  const box = await observer.getByTestId('record-button').boundingBox(); await observer.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await observer.mouse.down();
  await observer.waitForFunction(() => document.querySelector('[data-testid="recorder"]').dataset.phase === 'recording'); await observer.waitForTimeout(1700); await observer.mouse.up();
  await observer.locator('[data-testid^="manual-"]').first().click(); await observer.getByTestId('record-text-input').fill('蓝07在虚构比赛中完成一次传球。'); await observer.getByTestId('save-record-text').click(); await closed(observer);
  await observer.waitForFunction(() => document.querySelector('.fusion-inline-analysis')?.textContent.includes('原文已同步'));
  await teacher.getByTestId('demo-settings').click(); await teacher.getByTestId('fusion-refresh').click(); await teacher.waitForFunction(() => document.querySelector('dialog').textContent.includes('已核对同步状态')); await teacher.getByTestId('detail-close').click(); await closed(teacher);
  await teacher.locator('.m021-card:not([hidden])').waitFor();
  check('observer original appears in teacher same-card UI', (await teacher.locator('.m021-card').innerText()).includes('完成一次传球'));
  await teacher.locator('[data-testid^="details-"]').first().click(); check('teacher cannot edit another member source', await teacher.getByTestId('revoke-record').isHidden() && await teacher.getByTestId('save-edit').count() === 0);
  check('remote display does not claim to own first original', (await teacher.locator('.fusion-source').textContent()).includes('首次原文和原音保存在对方设备'));
  await teacher.screenshot({ path: resolve(out, 'teacher-remote-detail.png') }); await teacher.getByTestId('detail-close').click(); await closed(teacher);
  await teacher.reload(); await teacher.getByTestId('enter-class').click(); await teacher.locator('.m021-card').waitFor(); check('shared source survives reload', (await teacher.locator('.m021-card').innerText()).includes('完成一次传球'));
  for (const page of [observer, teacher]) { await page.getByTestId('finish-observation').click(); await page.getByTestId('confirm-finish').click(); await page.getByTestId('workbench').waitFor(); }
  check('both members can end their own local observation', true);
} catch (e) { report.failure = String(e.message).replace(/#member=\S+/g, '#member=[redacted]'); }
finally { for (const c of contexts) await c.close(); await browser.close(); }
report.passed = !report.failure && !report.errors.length && report.checks.every(c => c.pass);
await writeFile(resolve(out, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report)); if (!report.passed) process.exitCode = 1;
