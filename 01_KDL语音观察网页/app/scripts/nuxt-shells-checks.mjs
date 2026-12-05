import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { openInterview } from './nuxt-interview-checks.mjs';

const settled = frame => frame.waitForFunction(() => document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity)
  .every(animation => animation.playState !== 'running'));

/** Instrumentation only: retains app identities and counts native capture
 * starts. It neither imports runtime services nor invokes a business writer. */
function installShellProbe() {
  if (window.__nuxtShellProbe) throw Error('NUXT_SHELL_PROBE_ALREADY_INSTALLED');
  const container = document.querySelector('#__nuxt'), app = container?.__vue_app__, pinia = app?.config.globalProperties.$pinia;
  if (!app || !pinia) throw Error('NUXT_SHELL_APP_AND_PINIA_REQUIRED');
  const nativeStart = MediaRecorder.prototype.start;
  const probe = { container, app, pinia, document, nativeStart, starts: 0, recorders: [], active: true };
  window.__nuxtShellProbe = probe;
  MediaRecorder.prototype.start = function (...args) { if (probe.active) { probe.starts++; probe.recorders.push(this); } return Reflect.apply(nativeStart, this, args); };
}

/** Vue's renderer retains the root VNode in production even when devtools
 * element annotations are absent. Follow rendered/teleported children only. */
function readShell({ selector = '', expectedComponent = '' } = {}) {
  const probe = window.__nuxtShellProbe, root = document.querySelector('#__nuxt'), app = root?.__vue_app__;
  const roots = [...document.querySelectorAll('*')].filter(node => Object.hasOwn(node, '__vue_app__') && node.__vue_app__);
  const apps = new Set(roots.map(node => node.__vue_app__)), pinia = app?.config.globalProperties.$pinia;
  const target = selector ? document.querySelector(selector) : null, owners = [], components = new Set(), visited = new Set();
  function visit(vnode, chain = []) {
    if (!vnode || typeof vnode !== 'object' || visited.has(vnode)) return; visited.add(vnode);
    if (Array.isArray(vnode)) { for (const child of vnode) visit(child, chain); return; }
    const instance = vnode.component;
    const name = instance?.type?.__name || instance?.type?.name || '';
    const lineage = name ? [...chain, name] : chain;
    if (name) components.add(name);
    if (target && vnode.el === target) owners.push({ chain: lineage, sameApp: instance ? instance.appContext.app === probe.app : true });
    if (instance) visit(instance.subTree, lineage);
    if (Array.isArray(vnode.children)) for (const child of vnode.children) visit(child, lineage);
    visit(vnode.suspense?.activeBranch, lineage); visit(vnode.suspense?.pendingBranch, lineage);
    visit(vnode.ssContent, lineage); visit(vnode.ssFallback, lineage);
  }
  visit(root?._vnode ?? app?._container?._vnode);
  const box = target?.getBoundingClientRect();
  return {
    path: location.pathname, singleApp: roots.length === 1 && apps.size === 1 && apps.has(probe.app), roots: roots.map(node => ({ id: node.id, tag: node.tagName })),
    sameDocument: probe.document === document, sameContainer: probe.container === root, sameApp: app === probe.app, samePinia: pinia === probe.pinia,
    memberId: pinia?._s?.get('classrooms')?.member?.id ?? null, role: pinia?._s?.get('classrooms')?.member?.role ?? null,
    recorderStarts: probe.starts, activeRecorders: probe.recorders.filter(recorder => recorder.state !== 'inactive').length, selector, targetPresent: !!target, visible: !!box?.width && !!box?.height && getComputedStyle(target).visibility !== 'hidden',
    sharedModal: !!target && target.matches('[role=dialog][aria-modal=true][data-state=open][data-dialog-top=true]') && document.querySelectorAll('[data-kdl-dialog-host]').length === 1 && !!target.closest('[data-kdl-dialog-host]') && target.contains(document.activeElement) && [...target.closest('[data-kdl-dialog-host]').parentElement.children].filter(node => node instanceof HTMLElement && !node.contains(target)).every(node => node.inert),
    ownerFound: !!target && owners.some(owner => owner.sameApp && (!expectedComponent || owner.chain.includes(expectedComponent))),
    owners, components: [...components],
  };
}
const sameApplication = value => value.singleApp && value.sameDocument && value.sameContainer && value.sameApp && value.samePinia;

