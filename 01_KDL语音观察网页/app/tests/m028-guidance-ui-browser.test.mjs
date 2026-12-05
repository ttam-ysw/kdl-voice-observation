import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot } from '../scripts/files.mjs';
import { buildCurrentObservation } from '../scripts/current-observation.mjs';
import { localAssets } from '../scripts/m014-local.mjs';
import { browserDependencies, createOnlineBrowserFixture, fictionalMembers } from './m028/online-browser-fixture.mjs';

test('online guidance uses authenticated gateway, stays still during recording and keeps details on one screen', { timeout: 120000 }, async t => {
  const outputDirectory = resolve(appRoot, 'dist-current-observation-guidance-check');
  const manifest = await buildCurrentObservation({ outputDirectory }), built = await localAssets({ outputDirectory });
  const output = resolve(appRoot, 'evidence', 'm028-guidance-ui-' + new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(output, { recursive: true });
  const calls = [], errors = [], external = [], checks = [];
  let state = { schema: 'kdl.guidance.v1', state: { status: 'completed', retryAllowed: false, automaticRetry: false, current: { question: '请留意虚构学生传球前的观察。', condition: '如果出现相应机会', subjectIds: ['s1'], indicatorIds: ['U001'], source_refs: [] } } };
  const fixture = await createOnlineBrowserFixture({ ...built, teamOptions: { onlineGuidance: {
    get(actor, classId) { calls.push(['get', actor]); return { ...structuredClone(state), classId, memberId: actor }; },
    execute(actor, input) { calls.push([input.action, actor]); return { ...structuredClone(state), classId: input.classId, memberId: actor }; }, schedule() {},
  } } });
  const command = (actor, name, payload) => fixture.store.execute(fictionalMembers[actor], { operationId: randomUUID(), expectedRevision: fixture.store.workspace(fictionalMembers[actor]).revision, command: name, payload }).result;
  const roster = command('admin', 'saveRoster', { schoolName: '虚构学校', className: '虚构提醒班', students: [{ name: '虚构甲', number: 1 }] });
  const classroom = command('admin', 'createClass', { title: '虚构提醒检查', rosterId: roster.id, studentIds: roster.students.map(row => row.id), indicatorIds: ['U001'], visibility: 'public',
    plannedStartAt: new Date(Date.now() - 1000).toISOString(), plannedEndAt: new Date(Date.now() + 3600000).toISOString() });
  command('first', 'joinClass', { classId: classroom.id }); command('first', 'claimStudents', { classId: classroom.id, studentIds: roster.students.map(row => row.id) });
  const { chromium, executablePath } = browserDependencies();
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--no-proxy-server', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  t.after(async () => { await browser.close(); await fixture.close(); });
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 }, permissions: ['microphone'], reducedMotion: 'reduce' });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== fixture.origin) { external.push(url.origin); return route.abort(); }
    const asset = built.assets.get(url.pathname);
    return asset ? route.fulfill({ status: 200, contentType: asset.type, body: asset.bytes }) : route.continue();
  });
  const page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
  const by = id => page.getByTestId(id), check = (name, pass, detail) => { checks.push({ name, pass: !!pass, detail }); assert.ok(pass, name); };
  const fit = async (name, targets) => {
    const boxes = await page.evaluate(selectors => selectors.map(selector => {
      const node = document.querySelector(selector), r = node.getBoundingClientRect(), clips = [];
      for (let a = node.parentElement; a; a = a.parentElement) { const s = getComputedStyle(a), b = a.getBoundingClientRect();
        if (/hidden|clip|auto|scroll/.test(s.overflowY) && (r.top < b.top + a.clientTop - 1 || r.bottom > b.top + a.clientTop + a.clientHeight + 1)) clips.push(a.className); }
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return { selector, top: r.top, bottom: r.bottom, clips, visible: r.top >= 0 && r.bottom <= innerHeight + 1 && r.left >= 0 && r.right <= innerWidth + 1 && !clips.length && (hit === node || node.contains(hit)) };
    }), targets);
    check(name, boxes.every(b => b.visible), boxes);
  };
  try {
    await page.goto(fixture.origin + '/#member=' + fixture.credentials.first.token);
    await by('online-card-' + classroom.id).click(); await by('online-go').click();
    await by('online-guidance-current').waitFor();
    await page.waitForFunction(() => document.querySelector('[data-testid="online-guidance-current"]')?.textContent.includes('传球'));
    for (const size of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 430, height: 932 }]) {
      await page.setViewportSize(size);
      await fit('guidance and original recorder accessible at ' + size.width, ['[data-testid="online-guidance-phase"]', '[data-testid="online-guidance-current"]', '[data-testid="record-button"]']);
      await by('online-guidance-current').click();
      await fit('details task controls stay on screen at ' + size.width, ['[data-testid="online-guidance-tabs-0"]', '[data-testid="online-guidance-tabs-1"]', '[data-testid="online-guidance-tabs-2"]', '[data-testid="online-guidance-back"]']);
      await by('online-guidance-tabs-1').click(); check('source state is honest at ' + size.width, (await by('online-guidance-sources').innerText()).includes('没有新增证据来源'));
      await page.screenshot({ path: resolve(output, 'guidance-' + size.width + '.png') });
      await by('online-guidance-back').click();
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await by('online-guidance-phase').selectOption('P4');
    await page.waitForFunction(() => !document.querySelector('[data-testid="online-guidance-phase"]').disabled);
    check('phase selection persists on the authenticated server', fixture.store.classDetails(fictionalMembers.first, classroom.id).classroom.members.find(row => row.memberId === fictionalMembers.first).stage === 'P4');
    // Isolate a component with the exact product module to drive in-flight state
    // without manufacturing microphone or provider events.
    await page.evaluate(async () => {
      const { createOnlineGuidance } = await import('/online-guidance.js');
      window.__cueBusy = false; window.__cueValue = { schema: 'kdl.guidance.v1', classId: 'fictional-class', memberId: 'fixture', state: { status: 'completed', retryAllowed: false, automaticRetry: false, current: { question: '第一条有效建议', subjectIds: [], indicatorIds: [], source_refs: [] } } };
      window.__cue = createOnlineGuidance({ classId: 'fictional-class', getCsrfToken: () => 'fixture', getMemberId: () => 'fixture',
        getClassroom: () => ({ members: [{ memberId: 'fixture', stage: 'P4', observation: { state: 'observing' } }] }),
        setPhase: async () => {}, isBusy: () => window.__cueBusy, host: document.body,
        fetcher: async () => new Response(JSON.stringify(window.__cueValue)) });
      await window.__cue.read();
    });
    const frozen = await page.evaluate(async () => { window.__cueBusy = true; window.__cueValue.state.current.question = '第二条有效建议'; await window.__cue.read(); return window.__cue.element.querySelector('button').textContent; });
    check('in-flight update does not replace short-recording cue', frozen === '第一条有效建议');
    check('safe return applies latest suggestion', await page.evaluate(() => { window.__cueBusy = false; window.__cue.render(); return window.__cue.element.querySelector('button').textContent === '第二条有效建议'; }));
    await page.evaluate(() => window.__cue.destroy());
    const guarded = await page.evaluate(async () => {
      const { createOnlineGuidance } = await import('/online-guidance.js');
      const result = {};
      let stage = 'P6', owner = 's1', busy = false, phaseWrites = 0, reads = 0, release;
      const response = (phase, student, text, stageReminder = null) => new Response(JSON.stringify({
        schema: 'kdl.guidance.v1', classId: 'guarded', memberId: 'fixture',
        context: { phase: phase === 'P6' ? 'P5' : phase, scope: { subjectIds: [student] } },
        state: { status: 'completed', retryAllowed: false, automaticRetry: false, current: { question: text, subjectIds: [student], indicatorIds: ['U001'], source_refs: [] }, stageReminder },
      }));
      let fetcher = async () => response(stage, owner, '课后有效提示');
      const make = () => {
        const component = createOnlineGuidance({ classId: 'guarded', getCsrfToken: () => 'fixture', getMemberId: () => 'fixture',
          getClassroom: () => ({ members: [{ memberId: 'fixture', stage, observation: { state: 'observing' } }], assignments: [{ studentId: owner, memberId: 'fixture', version: 1 }], indicatorIds: ['U001'] }),
          setPhase: async value => { phaseWrites++; stage = value; }, isBusy: () => busy, host: document.body, fetcher: (...args) => fetcher(...args) });
        document.body.append(component.element); return component;
      };
      let component = make(); await component.read();
      result.legacyPhase = component.element.querySelector('button').textContent === '课后有效提示';
      fetcher = async () => { reads++; if (reads === 1) return new Promise(resolve => { release = () => resolve(response('P6', 's1', '过期学生提示')); }); return response(stage, owner, '新学生提示'); };
      const pending = component.read(); owner = 's2'; await component.refresh(); release(); await pending;
      for (let i = 0; i < 50 && component.element.querySelector('button').textContent !== '新学生提示'; i++) await new Promise(resolve => setTimeout(resolve, 10));
      result.queuedRefresh = reads === 2 && component.element.querySelector('button').textContent === '新学生提示';
      busy = true; owner = 's3'; component.render();
      result.revokedCueWithdrawn = component.element.querySelector('button').textContent === '记录具体发生的事';
      component.destroy(); busy = false;
      const reminder = { stage: 'P4', question: '要进入休息了吗？', notificationKey: 'fixture-stage' };
      fetcher = async () => response(stage, owner, '当前提示', reminder);
      for (const change of ['destroy', 'busy', 'scope']) {
        component = make(); await component.read(); component.element.querySelector('button').click();
        document.querySelector('[data-testid="online-guidance-stage-accept"]').click();
        if (change === 'destroy') component.destroy();
        if (change === 'busy') busy = true;
        if (change === 'scope') owner = 's4';
        await new Promise(resolve => setTimeout(resolve, 40));
        result['stageGuard_' + change] = phaseWrites === 0;
        component.destroy(); busy = false;
      }
      result.dialogRemoved = !document.querySelector('[data-testid="online-guidance-dialog"]');
      return result;
    });
    for (const [name, pass] of Object.entries(guarded)) check('reminder race guard: ' + name, pass);
    check('all requests carry authenticated actor', calls.length > 0 && calls.every(([, actor]) => actor === fictionalMembers.first));
    check('no cloud requests or browser exceptions', !external.length && !errors.length, { external, errors });
  } finally {
    await writeFile(resolve(output, 'report.json'), JSON.stringify({ buildSha256: manifest.sha256, environment: 'Fictional Chrome phone emulation; real loopback gateway; deterministic reminder responses; no model or real audio', checks, errors, external }, null, 2));
    t.diagnostic('Guidance UI report: ' + output);
  }
});
