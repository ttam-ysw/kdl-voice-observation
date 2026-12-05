import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { appRoot } from '../scripts/files.mjs';
import { buildCurrentObservation } from '../scripts/current-observation.mjs';
import { localAssets } from '../scripts/m014-local.mjs';
import { browserDependencies, createSharedBrowserFixture, sharedMembers } from './m028/shared-browser-fixture.mjs';

test('classroom and capture UI preserve role semantics, originals and focused recording', { timeout: 210000 }, async t => {
  const mode = process.env.KDL_CLASS_UI_CAPTURE === 'before' ? 'before' : 'after';
  const output = resolve(appRoot, 'evidence', 'm028-class-observation-ui-' + mode + '-' + new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(output, { recursive: true });
  const outputDirectory = resolve(appRoot, 'dist-current-observation-class-ui-check');
  const manifest = await buildCurrentObservation({ outputDirectory });
  const report = { mode, environment: 'Actual full product, isolated loopback HTTPS/SQLite/IndexedDB, fictional members and manual text, synthetic microphone. No real ASR/model/device acceptance.',
    buildSha256: manifest.sha256, checks: [], errors: [], networkFailures: [], injectedFailures: [], blocked: [], screenshots: [], files: {} };
  for (const file of ['frontend/online-classroom.js', 'frontend/online-classroom.css', 'frontend/online-observation-bridge.js', 'frontend/fusion-workspace.js', 'tests/m028-class-observation-ui-browser.test.mjs'])
    report.files[file] = createHash('sha256').update(await readFile(resolve(appRoot, file))).digest('hex');
  const check = (name, pass, detail) => { report.checks.push({ name, pass: !!pass, detail }); assert.ok(pass, name); };
  const builtAssets = await localAssets({ outputDirectory });
  report.staticDelivery = 'Hash-verified build assets fulfilled locally; authentication, commands, audio and sync use real loopback HTTPS.';
  const fixture = await createSharedBrowserFixture(builtAssets);
  const { chromium, executablePath } = browserDependencies();
  const browser = await chromium.launch({ executablePath, headless: true,
    args: ['--disable-background-networking', '--no-proxy-server', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  t.after(async () => { await browser.close(); await fixture.close(); });
  const origin = fixture.origin, by = (page, id) => page.getByTestId(id), injectedRequests = new WeakSet();
  const command = (actor, name, payload) => fixture.store.execute(sharedMembers[actor], {
    operationId: randomUUID(), expectedRevision: fixture.store.workspace(sharedMembers[actor]).revision, command: name, payload }).result;
  const roster = command('admin', 'saveRoster', { schoolName: '虚构界面验证学校', className: '虚构四年级班',
    students: [{ name: '虚构小甲', number: '1' }, { name: '虚构小乙', number: '2' }, { name: '虚构小丙', number: '3' }] });
  const classroom = command('admin', 'createClass', { title: '虚构课堂 · 传接球与同伴配合', visibility: 'public', rosterId: roster.id,
    studentIds: roster.students.map(item => item.id), indicatorIds: ['U001', 'U002'],
    plannedStartAt: '2026-10-11T06:00:00.000Z', plannedEndAt: '2026-10-11T12:00:00.000Z' });
  for (const actor of ['admin', 'first', 'second']) command(actor, 'joinClass', { classId: classroom.id });
  command('first', 'claimStudents', { classId: classroom.id, studentIds: [roster.students[0].id] });
  command('admin', 'claimStudents', { classId: classroom.id, studentIds: [roster.students[1].id] });
  const wait = async (predicate, label, timeout = 15000) => {
    const started = Date.now(); while (!await predicate()) { if (Date.now() - started > timeout) throw Error('Timed out: ' + label); await new Promise(done => setTimeout(done, 80)); }
  };
  const shot = async (page, name) => { await page.screenshot({ path: resolve(output, name + '.png') }); report.screenshots.push(name + '.png'); };
  async function login(actor) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, locale: 'zh-CN', timezoneId: 'Asia/Shanghai',
      ignoreHTTPSErrors: true, permissions: ['microphone'], reducedMotion: 'reduce' });
    await context.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin === origin) {
        const asset = builtAssets.assets.get(url.pathname);
        if (asset) return route.fulfill({ status: 200, contentType: asset.type, body: asset.bytes });
        return route.continue();
      }
      if (url.protocol === 'blob:') return route.continue();
      report.blocked.push(url.origin + url.pathname); return route.abort();
    });
    const page = await context.newPage(); page.setDefaultTimeout(15000);
    page.on('pageerror', error => report.errors.push(error.message));
    page.on('requestfailed', request => (injectedRequests.has(request) ? report.injectedFailures : report.networkFailures)
      .push({ path: new URL(request.url()).pathname, error: request.failure()?.errorText }));
    await page.goto(origin + '/#member=' + fixture.credentials[actor].token);
    await openClass(page);
    return page;
  }
  async function refresh(page) { await by(page, 'online-refresh').click(); await wait(() => by(page, 'online-refresh').isEnabled(), 'class refresh'); }
  async function openClass(page) { await by(page, 'online-card-' + classroom.id).click(); await by(page, 'online-go').waitFor(); }
  async function sources(page) {
    return page.evaluate(async () => {
      const store = await (await import('/data/indexeddb-store.mjs')).openObservationStore(); const result = [];
      try { for (const id of (await store.listSessionIds()).filter(id => id.startsWith('online-'))) {
        const saved = await store.read(id);
        result.push({ id, records: saved.envelope.snapshot.records, pending: saved.envelope.snapshot.session.pendingCaptures,
          blobs: await Promise.all([...saved.blobs].map(async ([key, blob]) => ({ key, bytes: blob.bytes.byteLength,
            sha256: [...new Uint8Array(await crypto.subtle.digest('SHA-256', blob.bytes))].map(v => v.toString(16).padStart(2, '0')).join('') }))) });
      } return result; } finally { store.close(); }
    });
  }
  const formal = rows => rows.flatMap(row => row.blobs).filter(blob => blob.key.startsWith('audio/'));
  async function prepare(page) {
    const record = by(page, 'record-button'); await record.waitFor();
    if (!(await record.textContent()).includes('按住')) await record.click();
    await page.waitForFunction(() => document.querySelector('[data-testid="record-button"]')?.textContent.includes('按住'));
  }
  async function record(page) {
    await prepare(page); await by(page, 'record-button').focus(); await page.keyboard.down(' ');
    await page.waitForFunction(() => document.querySelector('[data-testid="record-button"]').getAttribute('aria-pressed') === 'true');
    await page.waitForTimeout(1200); await page.keyboard.up(' ');
    await page.locator('[data-testid^="manual-"]').filter({ hasText: '手动输入' }).last().click();
    await by(page, 'record-text-input').fill('虚构小甲看见右侧空位，提醒同伴接应，然后准确传球。这是人工输入的虚构观察记录，用于界面检查。');
    await by(page, 'save-record-text').click();
    await wait(async () => formal(await sources(page)).length === 1, 'one formal original');
  }
  async function resolveInterrupted(page, text) {
    await page.locator('[data-testid^="manual-"]').filter({ hasText: '手动输入' }).last().click();
    await by(page, 'record-text-input').fill(text); await by(page, 'save-record-text').click();
    await wait(() => by(page, 'record-button').isEnabled(), 'manual resolution releases next short observation');
  }
  let admin, first, second;
  try {
    admin = await login('admin'); first = await login('first');
    for (const [width, height] of [[320, 700], [390, 844], [430, 844], [768, 1024], [1365, 900]]) {
      await admin.setViewportSize({ width, height }); await shot(admin, 'class-admin-' + width);
      if (mode === 'before') continue;
      const geometry = await by(admin, 'online-hub').evaluate(node => ({ width: node.getBoundingClientRect().width, overflow: node.scrollWidth > node.clientWidth + 1 }));
      check('class detail fits viewport ' + width, !geometry.overflow && geometry.width <= width, geometry);
      check('class roles have separate action groups at ' + width, await by(admin, 'online-class-primary').locator('[data-testid="online-go"]').count() === 1
        && await by(admin, 'online-class-admin').locator('[data-testid="online-close-class"]').count() === 1);
      check('GO uses the original round red phone button at ' + width, await by(admin, 'online-go').evaluate(node => {
        const box = node.getBoundingClientRect(), style = getComputedStyle(node);
        return Math.abs(box.width - 116) < 1 && Math.abs(box.height - 116) < 1 && style.borderRadius === '50%'
          && style.backgroundImage.includes('radial-gradient') && node.textContent === 'GO!' && !!node.getAttribute('aria-label');
      }));
      if (width >= 1000) check('desktop class detail uses available width', geometry.width > 800);
    }
    await first.setViewportSize({ width: 390, height: 844 }); await shot(first, 'class-observer-390');
    if (mode !== 'before') check('ordinary observer has no class administration', !await by(first, 'online-class-admin').count() && !await by(first, 'online-close-class').count());
    if (mode !== 'before') {
      await first.emulateMedia({ reducedMotion: 'no-preference' });
      check('GO press draws one visual copy and preserves its hit target', await by(first, 'online-go').evaluate(node => {
        const box = node.getBoundingClientRect();
        node.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 }));
        const after = node.getBoundingClientRect(), copies = document.querySelectorAll('.press-copy');
        const valid = copies.length === 1 && copies[0].getAttribute('aria-hidden') === 'true' && getComputedStyle(copies[0]).pointerEvents === 'none'
          && after.x === box.x && after.y === box.y && after.width === box.width;
        window.dispatchEvent(new PointerEvent('pointercancel', { button: 0 }));
        return valid && !document.querySelector('.press-copy');
      }));
      await first.emulateMedia({ reducedMotion: 'reduce' });
    }
    await by(first, 'online-go').click(); await by(first, 'online-observation').waitFor();
    if (mode !== 'before') {
      check('empty capture workspace keeps context and recorder available', formal(await sources(first)).length === 0 && await by(first, 'record-button').isVisible());
      await shot(first, 'empty-observation-390');
    }
    await record(first);
    if (mode !== 'before') check('ASR availability is distinguished from shared-source transport', (await by(first, 'online-observation').textContent()).includes('转写连接尚未就绪，可手动输入文字；共享状态见上方。'));
    const saved = formal(await sources(first));
    for (const [width, height] of [[320, 700], [390, 844], [768, 1024], [1365, 900]]) {
      await first.setViewportSize({ width, height }); await shot(first, 'observation-' + width);
      if (mode === 'before') continue;
      check('capture view and dock stay in viewport ' + width, await by(first, 'online-observation').evaluate(node => node.scrollWidth <= node.clientWidth + 1)
        && await by(first, 'record-button').evaluate(node => { const r = node.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight + 1; }));
      check('record list retains useful space ' + width, await first.locator('.online-observation-screen .obs-records').evaluate(node => node.getBoundingClientRect().height >= 140));
    }
    if (mode === 'before') return;
    check('open class presents one personal leave action', await by(first, 'back-workbench').isVisible() && !(await by(first, 'finish-observation').isVisible()));
    await first.setViewportSize({ width: 390, height: 844 });
    await by(first, 'back-workbench').click(); await by(first, 'online-go').waitFor();
    await wait(() => by(first, 'online-go').evaluate(node => document.activeElement === node), 'return focus after completed refresh');
    check('return pauses only this observer and restores focus', fixture.store.classDetails(sharedMembers.first, classroom.id).classroom.status === 'open'
      && fixture.store.classDetails(sharedMembers.first, classroom.id).classroom.members.find(item => item.memberId === sharedMembers.first).observation.state === 'paused'
      && await by(first, 'online-go').evaluate(node => document.activeElement === node));
    let denied = 0;
    await first.route('**/api/online/commands', async route => {
      if (route.request().postDataJSON()?.command === 'observationAction') { denied++; await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { message: '合成进入失败，请重试。' } }) }); }
      else await route.fallback();
    });
    await by(first, 'online-go').evaluate(node => { node.click(); node.click(); });
    await first.getByText('合成进入失败，请重试。', { exact: true }).waitFor();
    check('failed repeated entry sends once and preserves classroom', denied === 1 && await by(first, 'online-go').isVisible());
    await first.unroute('**/api/online/commands'); await refresh(first);
    await by(first, 'online-go').click(); await by(first, 'online-observation').waitFor(); await prepare(first);
    const recorderBox = await by(first, 'record-button').boundingBox(), cdp = await first.context().newCDPSession(first);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: recorderBox.x + recorderBox.width / 2, y: recorderBox.y + recorderBox.height / 2 }] });
    await first.waitForTimeout(900);
    check('touch hold enters recording and locks navigation', await by(first, 'record-button').getAttribute('aria-pressed') === 'true' && await by(first, 'back-workbench').isDisabled());
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    await wait(() => by(first, 'back-workbench').isEnabled(), 'touch cancellation recovers');
    const afterTouch = formal(await sources(first));
    check('touch cancellation keeps previously saved original bytes', saved.every(item => afterTouch.some(blob => blob.sha256 === item.sha256 && blob.bytes === item.bytes)));
    check('touch cancellation exposes interrupted audio for explicit handling', await by(first, 'record-button').isDisabled() && await first.getByText('录音被中断，已取得的原音仍保留', { exact: true }).isVisible());
    let failedTranscripts = 0;
    await first.route('**/api/online/materials/*/transcript', async route => {
      failedTranscripts++; await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'FICTIONAL_SYNC_FAILED', message: '虚构断网：首次文字待补传。' } }) });
    });
    const longText = '人工输入的虚构长文本，仅用于界面验证。'.repeat(24);
    await resolveInterrupted(first, longText);
    await wait(async () => (await by(first, 'online-capture-sharing').textContent()).includes('共享未完成'), 'visible failed sharing state');
    check('failed sync remains visible outside collapsed details with direct retry', failedTranscripts > 0 && await by(first, 'online-material-sync-retry').isVisible()
      && !(await by(first, 'online-capture-sharing').evaluate(node => node.open)));
    check('long record scrolls without moving the fixed recorder outside viewport', await first.locator('.obs-records').evaluate(node => node.scrollHeight > node.clientHeight)
      && await by(first, 'record-button').evaluate(node => node.getBoundingClientRect().bottom <= innerHeight + 1));
    await shot(first, 'long-record-sync-failed-390');
    // A rejected local inventory Promise escapes the transport's returned-error path.
    // Fail one real openInterviewStore call, without changing any persisted records.
    const beforeRetry = await sources(first);
    await first.evaluate(() => {
      const original = IDBFactory.prototype.open;
      window.__kdlSyncOpenFailures = 0;
      IDBFactory.prototype.open = function (name, ...args) {
        if (name === 'kdl-interviews-v1') {
          IDBFactory.prototype.open = original;
          window.__kdlSyncOpenFailures++;
          const request = {};
          queueMicrotask(() => request.onerror?.());
          return request;
        }
        return original.call(this, name, ...args);
      };
    });
    await by(first, 'online-material-sync-retry').evaluate(node => { node.click(); node.click(); });
    await wait(async () => (await by(first, 'online-observation-status').textContent()).includes('补传未完成'), 'rejected sync is visible');
    check('rejected sync Promise is caught and leaves one enabled direct retry', await first.evaluate(() => window.__kdlSyncOpenFailures === 1)
      && await by(first, 'online-material-sync-retry').isVisible() && await by(first, 'online-material-sync-retry').isEnabled()
      && await by(first, 'online-observation-status').isVisible() && !report.errors.length);
    await shot(first, 'sync-promise-rejected-390');
    await first.unroute('**/api/online/materials/*/transcript');
    let rejectedRequests = 0;
    await first.route('**/api/online/materials/*/transcript', async route => {
      rejectedRequests++; injectedRequests.add(route.request()); await route.abort('connectionfailed');
    });
    await by(first, 'online-material-sync-retry').click();
    await wait(async () => rejectedRequests > 0 && await by(first, 'online-material-sync-retry').isEnabled(), 'network rejection settles');
    check('network rejection keeps visible failure and manual recovery available', await by(first, 'online-observation-status').isVisible()
      && await by(first, 'online-material-sync-retry').isVisible() && !report.errors.length);
    const afterRejected = await sources(first);
    check('rejected retries preserve original audio and first text', JSON.stringify(formal(beforeRetry)) === JSON.stringify(formal(afterRejected))
      && JSON.stringify(beforeRetry.map(row => row.records)) === JSON.stringify(afterRejected.map(row => row.records)));
    await first.unroute('**/api/online/materials/*/transcript'); await by(first, 'online-material-sync-retry').click();
    await wait(async () => !(await by(first, 'online-capture-sharing').textContent()).includes('共享未完成'), 'explicit successful resync');
    await wait(() => by(first, 'online-observation-status').isHidden(), 'successful retry clears its failure');
    check('successful manual retry clears its error and restores collapsed normal status', await by(first, 'online-material-sync-retry').isEnabled()
      && !await by(first, 'online-observation-status').isVisible() && !await by(first, 'online-capture-sharing').evaluate(node => node.open));
    const afterResync = formal(await sources(first));
    check('explicit sync recovery preserves original bytes', saved.every(item => afterResync.some(blob => blob.sha256 === item.sha256)));
    await prepare(first); await by(first, 'record-button').focus(); await first.keyboard.down(' ');
    await first.waitForTimeout(900); await first.evaluate(() => window.dispatchEvent(new Event('blur'))); await first.keyboard.up(' ');
    await wait(() => by(first, 'back-workbench').isEnabled(), 'record interruption recovers');
    const afterInterrupt = await sources(first);
    check('interruption never removes earlier formal originals', saved.every(item => formal(afterInterrupt).some(blob => blob.sha256 === item.sha256)));
    await shot(first, 'interrupted-observation-390');
    await resolveInterrupted(first, '人工输入的虚构中断说明；先核对保存，再继续或退出。');
    await by(first, 'back-workbench').click(); await by(first, 'online-go').waitFor();
    second = await login('second');
    check('unassigned joined observer has a disabled start and a claim action', await by(second, 'online-go').isDisabled() && await by(second, 'online-claim').isVisible());
    check('unassigned observer reaches claim before the disabled start', await by(second, 'online-claim').evaluate(node => {
      const start = document.querySelector('[data-testid="online-go"]');
      return !!(node.compareDocumentPosition(start) & Node.DOCUMENT_POSITION_FOLLOWING);
    }));
    await by(second, 'online-class-members-toggle').click();
    await by(second, 'online-claim').focus();
    await by(second, 'online-refresh').evaluate(node => node.click());
    await wait(() => by(second, 'online-refresh').isEnabled(), 'refresh finishes without losing context');
    check('refresh preserves expanded members and the active claim control', await by(second, 'online-class-members').getAttribute('open') !== null
      && await by(second, 'online-claim').evaluate(node => document.activeElement === node));
    await shot(second, 'class-unassigned-390');
    const longTitle = '虚构长课堂名称与观察情境'.repeat(8);
    command('admin', 'updateClass', { classId: classroom.id, title: longTitle, visibility: 'public' });
    await admin.setViewportSize({ width: 320, height: 700 }); await refresh(admin);
    check('long class name wraps without horizontal overflow', await by(admin, 'online-hub').evaluate(node => node.scrollWidth <= node.clientWidth + 1)
      && (await admin.locator('.online-heading h1').textContent()) === longTitle);
    await shot(admin, 'long-class-name-320');
    command('admin', 'updateClass', { classId: classroom.id, title: classroom.title, visibility: 'public' });
    await admin.setViewportSize({ width: 390, height: 844 }); await refresh(admin);
    await by(admin, 'online-close-class').click(); await by(admin, 'online-dialog-cancel').click();
    check('management dialog cancellation restores the exact trigger', await by(admin, 'online-close-class').evaluate(node => document.activeElement === node));
    command('admin', 'closeClass', { classId: classroom.id, confirmation: 'END_CLASS' });
    await refresh(first);
    check('closing classroom keeps continue and personal completion separate', await by(first, 'online-go').isEnabled() && await by(first, 'online-complete').isVisible());
    await by(first, 'online-go').click(); await by(first, 'online-observation').waitFor();
    check('closing classroom shows personal finish and the closing notice', await by(first, 'finish-observation').isVisible()
      && (await by(first, 'online-observation-status').textContent()).includes('结束提醒'));
    await shot(first, 'closing-observation-390');
    await by(first, 'back-workbench').click(); await by(first, 'online-go').waitFor();
    await by(first, 'online-complete').click(); await by(first, 'online-dialog-save').click(); await by(first, 'online-view-records').waitFor();
    check('completed observation exposes retained records without restarting', !await by(first, 'online-go').count() && await by(first, 'online-view-records').isVisible());
    check('no real provider requests or unexpected browser failures', fixture.forbiddenAsrCalls === 0 && !report.blocked.length && !report.errors.length && !report.networkFailures.length,
      { errors: report.errors, networkFailures: report.networkFailures, blocked: report.blocked });
  } catch (error) {
    report.failure = error.message;
    for (const [name, page] of [['admin', admin], ['first', first], ['second', second]]) if (page) await shot(page, 'failure-' + name).catch(() => {});
    throw error;
  } finally {
    await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ mode, output, checks: report.checks.length, failure: report.failure }));
  }
});