async function clickExposedCard(frame, card) {
  const point = await card.evaluate(node => {
    const box = node.getBoundingClientRect();
    for (let row = 0; row < 15; row++) for (let col = 0; col < 11; col++) {
      const x = box.left + box.width * (col + .5) / 11, y = box.top + box.height * (row + .5) / 15;
      if (x >= 0 && y >= 0 && x < innerWidth && y < innerHeight && document.elementFromPoint(x, y)?.closest('button') === node) return { x, y };
    }
    return null;
  });
  assert.ok(point, 'NUXT_SHELL_EXPOSED_CARD_REQUIRED'); await frame.page().mouse.click(point.x, point.y); await settled(frame);
}
async function readEndedSource(sessionId) {
  const known = (await indexedDB.databases()).find(row => row.name === 'kdl-observation-data-v1'); if (!known) return null;
  const db = await new Promise((resolve, reject) => { const request = indexedDB.open(known.name, known.version);
    request.onupgradeneeded = () => request.transaction.abort(); request.onerror = () => reject(request.error); request.onsuccess = () => resolve(request.result); });
  try { return await new Promise((resolve, reject) => {
    const tx = db.transaction(['sessions', 'bytes'], 'readonly'), source = tx.objectStore('sessions').get(sessionId), bytes = tx.objectStore('bytes').index('sessionId').getAllKeys(sessionId);
    tx.oncomplete = () => { const snapshot = source.result?.snapshot; resolve(snapshot ? { sessionId, status: snapshot.session.sessionStatus, recordCount: snapshot.records.length, originalByteRows: bytes.result.length } : null); };
    tx.onerror = () => {}; tx.onabort = () => reject(Error('NUXT_SHELL_READONLY_SOURCE_ABORTED'));
  }); } finally { db.close(); }
}

/** A small real-UI shell journey: no recordings, source fabrication, provider
 * results or runtime business calls through evaluate. An empty classroom is
 * created and ended by UI solely to reach the application-owned export page. */
