import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { appRoot } from '../scripts/files.mjs';
import { buildCurrentObservation } from '../scripts/current-observation.mjs';
import { localAssets } from '../scripts/m014-local.mjs';
import { browserDependencies, createSharedBrowserFixture, sharedMembers } from './m028/shared-browser-fixture.mjs';

// A phone user must reach the next action without a vertical swipe. Unlike the
// earlier width-only checks, these checks inspect the entire visible rectangle
// and use physical taps without Playwright's automatic scroll-into-view.
test('one-screen workbench and classroom keep three-color hierarchy and long student groups reachable', { timeout: 180000 }, async t => {
  const output = resolve(appRoot, 'evidence', 'm028-single-screen-journey-' + new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(output, { recursive: true });
  const outputDirectory = resolve(appRoot, 'dist-current-observation-single-screen-check');
  const manifest = await buildCurrentObservation({ outputDirectory }), built = await localAssets({ outputDirectory });
  const fixture = await createSharedBrowserFixture(built), { chromium, executablePath } = browserDependencies();
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--disable-background-networking', '--no-proxy-server'] });
  t.after(async () => { await browser.close(); await fixture.close(); });
  const report = { buildSha256: manifest.sha256, environment: 'Actual Windows Chrome and isolated HTTPS/SQLite/IndexedDB; fictional 23-student roster, two observers, nine classrooms; 320x568, 390x844, and 430x932 emulated touch viewports. No real device or cloud validation.',
    checks: [], errors: [], failedRequests: [], external: [], screenshots: [], files: {} };
  for (const file of ['frontend/fusion-card-portal.js', 'frontend/fusion-card-portal.css', 'frontend/online-classroom.js', 'frontend/online-classroom.css', 'frontend/online-student-deck.js', 'frontend/screen-motion.js', 'frontend/single-screen.css', 'tests/m028-single-screen-journey.test.mjs'])
    report.files[file] = createHash('sha256').update(await readFile(resolve(appRoot, file))).digest('hex');
  const check = (name, pass, detail) => { report.checks.push({ name, pass: !!pass, detail }); assert.ok(pass, name); };
  const wait = async (fn, label, timeout = 12000) => { const start = Date.now(); while (!await fn()) {
    if (Date.now() - start > timeout) throw Error('Timed out: ' + label); await new Promise(done => setTimeout(done, 60));
  } };
  const by = (page, id) => page.getByTestId(id);
  const command = (actor, command, payload) => fixture.store.execute(sharedMembers[actor], {
    operationId: randomUUID(), expectedRevision: fixture.store.workspace(sharedMembers[actor]).revision, command, payload }).result;
  command('admin', 'setRole', { memberId: sharedMembers.first, role: 'observer', displayName: '虚构观察员甲' });
  command('admin', 'setRole', { memberId: sharedMembers.second, role: 'observer', displayName: '虚构观察员乙' });
  const roster = command('admin', 'saveRoster', { schoolName: '虚构单屏学校', className: '虚构二十三人班',
    students: Array.from({ length: 23 }, (_, index) => ({ name: '虚构学生' + String(index + 1).padStart(2, '0'), number: String(index + 1) })) });
  const makeClass = title => command('admin', 'createClass', { title, visibility: 'public', rosterId: roster.id,
    studentIds: roster.students.map(item => item.id), indicatorIds: ['U001', 'U002'],
    plannedStartAt: new Date(Date.now() + 3600000).toISOString(), plannedEndAt: new Date(Date.now() + 7200000).toISOString() });
  const extraClasses = Array.from({ length: 7 }, (_, index) => makeClass('虚构其他课堂' + (index + 1)));
  const classroom = makeClass('虚构单屏观察与协作');
  for (const actor of ['first', 'second']) command(actor, 'joinClass', { classId: classroom.id });
  command('first', 'claimStudents', { classId: classroom.id, studentIds: roster.students.slice(0, 11).map(item => item.id) });
  const incomingStudents = roster.students.slice(11, 17);
  command('second', 'claimStudents', { classId: classroom.id, studentIds: incomingStudents.map(item => item.id) });
  const incoming = command('second', 'sendHandoff', { classId: classroom.id, studentIds: incomingStudents.map(item => item.id), toMemberId: sharedMembers.first });
  const currentClass = () => fixture.store.classDetails(sharedMembers.first, classroom.id).classroom;

  async function login(actor = 'first') {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
      ignoreHTTPSErrors: true, locale: 'zh-CN', timezoneId: 'Asia/Shanghai', reducedMotion: 'reduce' });
    await context.addInitScript(() => {
      window.__singleScreenMotion = [];
      const native = Element.prototype.animate;
      Element.prototype.animate = function (frames, options) {
        const row = { target: this.dataset.testid || this.className || this.tagName,
          startedAt: performance.now(), phase: 'running', connectedAtStart: this.isConnected,
          frames: JSON.parse(JSON.stringify(frames)), timing: typeof options === 'number' ? { duration: options } : { ...options } };
        window.__singleScreenMotion.push(row);
        const animation = Reflect.apply(native, this, [frames, options]);
        animation.finished.then(() => { row.phase = 'finished'; row.finishedAt = performance.now(); row.connectedAtFinish = this.isConnected; },
          () => { row.phase = 'cancelled'; row.finishedAt = performance.now(); row.connectedAtFinish = this.isConnected; });
        return animation;
      };
    });
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== fixture.origin && url.protocol !== 'blob:') { report.external.push(url.origin + url.pathname); return route.abort(); }
      const asset = built.assets.get(url.pathname);
      return asset ? route.fulfill({ status: 200, contentType: asset.type, body: asset.bytes }) : route.continue();
    });
    const page = await context.newPage(); page.setDefaultTimeout(12000);
    page.on('pageerror', error => report.errors.push(error.message));
    page.on('requestfailed', request => report.failedRequests.push({ path: new URL(request.url()).pathname, error: request.failure()?.errorText }));
    await page.goto(fixture.origin + '/#member=' + fixture.credentials[actor].token);
    await by(page, 'workbench').waitFor();
    await page.evaluate(async owner => {
      const store = await (await import('/fusion-portal-store.js')).openFusionPortalStore(owner);
      await store.read();
      const candidates = ['绿01', '蓝02', '红03', '绿04', '蓝05', '红06', '绿07', '蓝08'];
      await store.save({ candidates, candidateTones: Object.fromEntries(candidates.map((name, index) => [name, ['green', 'blue', 'red'][index % 3]])),
        classes: [{ id: 'fictional-one-screen-local', title: '虚构本机观察课', selected: candidates.slice(0, 3), observer: '虚构观察员甲', createdAt: '2026-10-12T00:00:00.000Z', tone: 'red' }] });
      store.close();
    }, sharedMembers[actor]);
    await page.reload(); await by(page, 'workbench').waitFor();
    await wait(() => page.locator('[data-action="refresh-online"]').isEnabled(), 'class summaries loaded');
    await settled(page); return page;
  }
  async function settled(page) {
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    await wait(() => page.evaluate(() => !document.querySelector('.press-copy') && [...document.querySelectorAll('.online-student-deck')]
      .filter(node => node.getClientRects().length).every(node => node.dataset.motionState === 'idle'
        && node.getAnimations({ subtree: true }).every(animation => animation.playState !== 'running'))), 'visible card motion settled');
  }
  async function tap(page, locator, label, activate = true) {
    await locator.evaluate(node => { if (node.closest('.online-scroll-list,.classrooms')) node.scrollIntoView({ block: 'nearest' }); });
    await settled(page);
    const point = await locator.evaluate(node => {
      const box = node.getBoundingClientRect(), clipping = [];
      for (let ancestor = node.parentElement; ancestor; ancestor = ancestor.parentElement) {
        const style = getComputedStyle(ancestor), bounds = ancestor.getBoundingClientRect();
        const clipX = /hidden|clip|auto|scroll/.test(style.overflowX), clipY = /hidden|clip|auto|scroll/.test(style.overflowY);
        if (clipX && (box.left < bounds.left + ancestor.clientLeft - 1 || box.right > bounds.left + ancestor.clientLeft + ancestor.clientWidth + 1)
          || clipY && (box.top < bounds.top + ancestor.clientTop - 1 || box.bottom > bounds.top + ancestor.clientTop + ancestor.clientHeight + 1))
          clipping.push({ ancestor: ancestor.dataset.testid || ancestor.className || ancestor.tagName,
            top: bounds.top + ancestor.clientTop, bottom: bounds.top + ancestor.clientTop + ancestor.clientHeight,
            left: bounds.left + ancestor.clientLeft, right: bounds.left + ancestor.clientLeft + ancestor.clientWidth });
      }
      const visible = !clipping.length && box.top >= -1 && box.left >= -1 && box.bottom <= innerHeight + 1 && box.right <= innerWidth + 1;
      if (!visible) return { visible, box: { x: box.x, y: box.y, width: box.width, height: box.height }, viewport: { width: innerWidth, height: innerHeight }, clipping };
      for (let y = box.top + Math.min(12, box.height / 2); y < box.bottom; y += Math.max(4, box.height / 6))
        for (let x = box.left + Math.min(12, box.width / 2); x < box.right; x += Math.max(4, box.width / 6)) {
          const hit = document.elementFromPoint(x, y);
          if (hit === node || node.contains(hit)) return { visible, x, y };
        }
      return { visible, occluded: true };
    });
    check(label + ' is fully visible and has an unblocked touch target', point.visible && Number.isFinite(point.x), point);
    if (activate) await page.touchscreen.tap(point.x, point.y);
    await settled(page);
  }
  async function fixed(page, label, region) {
    await settled(page);
    const layout = await page.evaluate(selector => {
      const nodes = [document.documentElement, document.body, ...document.querySelectorAll('.fusion-phone-app'), ...document.querySelectorAll(selector)]
        .filter(node => node.getClientRects().length && getComputedStyle(node).display !== 'none');
      return nodes.map(node => {
        const r = node.getBoundingClientRect(); return { node: node.dataset.testid || node.className || node.tagName,
          width: node.clientWidth, scrollWidth: node.scrollWidth, height: node.clientHeight, scrollHeight: node.scrollHeight,
          top: r.top, bottom: r.bottom, left: r.left, right: r.right, scrollTop: node.scrollTop,
          fits: node.scrollHeight <= node.clientHeight + 2 && node.scrollWidth <= node.clientWidth + 2
            && r.top >= -1 && r.bottom <= innerHeight + 1 && r.left >= -1 && r.right <= innerWidth + 1 };
      });
    }, region);
    check(label + ' has no clipped or vertically scrolling main region', layout.length > 0 && layout.every(item => item.fits), layout);
    await page.mouse.move(160, 250); await page.mouse.wheel(0, 620);
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    check(label + ' stays on one screen after a wheel gesture', await page.evaluate(selector => scrollY === 0 && [...document.querySelectorAll(selector)].every(node => node.scrollTop === 0), region));
  }
  async function shot(page, name) {
    await settled(page); const file = name + '.png'; await page.screenshot({ path: resolve(output, file) }); report.screenshots.push(file);
  }
  async function classroomList(page) {
    if (!await page.locator('.classrooms').isVisible()) await tap(page, by(page, 'online-local-switch'), 'open classroom list');
  }
  async function findClassroom(page, id, local = false) {
    await classroomList(page);
    const card = local ? page.locator(`[data-class="${id}"]`) : by(page, 'online-card-' + id);
    await card.scrollIntoViewIfNeeded();
    return card;
  }
  async function studentPages(page, deckId, expected, label) {
    const deck = by(page, deckId), reached = new Set();
    await deck.waitFor(); await settled(page);
    const previous = deck.locator('.online-deck-previous');
    if (await previous.count()) for (let i = 0; i < 8 && await deck.getAttribute('data-page') !== '0'; i++) await tap(page, previous, label + ' previous group');
    else if (await deck.getAttribute('data-page') !== '0') await tap(page, deck.locator('.online-deck-flip'), label + ' return to first face');
    for (let index = 0; index < Math.ceil(expected.length / 5); index++) {
      const students = await deck.locator('button.subject-card:not([hidden])').evaluateAll(nodes => nodes.map(node => ({ id: node.dataset.studentId,
        height: node.offsetHeight, width: node.offsetWidth, angle: parseFloat(node.style.getPropertyValue('--angle')) })));
      check(label + ' group ' + (index + 1) + ' keeps native card size and at most five cards', students.length > 0 && students.length <= 5
        && students.every(item => item.height >= 154 && item.width >= 92), students);
      students.forEach(item => reached.add(item.id));
      await fixed(page, label + ' group ' + (index + 1), '[data-testid="online-main"]');
      if (index < Math.ceil(expected.length / 5) - 1) {
        const next = deck.locator('.online-deck-next'), control = await next.count() ? next : deck.locator('.online-deck-flip');
        await tap(page, control, label + ' next group');
      }
    }
    check(label + ' reaches every assigned or available student', reached.size === expected.length && expected.every(item => reached.has(item.id)), [...reached]);
    if (await previous.count()) for (let index = 0; index < 8 && await deck.getAttribute('data-page') !== '0'; index++) await tap(page, previous, label + ' return to first group');
    else if (await deck.getAttribute('data-page') !== '0') await tap(page, deck.locator('.online-deck-flip'), label + ' return to first face');
  }

  let page;
  try {
    page = await login();
    const cards = page.locator('.classrooms .class-card');
    check('all nine classrooms share one continuous list without page controls', await cards.count() === 9 && await page.locator('[data-action="class-page-next"]').count() === 0);
    for (let index = 0; index < 9; index++) await tap(page, cards.nth(index), 'scroll to classroom ' + index, false);
    check('only the classroom list scrolls', await page.locator('.classrooms').evaluate(node => node.scrollTop > 0 && scrollY === 0));
    await page.locator('.classrooms').evaluate(node => node.scrollTop = 0);
    for (const [width, height] of [[320, 568], [390, 844], [430, 932]]) {
      await page.setViewportSize({ width, height }); await settled(page);
      await classroomList(page);
      await fixed(page, 'classroom list ' + width + 'x' + height, '[data-testid="workbench"]');
      await shot(page, 'classroom-list-' + width);
      await tap(page, await findClassroom(page, 'fictional-one-screen-local', true), 'open local classroom at ' + width);
      await fixed(page, 'local classroom workbench ' + width + 'x' + height, '[data-testid="workbench"]');
      const localGo = page.locator('[data-action="go"]');
      check('local GO is horizontally centered at ' + width, await localGo.evaluate(node => { const r = node.getBoundingClientRect(); return Math.abs(r.x + r.width / 2 - innerWidth / 2) < 1; }));
      check('workbench red GO stays round and native size at ' + width, await localGo.evaluate(node => {
        const r = node.getBoundingClientRect(), style = getComputedStyle(node); return r.width === 116 && r.height === 116 && style.borderRadius === '50%'
          && style.backgroundImage.includes('217, 66, 56') && r.top >= 0 && r.bottom <= innerHeight;
      }));
      await shot(page, 'workbench-' + width);
      if (width === 390) {
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        for (const interval of [0,70,230]) {
          const sequence = await page.evaluate(async interval => {
            const deck=document.querySelector('.m027-card-portal .deck'),flip=document.querySelector('.m027-card-portal .flip-candidates');
            let target=Number(deck.dataset.targetPage||0);const rows=[];
            for(let i=0;i<5;i++){const turns=[...deck.querySelectorAll('.card-turn')],before=turns.map(n=>new DOMMatrixReadOnly(getComputedStyle(n).transform));
              target=1-target;flip.click();rows.push({target,actual:Number(deck.dataset.targetPage),jump:Math.max(...turns.map((n,j)=>{const after=new DOMMatrixReadOnly(getComputedStyle(n).transform);return Math.max(...['m11','m13','m31','m33'].map(k=>Math.abs(after[k]-before[j][k])));} ))});
              await new Promise(done=>setTimeout(done,interval));}
            return rows;
          },interval);
          await page.waitForFunction(()=>document.querySelector('.m027-card-portal .deck')?.dataset.flipping!=='true');
          check('local rapid flips count every tap and continue without snapping '+interval+'ms',sequence.every(row=>row.target===row.actual&&row.jump<.04),sequence);
          check('local rapid flips show only the final complete face '+interval+'ms',await page.locator('.m027-card-portal .candidate-card:not([hidden])').evaluateAll((nodes,target)=>nodes.every(n=>n.dataset.subject===(target?n.dataset.back:n.dataset.front)),sequence.at(-1).target));
        }
        await page.emulateMedia({ reducedMotion: 'reduce' });
      }
      await tap(page, await findClassroom(page, classroom.id), 'online classroom card at ' + width);
      await by(page, 'online-section-observe').waitFor();
      await tap(page, by(page, 'online-section-observe'), 'observation destination ' + width);
      await by(page, 'online-go').waitFor();
      check('online GO is horizontally centered at ' + width, await by(page, 'online-go').evaluate(node => { const r = node.getBoundingClientRect(); return Math.abs(r.x + r.width / 2 - innerWidth / 2) < 1; }));
      await fixed(page, 'observe ' + width + 'x' + height, '[data-testid="online-main"]');
      const sectionColors = await page.locator('[data-testid="online-section-observe"], [data-testid="online-section-students"], [data-testid="online-section-info"]').evaluateAll(nodes => nodes.map(node => {
        const style = getComputedStyle(node); return { id: node.dataset.testid, color: style.color, background: style.backgroundColor, border: style.borderColor,
          accent: style.getPropertyValue('--accent') || style.getPropertyValue('--section-accent') };
      }));
      check('three classroom destinations visibly use distinct KDL colors at ' + width, sectionColors.length === 3
        && new Set(sectionColors.map(item => item.color + '|' + item.background + '|' + item.border + '|' + item.accent)).size === 3, sectionColors);
      check('observation keeps the native red round GO at ' + width, await by(page, 'online-go').evaluate(node => {
        const r = node.getBoundingClientRect(), style = getComputedStyle(node); return r.width === 116 && r.height === 116 && style.borderRadius === '50%'
          && style.backgroundImage.includes('217, 66, 56') && r.top >= 0 && r.bottom <= innerHeight;
      }));
      await tap(page, by(page, 'online-go'), 'GO action at ' + width, false);
      await studentPages(page, 'online-own-deck', roster.students.slice(0, 11), 'my students ' + width);
      const cardColors = await by(page, 'online-own-deck').locator('.card-face[aria-hidden="false"]').evaluateAll(nodes => nodes.map(node => getComputedStyle(node).getPropertyValue('--accent').trim()));
      check('student fan uses the full KDL red blue green palette at ' + width, ['#248641', '#155eef', '#c93430'].every(color => cardColors.includes(color)), cardColors);
      await shot(page, 'observe-' + width);
      await tap(page, by(page, 'online-claim'), 'claim students at ' + width);
      await by(page, 'online-claim-deck').waitFor();
      await fixed(page, 'student claim surface ' + width, '[data-testid="online-dialog"]');
      await shot(page, 'claim-' + width);
      await tap(page, by(page, 'online-dialog-cancel'), 'cancel claim at ' + width);
      await by(page, 'online-dialog').waitFor({ state: 'hidden' });
      await tap(page, by(page, 'online-section-students'), 'collaboration destination ' + width);
      check('collaboration combines own students and handoffs at ' + width, await by(page, 'online-students-others').count() === 0
        && await by(page, 'online-other-deck').count() === 0 && await by(page, 'online-send-deck').isVisible());
      await fixed(page, 'own students collaboration ' + width, '[data-testid="online-main"]');
      await shot(page, 'collaboration-' + width);
      await fixed(page, 'incoming handoff ' + width, '[data-testid="online-main"]');
      const pendingHandoff = currentClass().handoffs.find(item => item.status === 'pending' && item.toMemberId === sharedMembers.first);
      check('incoming message retains every student in the transfer ' + width, await by(page, 'online-handoff-card-' + pendingHandoff.id).locator('.candidate-card').count() === incomingStudents.length);
      for (const action of ['accept', 'decline']) await tap(page, by(page, 'online-handoff-' + action + '-' + pendingHandoff.id), 'handoff ' + action + ' at ' + width, false);
      check('reading incoming handoff leaves original ownership unchanged at ' + width,
        incomingStudents.every(student => currentClass().assignments.find(item => item.studentId === student.id)?.memberId === sharedMembers.second));
      await shot(page, 'handoff-' + width);
      await tap(page, by(page, 'online-section-info'), 'information destination ' + width);
      await by(page, 'online-materials-dialog').waitFor();
      await fixed(page, 'class information ' + width, '[data-testid="online-materials-dialog"]');
      await shot(page, 'information-' + width);
      check('materials directly exposes the two task views ' + width, await by(page, 'online-view-materials').isVisible() && await by(page, 'online-view-evidence').isVisible()
        && !await by(page, 'online-class-settings').count());
      await tap(page, by(page, 'online-materials-close'), 'return from records at ' + width);
      await by(page, 'online-materials-dialog').waitFor({ state: 'hidden' });
      await tap(page, by(page, 'online-back-list'), 'return to workbench ' + width);
      await by(page, 'workbench').waitFor();
    }
    await tap(page, await findClassroom(page, classroom.id), 'open classroom to accept handoff');
    await tap(page, by(page, 'online-section-students'), 'open collaboration to accept handoff');
    const handoff = currentClass().handoffs.find(item => item.status === 'pending' && item.toMemberId === sharedMembers.first);
    check('fixture retains an explicitly pending handoff', !!handoff, { fixtureCreated: !!incoming });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await tap(page, by(page, 'online-handoff-accept-' + handoff.id), 'accept incoming student');
    await wait(() => currentClass().handoffs.find(item => item.id === handoff.id)?.status === 'accepted', 'handoff acceptance persisted');
    check('explicit acceptance changes each transferred student to exactly one recipient owner', incomingStudents.every(student =>
      currentClass().assignments.filter(item => item.studentId === student.id).length === 1
      && currentClass().assignments.find(item => item.studentId === student.id)?.memberId === sharedMembers.first));
    await wait(() => page.evaluate(() => document.getAnimations().filter(a=>a.effect?.getTiming().iterations!==Infinity).every(a=>a.playState!=='running')), 'batch card relocation settles');
    check('batch acceptance parks other-group cards cleanly and leaves no floating duplicate', await page.locator('.is-floating-card,.online-handoff-return-anchor,.online-handoff-stage>.candidate-card').count() === 0);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.evaluate(() => { window.__singleScreenMotion = []; window.__singleScreenLayout = []; });
    // Native click requests deliberately arrive before the preceding transition
    // completes. This is a transition race check, separate from the touch tests.
    await page.evaluate(async () => {
      for (const id of ['online-section-students', 'online-section-observe', 'online-section-students', 'online-section-observe']) {
        document.querySelector(`[data-testid="${id}"]`).click();
        window.__singleScreenLayout.push(['.online-main-nav', '.online-heading', '.online-task-tabs'].map(selector => {
          const rect = document.querySelector(selector).getBoundingClientRect();
          return { selector, x: rect.x, y: rect.y, width: rect.width, height: rect.height };
        }));
        await new Promise(done => setTimeout(done, 45));
      }
    });
    await wait(() => page.evaluate(() => document.getAnimations().every(animation => animation.playState !== 'running')
      && window.__singleScreenMotion.every(animation => animation.phase !== 'running')), 'rapid switches settle without hanging animations');
    await by(page, 'online-own-deck').waitFor();
    check('rapid section switches finish in requested observation view', await by(page, 'online-go').isVisible() && await by(page, 'online-own-deck').isVisible());
    await tap(page, by(page, 'online-claim'), 'animated claim dialog opening');
    await wait(() => by(page, 'online-dialog').getAttribute('data-motion-state').then(state => state === 'open'), 'claim dialog opening motion completes');
    await tap(page, by(page, 'online-dialog-cancel'), 'animated claim dialog closing');
    await by(page, 'online-dialog').waitFor({ state: 'hidden' });
    await wait(() => page.evaluate(() => window.__singleScreenMotion.every(animation => animation.phase !== 'running')), 'closed surfaces clean up animation');
    const motion = await page.evaluate(() => window.__singleScreenMotion);
    const layoutSamples = await page.evaluate(() => window.__singleScreenLayout);
    check('navigation and context do not jump during interrupted page animations', layoutSamples.every(sample => sample.every((rect, index) =>
      ['x', 'y', 'width', 'height'].every(key => Math.abs(rect[key] - layoutSamples[0][index][key]) < .75))), layoutSamples);
    check('normal section switches run and settle actual motion', motion.length > 0 && motion.every(item => ['finished', 'cancelled'].includes(item.phase)), motion);
    const dialogMotion = motion.filter(item => item.target === 'online-dialog');
    check('claim surface has both opening and closing motion', dialogMotion.some(item => item.frames[0]?.opacity < 1 && item.frames.at(-1)?.opacity === 1)
      && dialogMotion.some(item => item.frames.at(-1)?.opacity === 0), dialogMotion);
    check('completed rapid switches leave no animation or press copies', await page.evaluate(() => document.getAnimations().every(animation => animation.playState !== 'running')
      && document.querySelectorAll('.press-copy').length === 0));
    await fixed(page, 'normal motion final observation', '[data-testid="online-main"]');
    await shot(page, 'motion-final-observation');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const beforeReduced = await page.evaluate(() => window.__singleScreenMotion.length);
    for (const id of ['online-section-students', 'online-section-observe']) await tap(page, by(page, id), 'reduced motion ' + id);
    check('reduced motion skips animated movement and keeps final view usable', await page.evaluate(count => window.__singleScreenMotion.length === count, beforeReduced)
      && await by(page, 'online-go').isVisible() && await by(page, 'online-own-deck').isVisible());
    report.motion = { samples: motion, layoutSamples, interpretation: 'Actual Web Animations lifecycle, cancellation, fixed-navigation geometry, final-state and reduced-motion checks. This is not subjective smoothness acceptance or physical-device frame-rate measurement.' };
    check('no cloud transcription or external requests were made', fixture.forbiddenAsrCalls === 0 && report.external.length === 0);
    check('journey has no browser errors', report.errors.length === 0, report.errors);
    report.extraClassCount = extraClasses.length; report.passed = true;
  } catch (error) {
    report.failure = error.message;
    if (page && !page.isClosed()) await shot(page, 'failure').catch(() => {});
    throw error;
  } finally {
    await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ evidence: output, passed: !!report.passed, checks: report.checks.length, buildSha256: manifest.sha256 }));
  }
});
