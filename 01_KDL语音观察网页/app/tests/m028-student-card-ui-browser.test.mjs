import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { appRoot } from '../scripts/files.mjs';
import { buildCurrentObservation } from '../scripts/current-observation.mjs';
import { localAssets } from '../scripts/m014-local.mjs';
import { browserDependencies, createSharedBrowserFixture, sharedMembers } from './m028/shared-browser-fixture.mjs';

test('student fans preserve original cards and motion while claims and accepted handoffs keep one owner', { timeout: 180000 }, async t => {
  const output = resolve(appRoot, 'evidence', 'm028-student-card-ui-' + new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(output, { recursive: true });
  const outputDirectory = resolve(appRoot, 'dist-current-observation-student-card-check');
  const manifest = await buildCurrentObservation({ outputDirectory }), built = await localAssets({ outputDirectory });
  const fixture = await createSharedBrowserFixture(built), { chromium, executablePath } = browserDependencies();
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--disable-background-networking', '--no-proxy-server'] });
  t.after(async () => { await browser.close(); await fixture.close(); });
  const report = { environment: 'Actual Windows Chrome, isolated HTTPS/SQLite, fictional 23-student roster and two observers; touch/viewport emulation at 320/390/430px. No physical devices, real student data or cloud services.',
    buildSha256: manifest.sha256, checks: [], errors: [], failedRequests: [], external: [], screenshots: [], files: {} };
  for (const file of ['frontend/online-classroom.js', 'frontend/online-classroom.css', 'frontend/online-student-deck.js', 'frontend/fusion-card-portal.js', 'frontend/fusion-card-portal.css', 'tests/m028-student-card-ui-browser.test.mjs'])
    report.files[file] = createHash('sha256').update(await readFile(resolve(appRoot, file))).digest('hex');
  const check = (name, pass, detail) => { report.checks.push({ name, pass: !!pass, detail }); assert.ok(pass, name); };
  const by = (page, id) => page.getByTestId(id), pages = [];
  const wait = async (fn, label, timeout = 12000) => { const start = Date.now(); while (!await fn()) {
    if (Date.now() - start > timeout) throw Error('Timed out: ' + label); await new Promise(done => setTimeout(done, 60));
  } };
  const command = (actor, name, payload) => fixture.store.execute(sharedMembers[actor], {
    operationId: randomUUID(), expectedRevision: fixture.store.workspace(sharedMembers[actor]).revision, command: name, payload }).result;
  const roster = command('admin', 'saveRoster', { schoolName: '虚构扇形卡牌验证学校', className: '虚构二十三人班',
    students: Array.from({ length: 23 }, (_, index) => ({ name: '虚构学生' + String(index + 1).padStart(2, '0'), number: String(index + 1) })) });
  const classroom = command('admin', 'createClass', { title: '虚构卡牌与交接课堂', visibility: 'public', rosterId: roster.id,
    studentIds: roster.students.map(item => item.id), indicatorIds: ['U001'], plannedStartAt: new Date(Date.now() + 3600000).toISOString(), plannedEndAt: new Date(Date.now() + 7200000).toISOString() });
  for (const actor of ['first', 'second']) command(actor, 'joinClass', { classId: classroom.id });
  command('first', 'claimStudents', { classId: classroom.id, studentIds: roster.students.slice(0, 11).map(item => item.id) });
  command('second', 'claimStudents', { classId: classroom.id, studentIds: [roster.students[11].id] });
  const classState = () => fixture.store.classDetails(sharedMembers.first, classroom.id).classroom;
  async function login(actor) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, ignoreHTTPSErrors: true,
      locale: 'zh-CN', timezoneId: 'Asia/Shanghai', reducedMotion: 'no-preference' });
    await context.addInitScript(() => {
      window.__studentDeckMotion = [];
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (frames, options) {
        const deck = this.closest('.online-student-deck');
        if (deck) window.__studentDeckMotion.push({ deck: deck.dataset.testid, target: this.className,
          frames: JSON.parse(JSON.stringify(frames)), timing: typeof options === 'number' ? { duration: options } : { ...options } });
        return Reflect.apply(animate, this, [frames, options]);
      };
    });
    await context.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin !== fixture.origin && url.protocol !== 'blob:') { report.external.push(url.origin + url.pathname); return route.abort(); }
      const asset = built.assets.get(url.pathname);
      if (asset) return route.fulfill({ status: 200, contentType: asset.type, body: asset.bytes });
      return route.continue();
    });
    const page = await context.newPage(); pages.push(page); page.setDefaultTimeout(12000);
    page.on('pageerror', error => report.errors.push(error.message));
    page.on('requestfailed', request => report.failedRequests.push({ path: new URL(request.url()).pathname, error: request.failure()?.errorText }));
    await page.goto(fixture.origin + '/#member=' + fixture.credentials[actor].token);
    await by(page, 'online-card-' + classroom.id).waitFor(); await wait(() => by(page, 'online-card-' + classroom.id).isEnabled(), 'workbench ready');
    await by(page, 'online-card-' + classroom.id).click(); await by(page, 'online-own-deck').waitFor(); return page;
  }
  const shot = async (page, name, focusId) => {
    if (focusId) await by(page, focusId).scrollIntoViewIfNeeded();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await wait(() => page.locator('.online-student-deck').evaluateAll(nodes => nodes.every(node => node.dataset.motionState === 'idle'
      && !node.querySelector('.deck')?.inert && node.getAnimations({ subtree: true }).every(animation => animation.playState !== 'running'))), 'visible card motion finishes before capture');
    await page.waitForFunction(() => !document.querySelector('.press-copy')); const file = name + '.png';
    await page.screenshot({ path: resolve(output, file) }); report.screenshots.push(file); };
  async function settled(page, id) {
    // ResizeObserver updates the fan on the next frame, then the original
    // 500ms left/top transitions reach its final responsive geometry.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await wait(() => by(page, id).evaluate(node => node.dataset.motionState === 'idle' && !node.querySelector('.deck')?.inert
      && node.getAnimations({ subtree: true }).every(animation => animation.playState !== 'running')), 'deck settled ' + id);
  }
  async function move(page, id, direction) {
    const dedicated = by(page, id).locator('.online-deck-' + direction);
    const control = await dedicated.count() ? dedicated : by(page, id).locator('.online-deck-flip');
    const before = await by(page, id).getAttribute('data-page');
    await control.click(); await wait(async () => await by(page, id).getAttribute('data-page') !== before, 'deck page changes'); await settled(page, id);
  }
  async function firstPage(page, id) {
    await settled(page, id);
    for (let i = 0; i < 12 && await by(page, id).getAttribute('data-page') !== '0'; i++) await move(page, id, 'previous');
    assert.equal(await by(page, id).getAttribute('data-page'), '0', 'first page reachable');
  }
  async function walk(page, id, expected, width, handoffTone) {
    await firstPage(page, id); const reached = new Set(); let pageCount = 0;
    do {
      const cards = await by(page, id).evaluate(node => [...node.querySelectorAll('button.subject-card:not([hidden])')].map(card => {
        const face = card.querySelector('.card-face[aria-hidden="false"]');
        const bounds = card.getBoundingClientRect();
        return { id: card.dataset.studentId, width: card.offsetWidth, height: card.offsetHeight, left: bounds.left, right: bounds.right, slotCount: node.querySelectorAll('button.subject-card').length,
          angle: parseFloat(card.style.getPropertyValue('--angle')), layer: Number(card.style.zIndex),
          name: face?.querySelector('.card-corner')?.textContent, number: face?.querySelector('strong')?.textContent,
          accent: face && getComputedStyle(face).getPropertyValue('--accent').trim(), soft: face && getComputedStyle(face).getPropertyValue('--soft').trim() };
      }));
      check(id + ' page ' + (++pageCount) + ' has at most five cards at ' + width, cards.length > 0 && cards.length <= 5, cards);
      const sizes = width === 320 ? [92, 154] : [100, 162];
      check(id + ' preserves source card sizes, fan angles and stack at ' + width + ' page ' + pageCount, cards.every((card, index) =>
        card.width === sizes[0] && card.height === sizes[1] && card.left >= -1 && card.right <= width + 1
        && Math.abs(card.angle - (card.slotCount === 1 ? 0 : (index / (card.slotCount - 1) - .5) * Math.min(24, (card.slotCount - 1) * 12))) < .01
        && card.layer === index), cards);
      check(id + ' shows source names, numbers and semantic palette at ' + width + ' page ' + pageCount, cards.every(card => {
        const student = roster.students.find(item => item.id === card.id);
        const tone = ['green','blue','red'][(id === 'online-claim-deck' ? expected.findIndex(item=>item.id===card.id) : roster.students.findIndex(item=>item.id===card.id)) % 3];
        const [accent, soft] = { green: ['#248641', '#edf6ef'], blue: ['#155eef', '#e8f2f7'], red: ['#c93430', '#fff0ed'] }[tone];
        return student && card.name === student.name && card.number === student.number
          && card.accent === accent && card.soft === soft;
      }), cards);
      cards.forEach(card => reached.add(card.id));
      if (pageCount >= Math.ceil(expected.length / 5)) break;
      const next = by(page, id).locator('.online-deck-next'); if (await next.count()) assert.equal(await next.isDisabled(), false, 'next student group reachable');
      assert.ok(pageCount < 12, 'pagination must terminate'); await move(page, id, 'next');
    } while (true);
    check(id + ' exposes every student through pagination at ' + width, reached.size === expected.length && expected.every(item => reached.has(item.id)), [...reached]);
    return pageCount;
  }
  const motion = page => page.evaluate(() => window.__studentDeckMotion);
  const dealCount = async page => (await motion(page)).filter(item => item.timing.duration === 560 && item.frames.some(frame => frame.transform?.includes('translateX('))).length;
  async function tapCard(page, locator) {
    await locator.scrollIntoViewIfNeeded();
    // Stacked fans intentionally overlap. Tap a visible part of the chosen
    // physical card, as a phone user would, rather than its covered center.
    const point = await locator.evaluate(node => {
      const box = node.getBoundingClientRect();
      for (let y = Math.max(1, box.top + 8); y < Math.min(innerHeight - 1, box.bottom - 8); y += 8)
        for (let x = Math.max(1, box.left + 8); x < Math.min(innerWidth - 1, box.right - 8); x += 8)
          if (document.elementFromPoint(x, y)?.closest('button') === node) return { x, y };
      return null;
    });
    assert.ok(point, 'chosen student has an exposed touch area'); await page.touchscreen.tap(point.x, point.y);
  }
  const refresh = async page => { await by(page, 'online-refresh').click(); await wait(() => by(page, 'online-refresh').isEnabled(), 'class refresh'); await settled(page, 'online-own-deck'); };
  const saveDialog = async page => { await by(page, 'online-dialog-save').click(); await by(page, 'online-dialog').waitFor({ state: 'hidden' }); };
  let first;
  try {
    first = await login('first'); await wait(async () => (await motion(first)).some(item => item.deck === 'online-own-deck' && item.timing.duration === 560), 'initial deal starts'); await settled(first, 'online-own-deck');
    const firstDeal = (await motion(first)).filter(item => item.deck === 'online-own-deck' && item.timing.duration === 560);
    check('initial deal uses source 560ms motion and 70ms stagger', firstDeal.length === 5 && firstDeal.every((item, index) => item.timing.delay === index * 70
      && item.frames[0]?.transform?.includes('rotate(0deg)') && item.frames[0]?.transform?.includes('translateX(')), firstDeal);
    for (const width of [320, 390, 430]) {
      await first.setViewportSize({ width, height: width === 320 ? 700 : 844 });
      await walk(first, 'online-own-deck', roster.students.slice(0, 11), width);
      check('same-class student page remains removed at '+width,await by(first,'online-other-deck').count()===0);
      check('class and fan cards stay inside phone width ' + width, await first.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await firstPage(first, 'online-own-deck'); await shot(first, 'student-fans-' + width);
    }
    check('turning candidates uses the source 600ms two-face flip', (await motion(first)).some(item => item.timing.duration === 600 && item.frames.some(frame => frame.transform?.includes('rotateY(180deg)'))));
    const beforeRefresh = await dealCount(first); await refresh(first);
    check('ordinary refresh does not replay student deal motion', await dealCount(first) === beforeRefresh);
    await by(first, 'online-claim').click(); await by(first, 'online-claim-deck').waitFor();
    await walk(first, 'online-claim-deck', roster.students.slice(12), 430); await firstPage(first, 'online-claim-deck');
    const claimed = roster.students[12], lastClaim = roster.students.at(-1);
    await tapCard(first, by(first, 'online-claim-deck').locator('button[data-student-id="' + claimed.id + '"]'));
    check('selection lifts the original card exactly 32px', await by(first, 'online-claim-deck').locator('button[data-student-id="' + claimed.id + '"]')
      .evaluate(node => (node.getAttribute('aria-pressed') === 'true' || node.getAttribute('aria-checked') === 'true') && node.style.getPropertyValue('--pull') === '-32px'));
    await walk(first, 'online-claim-deck', roster.students.slice(12), 430);
    await tapCard(first, by(first, 'online-claim-deck').locator('button[data-student-id="' + lastClaim.id + '"]'));
    check('selected claim remains explicit across pages', await by(first, 'online-claim-students').locator('input:checked').evaluateAll(nodes => nodes.map(node => node.value))
      .then(ids => ids.includes(claimed.id) && ids.includes(lastClaim.id) && ids.length === 2));
    check('card selection does not claim before confirmation', classState().assignments.every(item => ![claimed.id, lastClaim.id].includes(item.studentId)));
    await shot(first, 'claim-cards-selected'); await saveDialog(first);
    check('claim confirmation persists each selected student with one owner', [claimed.id, lastClaim.id].every(id => {
      const owners = classState().assignments.filter(item => item.studentId === id); return owners.length === 1 && owners[0].memberId === sharedMembers.first;
    }));
    await first.emulateMedia({ reducedMotion: 'reduce' }); const motionBeforeReduced = (await motion(first)).length;
    await by(first, 'online-claim').click(); await by(first, 'online-claim-deck').waitFor();
    await walk(first, 'online-claim-deck', roster.students.slice(13, -1), 430);
    check('reduced motion reaches every candidate without deal or flip animations', (await motion(first)).length === motionBeforeReduced);
    await by(first, 'online-dialog-cancel').click(); await first.emulateMedia({ reducedMotion: 'no-preference' });
    await first.setViewportSize({ width: 390, height: 844 }); await firstPage(first, 'online-own-deck');
    const sent = roster.students[0];
    await by(first,'online-section-students').click(); await by(first,'online-send-deck').waitFor(); await settled(first,'online-send-deck');
    await tapCard(first, by(first, 'online-send-deck').locator('button[data-student-id="' + sent.id + '"]'));
    await by(first, 'online-handoff-target').selectOption(sharedMembers.second); await shot(first, 'handoff-card-confirmation'); await by(first,'online-handoff-send').click();
    await wait(()=>classState().handoffs.some(item=>item.status==='pending'&&item.studentIds.includes(sent.id)),'pending handoff');
    const handoff = classState().handoffs.find(item => item.status === 'pending' && item.studentIds.includes(sent.id)); assert.ok(handoff);
    check('sending a handoff preserves the current responsible observer', classState().assignments.find(item => item.studentId === sent.id)?.memberId === sharedMembers.first);
    await by(first, 'online-handoff-card-' + handoff.id).waitFor(); await shot(first, 'handoff-pending-sender', 'online-handoff-card-' + handoff.id);
    const second = await login('second'); await by(second,'online-section-students').click(); await by(second, 'online-handoff-card-' + handoff.id).waitFor();
    check('recipient sees the sent card and both direction arrows',await by(second,'online-handoff-card-'+handoff.id).locator('.candidate-card').getAttribute('data-student-id')===sent.id
      &&await by(second,'online-handoff-card-'+handoff.id).locator('.online-handoff-arrow-button svg').count()===2);
    await shot(second, 'handoff-pending-recipient', 'online-handoff-card-' + handoff.id);
    check('recipient viewing a handoff does not transfer ownership', classState().assignments.find(item => item.studentId === sent.id)?.memberId === sharedMembers.first);
    await by(second, 'online-handoff-accept-' + handoff.id).click();
    await wait(() => classState().handoffs.find(item => item.id === handoff.id)?.status === 'accepted', 'handoff accepted');
    const owners = classState().assignments.filter(item => item.studentId === sent.id);
    check('accepting transfers to exactly one recipient and preserves assignment history', owners.length === 1 && owners[0].memberId === sharedMembers.second
      && classState().assignmentHistory.some(item => item.action === 'handoff'));
    await by(second,'online-handoff-card-'+handoff.id).waitFor({state:'detached'});await by(second,'online-section-observe').click();
    await shot(second, 'handoff-accepted-recipient', 'online-own-deck');
    check('no browser, UI, network or cloud errors', !report.errors.length && !report.failedRequests.length && !report.external.length && fixture.forbiddenAsrCalls === 0
      && await first.locator('.online-error').evaluateAll(nodes => nodes.every(node => !node.textContent.trim())), { errors: report.errors, failedRequests: report.failedRequests, external: report.external });
  } catch (error) {
    report.failure = error.message;
    report.motion = first && !first.isClosed() ? await motion(first).catch(() => []) : [];
    report.decks = first && !first.isClosed() ? await first.locator('.online-student-deck').evaluateAll(nodes => nodes.map(node => {
      const fan = node.querySelector('.deck'), rect = node.getBoundingClientRect(), fanRect = fan.getBoundingClientRect();
      return { ...node.dataset, bounds: { top: rect.top, bottom: rect.bottom, height: rect.height },
        fan: { width: fan.clientWidth, height: fan.clientHeight, display: getComputedStyle(fan).display, minHeight: getComputedStyle(fan).minHeight, top: fanRect.top, bottom: fanRect.bottom } };
    })).catch(() => []) : [];
    for (const [index, page] of pages.entries()) if (!page.isClosed()) await shot(page, 'failure-' + index).catch(() => {}); throw error;
  } finally { await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify({ output, checks: report.checks.length, failure: report.failure })); }
});