export async function runNuxtShellChecks({ frame, adminFrame, output, check, fixture: { online, account, peer, classroom } }) {
  const origin = new URL(frame.url()).origin, pages = [frame.page(), adminFrame.page()], directory = resolve(output, 'nuxt-shells');
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname), 'NUXT_SHELL_LOOPBACK_ONLY');
  assert.equal(new URL(adminFrame.url()).origin, origin); assert.ok(online && account && peer && classroom?.id);
  await mkdir(directory, { recursive: true });
  const checks = [], requests = [], errors = [], external = [], screenshots = [], states = [];
  const counts = { connects: 0, admission: 0, interviewCreates: 0, asrWrites: 0, derivedWrites: 0, guidanceRefresh: 0 };
  let stage = 'initialization', localClassId = '', guidanceBefore, guidanceAfter, finalSource, directionSlider;
  const verify = (name, passed, detail) => { checks.push({ name, passed: !!passed, ...(detail === undefined ? {} : { detail }) }); check('Nuxt shells: ' + name, passed); assert.ok(passed, name); };
  const listeners = [];
  for (const [index, page] of pages.entries()) {
    const role = index ? 'administrator' : 'observer';
    const onError = error => errors.push({ role, message: error.message });
    const onRequest = request => {
      const url = new URL(request.url()), method = request.method(), path = url.pathname;
      if (url.origin !== origin && !['blob:', 'data:'].includes(url.protocol)) external.push({ role, origin: url.origin, path });
      if (url.origin !== origin || !path.startsWith('/api/')) return;
      requests.push({ role, method, path });
      if (['GET', 'HEAD'].includes(method)) return;
      // Inspect only action names in memory; never retain bodies, identifiers,
      // CSRF, nonce, Cookie, headers or query strings in the report.
      let action, command; try { const body = request.postDataJSON(); action = body?.action; command = body?.command; } catch {}
      if (path === '/api/m014/connect' && method === 'POST') counts.connects++;
      else if (/^\/api\/(?:v1\/asr|m014)(?:\/|$)/.test(path)) counts.asrWrites++;
      if (path === '/api/online/commands' && command === 'beginCapture') counts.admission++;
      if (path === '/api/online/interviews' && action === 'create') counts.interviewCreates++;
      if (['classify', 'followup'].includes(action) || /\/(?:classification|classify|followup)(?:\/|$)/.test(path)) counts.derivedWrites++;
      if (path === '/api/online/guidance') { if (action === 'refresh') counts.guidanceRefresh++; else counts.derivedWrites++; }
    };
    page.on('request', onRequest); page.on('pageerror', onError); listeners.push({ page, onRequest, onError });
  }
  const inspect = async (current, selector, expectedComponent) => { const result = await current.evaluate(readShell, { selector, expectedComponent }); states.push({ stage, ...result }); return result; };
  const readGuidance = () => frame.evaluate(async classId => {
    const response = await fetch('/api/online/guidance?classId=' + encodeURIComponent(classId), { credentials: 'same-origin', cache: 'no-store', redirect: 'error', headers: { 'x-kdl-request': '1' } });
    if (!response.ok) throw Error('NUXT_SHELL_GUIDANCE_PROOF_REQUIRED'); const value = await response.json();
    return { schema: value.schema, classId: value.classId, memberId: value.memberId, available: value.available, job: value.job };
  }, classroom.id);
  async function screenshot(name) { const file = name + '.png'; await frame.page().screenshot({ path: resolve(directory, file) }); screenshots.push(file); }
  async function ready(current, testId) { await current.getByTestId(testId).waitFor({ state: 'visible' }); await settled(current); }
  async function nativeSettings() {
    await frame.getByTestId('demo-settings').click();
    if (await frame.getByTestId('online-observation-settings').isVisible().catch(() => false)) await frame.getByTestId('online-observation-settings').click();
    await ready(frame, 'fusion-refresh');
    await frame.waitForFunction(() => document.querySelector('[data-testid="fusion-dialog"]')?.dataset.motionState === 'open');
    return inspect(frame, '[data-testid="fusion-dialog"]', 'LocalTaskDialog');
  }
  const report = passed => ({ passed, stage, checks, requests, counts, errors, external, screenshots, states, localClassId, guidanceBefore, guidanceAfter, finalSource, directionSlider,
    boundary: 'Actual built Nuxt pages and authenticated fictional Node service. All business writes are real UI actions; evaluate only reads DOM/Vue identity or readonly native IDB and reads configuration/guidance. One automatic native microphone input self-check completes in online observation and one during local GO; both leave zero active encoders and zero observation source bytes. No observation recording, source seeding, fake transcript, fake judgment, download generation, provider or real data. POST /api/m014/connect is a connection grant/nonce handshake and not an ASR job reservation/audio submission. Guidance refresh is allowed only because authenticated before/after GET proves this fixture has no advisor and no job; refresh is not inherently free. DirectionSlider cannot be reached from an empty classroom with models disabled and is explicitly not claimed as a browser pass.' });
  try {
    for (const current of [frame, adminFrame]) {
      await current.page().setViewportSize({ width: 390, height: 844 }); await current.goto(origin + '/app/');
      await ready(current, 'pilot-class-list');
      // The home shell precedes the authenticated workspace response. Inspect
      // roles only after that response has rendered this known fixture card;
      // the exact observer/admin identities are still asserted below.
      await ready(current, 'online-card-' + classroom.id);
      await current.evaluate(installShellProbe);
    }
    stage = 'dual-role-home';
    const observer = await inspect(frame, '[data-testid="pilot-class-list"]', 'ClassroomHome'), admin = await inspect(adminFrame, '[data-testid="pilot-class-list"]', 'ClassroomHome');
    const config = await frame.evaluate(async () => { const response = await fetch('/api/fusion/config', { credentials: 'same-origin' }); if (!response.ok) throw Error('NUXT_SHELL_CONFIG_REQUIRED'); const value = await response.json(); return { dataClass: value.dataClass, modelRoute: value.modelRoute }; });
    guidanceBefore = await readGuidance();
    verify('isolated observer and administrator use their actual roles with models and guidance providers disabled', observer.memberId === peer && observer.role === 'observer' && admin.memberId === account && admin.role === 'admin'
      && config.dataClass === 'fictional' && config.modelRoute === 'disabled' && guidanceBefore.available === false && guidanceBefore.job === null,
      { observer, admin, config, guidanceBefore });
    verify('each window starts with one application root and one Pinia context', sameApplication(observer) && observer.ownerFound && sameApplication(admin) && admin.ownerFound, { observer, admin });

    stage = 'online-observation'; await frame.getByTestId('online-card-' + classroom.id).click(); await ready(frame, 'online-own-deck');
    await frame.getByTestId('online-go').click(); await ready(frame, 'fusion-workspace');
    const onlineRoot = await inspect(frame, '[data-testid="online-observation"]', 'OnlineObservationWorkspace');
    verify('GO enters the actual Vue online observation shell in the same application', sameApplication(onlineRoot) && onlineRoot.ownerFound && await frame.getByTestId('online-observation').getAttribute('data-renderer') === 'vue', onlineRoot);
    await frame.waitForFunction(() => document.querySelector('[data-testid="recorder"]')?.dataset.phase === 'ready');
    const capture = await inspect(frame, '[data-testid="record-button"]', 'ObservationRecorder');
    verify('the shared Vue recorder automatically prepares exactly one native input without starting observation capture', capture.ownerFound && sameApplication(capture) && await frame.locator('[data-testid="record-button"]:visible').count() === 1 && capture.recorderStarts === 1 && capture.activeRecorders === 0 && counts.admission === 0 && counts.asrWrites === 0, capture);
    stage = 'online-settings'; const settings = await nativeSettings();
    verify('online settings uses the application-owned Reka Vue task dialog', sameApplication(settings) && settings.ownerFound && settings.sharedModal && await frame.locator('[data-pilot-surface="local-settings"]').count() === 1, settings);
    await screenshot('online-vue-settings'); await frame.getByTestId('detail-close').click(); await frame.getByTestId('fusion-dialog').waitFor({ state: 'detached' }); await settled(frame);
    verify('returning from online settings preserves the same root Pinia and observation page', sameApplication(await inspect(frame, '[data-testid="online-observation"]', 'OnlineObservationWorkspace')) && await frame.getByTestId('online-observation').isVisible());

    stage = 'online-guidance'; await frame.getByTestId('online-guidance-phase').click(); await frame.getByTestId('online-guidance-details').click(); await ready(frame, 'online-guidance-dialog');
    await frame.getByTestId('online-guidance-tabs-0').click(); await ready(frame, 'online-guidance-question');
    await frame.getByTestId('online-guidance-tabs-1').click(); await ready(frame, 'online-guidance-sources');
    const guidance = await inspect(frame, '[data-testid="online-guidance-dialog"]', 'TaskDialog');
    verify('guidance advice and source reading are real Vue tasks in one shared modal dialog', sameApplication(guidance) && guidance.ownerFound && guidance.sharedModal && await frame.getByTestId('online-guidance').getAttribute('data-guidance-owner') === 'vue', guidance);
    await frame.getByTestId('online-guidance-tabs-2').click(); await frame.getByTestId('online-guidance-status-tabs-0').click(); await ready(frame, 'online-guidance-status');
    verify('guidance model status opens without requesting another generation', (await frame.getByTestId('online-guidance-status').textContent()).trim().length > 0 && counts.derivedWrites === 0);
    await frame.getByTestId('online-guidance-status-tabs-1').click(); await ready(frame, 'online-guidance-stage-copy');
    verify('guidance phase status is reachable without changing the phase', (await frame.getByTestId('online-guidance-stage-copy').textContent()).trim().length > 0 && await frame.getByTestId('online-guidance-status-tabs').getAttribute('data-active') === '1');
    await frame.getByTestId('online-guidance-status-tabs-2').click(); await ready(frame, 'online-guidance-coverage');
    verify('guidance coverage is reachable as a separate readable task', (await frame.getByTestId('online-guidance-coverage').textContent()).trim().length > 0 && await frame.getByTestId('online-guidance-status-tabs').getAttribute('data-active') === '2');
    await screenshot('online-vue-guidance-coverage'); await frame.getByTestId('online-guidance-back').click(); await frame.getByTestId('online-guidance-dialog').waitFor({ state: 'detached' }); await settled(frame);
    verify('guidance return restores the same live observation shell', sameApplication(await inspect(frame, '[data-testid="online-observation"]', 'OnlineObservationWorkspace')) && await frame.getByTestId('record-button').isVisible());

    stage = 'online-interview'; const entry = frame.getByTestId('interview-entry');
    await openInterview(frame);
    const interview = await inspect(frame, '[data-testid="interview-dialog"]', 'LocalInterview');
    verify('the complete online interview page is the shared Vue component with one recorder panel', sameApplication(interview) && interview.ownerFound && interview.sharedModal && await entry.getAttribute('data-pilot-surface') === 'online-interview'
      && await frame.locator('[data-testid="interview-recorder"][data-interview-capture-owner="vue"]').count() === 1, interview);
    await frame.getByTestId('interview-materials').click(); await ready(frame, 'interview-recordings');
    verify('interview materials and original audio stay in the same root without starting capture', (await frame.getByTestId('interview-recordings').textContent()).includes('逐段回听') && (await inspect(frame, '[data-testid="interview-recordings"]', 'LocalInterview')).ownerFound
      && counts.admission === 0 && counts.interviewCreates === 0 && (await inspect(frame)).recorderStarts === 1);
    await screenshot('online-vue-interview-original-audio');
    for (const view of ['capture','list']) {
      await frame.getByTestId('interview-close').click(); await settled(frame);
      await frame.getByTestId('interview-dialog').locator('.simple-interview-page[data-view="'+view+'"]:not([aria-hidden="true"])').waitFor();
    }
    await frame.getByTestId('interview-close').click(); await frame.getByTestId('interview-dialog').waitFor({ state: 'detached' }); await settled(frame);
    verify('interview return leaves the original observation usable with no capture admission', sameApplication(await inspect(frame, '[data-testid="online-observation"]', 'OnlineObservationWorkspace')) && counts.admission === 0 && await frame.getByTestId('back-workbench').isEnabled());
    stage = 'online-return'; await frame.getByTestId('back-workbench').click(); await ready(frame, 'online-own-deck');
    verify('returning pauses only the current observer and preserves the application', online.classDetails(peer, classroom.id).classroom.members.find(row => row.memberId === peer)?.observation.state === 'paused' && sameApplication(await inspect(frame)));

    stage = 'local-create'; await frame.getByTestId('online-back-list').click(); await ready(frame, 'pilot-class-list');
    await frame.getByTestId('pilot-candidates').click(); await ready(frame, 'pilot-candidate-names'); await frame.getByTestId('pilot-candidate-names').fill('虚构蓝01、虚构红02'); await frame.getByTestId('pilot-candidate-save').click(); await frame.getByTestId('pilot-candidate-editor').waitFor({ state: 'detached' });
    await frame.getByTestId('pilot-create-local').click(); await ready(frame, 'pilot-local-title'); await frame.getByTestId('pilot-local-title').fill('Nuxt第3C批页面壳与同根导出'); await frame.getByTestId('pilot-local-save').click(); await ready(frame, 'pilot-local-workspace');
    localClassId = new URL(frame.url()).pathname.split('/').at(-1); assert.ok(localClassId);
    verify('a new local classroom is created through the existing Vue form in the same app', sameApplication(await inspect(frame, '[data-testid="pilot-local-workspace"]', 'LocalClassroom')) && await frame.locator('.class-heading h2').textContent() === 'Nuxt第3C批页面壳与同根导出');
    const card = frame.locator('.pilot-local-workbench .candidate-card:not([hidden])').first(); await card.waitFor(); if (await card.getAttribute('aria-checked') !== 'true') await clickExposedCard(frame, card);
    await frame.locator('.pilot-local-workbench [data-action="go"]').click(); await ready(frame, 'fusion-workspace');
    const localWorkspace = await inspect(frame, '[data-testid="fusion-workspace"]', 'LocalObservationWorkspace');
    verify('local GO adds exactly one native input self-check and adopts its original prepared source', sameApplication(localWorkspace) && localWorkspace.ownerFound && localWorkspace.recorderStarts === 2 && localWorkspace.activeRecorders === 0, localWorkspace);
    stage = 'local-settings'; const localSettings = await nativeSettings();
    verify('local settings uses the same shared task dialog and Pinia as online settings', sameApplication(localSettings) && localSettings.sharedModal && localSettings.ownerFound, localSettings);
    await frame.getByTestId('detail-close').click(); await frame.getByTestId('fusion-dialog').waitFor({ state: 'detached' }); await settled(frame);
    stage = 'local-ended-exports'; await frame.getByTestId('finish-observation').click(); await ready(frame, 'confirm-finish'); await frame.getByTestId('confirm-finish').click(); await frame.locator('.pilot-local-workbench .review-deck').waitFor({ state: 'visible' }); await settled(frame);
    await frame.waitForFunction(() => document.querySelector('.pilot-local-workbench .class-heading')?.textContent.includes('已结束'));
    finalSource = await frame.evaluate(readEndedSource, localClassId);
    await frame.locator('.pilot-local-workbench [data-action="export"]').click(); await ready(frame, 'fusion-exports'); await frame.getByTestId('fusion-exports').click(); await ready(frame, 'pilot-local-exports');
    const exports = await inspect(frame, '[data-testid="pilot-local-export-dialog"]', 'LocalExportSurface');
    directionSlider = { renderedCount: await frame.locator('[role="slider"][data-testid^="direction-"]').count(), browserVerified: false,
      reason: 'The UI-created classroom has no records or model judgments. No provider/model result is fabricated to make a slider appear; the actual Vue slider has separate component checks.' };
    verify('ending through UI opens shared Vue exports under the original app and Pinia', sameApplication(exports) && exports.ownerFound && exports.sharedModal && exports.components.includes('LocalExports')
      && finalSource?.status === 'ended' && finalSource.recordCount === 0 && finalSource.originalByteRows === 0, { exports, finalSource });
    await screenshot('local-ended-vue-export-same-application'); await frame.getByTestId('export-back-workbench').click(); await frame.getByTestId('pilot-local-export-dialog').waitFor({ state: 'detached' }); await settled(frame);
    stage = 'final-no-provider-proof'; guidanceAfter = await readGuidance();
    const finalObserver = await inspect(frame), finalAdmin = await inspect(adminFrame);
    verify('export return preserves both app roots and produces no recording admission paid request or external call', sameApplication(finalObserver) && sameApplication(finalAdmin)
      && finalObserver.recorderStarts === 2 && finalObserver.activeRecorders === 0 && finalAdmin.recorderStarts === 0 && counts.admission === 0 && counts.interviewCreates === 0 && counts.asrWrites === 0 && counts.derivedWrites === 0
      && guidanceAfter.available === false && guidanceAfter.job === null && guidanceAfter.classId === classroom.id && guidanceAfter.memberId === peer && external.length === 0 && errors.length === 0
      && await frame.locator('.pilot-local-workbench .review-deck').isVisible(), { counts, guidanceBefore, guidanceAfter, errors, external });
    await writeFile(resolve(directory, 'report.json'), JSON.stringify(report(true), null, 2)); return { checks, evidence: directory };
  } catch (error) {
    const diagnostics = [];
    for (const [index, current] of [frame, adminFrame].entries()) {
      diagnostics.push({ role: index ? 'administrator' : 'observer', state: await current.evaluate(readShell).catch(() => ({ unavailable: true })) });
      await current.page().screenshot({ path: resolve(directory, (index ? 'administrator' : 'observer') + '-failure.png') }).catch(() => {});
    }
    await writeFile(resolve(directory, 'report.json'), JSON.stringify({ ...report(false), error: error instanceof Error ? error.message : String(error), diagnostics }, null, 2)); throw error;
  } finally {
    for (const { page, onRequest, onError } of listeners) { page.off('request', onRequest); page.off('pageerror', onError); }
    for (const current of [frame, adminFrame]) await current.evaluate(() => { const probe = window.__nuxtShellProbe; if (!probe) return; probe.active = false; MediaRecorder.prototype.start = probe.nativeStart; }).catch(() => {});
  }
}
