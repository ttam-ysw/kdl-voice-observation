import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const idle = frame => frame.waitForFunction(() => !document.querySelector('[data-kdl-page-transition],[data-kdl-page-entry],[data-kdl-page-return]') && document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).every(a => a.playState !== 'running')
  && [...document.querySelectorAll('.online-student-deck')].every(node => !node.dataset.motionState || node.dataset.motionState === 'idle'));
async function pointerCard(frame, card) {
  await card.waitFor({ state: 'visible' });
  const handle = await card.elementHandle();
  assert.ok(handle, 'LOCAL_CARD_POINTER_NODE_REQUIRED');
  try {
    await handle.evaluate(node => window.__localCardReadyFrames.delete(node));
    // Playwright tests a returned Promise as truthy. This predicate must remain
    // synchronous, and rAF polling must observe three eligible frames in a row.
    const ready = await frame.waitForFunction(node => {
      const deck = node.closest('.online-student-deck'), fan = node.closest('.online-student-fan');
      const eligible = node.isConnected && !node.closest('[inert]') && !node.disabled
        && node.getAnimations().every(animation => animation.playState !== 'running')
        && (!deck || deck.dataset.motionState === 'idle');
      const signature = JSON.stringify([node.dataset.cardRenderId, deck?.dataset.motionState, fan?.inert, deck?.dataset.dealRuns, eligible]);
      const previous = window.__localCardReadyFrames.get(node) ?? { count: 0, signature: '' };
      if (previous.signature !== signature) window.__localCardTrace.push({ stage: 'pointer-readiness', at: performance.now(), id: node.dataset.subject, uid: node.dataset.cardRenderId, phase: deck?.dataset.motionState, inert: fan?.inert, dealRuns: deck?.dataset.dealRuns, eligible });
      const count = eligible ? previous.count + 1 : 0;
      window.__localCardReadyFrames.set(node, { count, signature });
      return count >= 3;
    }, handle, { timeout: 10000 });
    assert.equal(await ready.jsonValue(), true, 'LOCAL_CARD_READINESS_MUST_BE_TRUE'); await ready.dispose();
  } finally { await handle.dispose(); }
  const point = await card.evaluate(node => {
    const box = node.getBoundingClientRect();
    for (let row = 0; row < 15; row++) for (let column = 0; column < 11; column++) {
      const x = box.left + box.width * (column + .5) / 11, y = box.top + box.height * (row + .5) / 15;
      if (x >= 0 && y >= 0 && x < innerWidth && y < innerHeight && document.elementFromPoint(x, y)?.closest('button') === node) return { x, y };
    }
    return null;
  });
  if (!point) {
    const diagnostics = await card.evaluate(node => { const box = node.getBoundingClientRect(), css = getComputedStyle(node), deck = node.closest('.online-student-deck'); return { id: node.dataset.subject, uid: node.dataset.cardRenderId, left: box.left, top: box.top, width: box.width, height: box.height, opacity: css.opacity, transform: css.transform, phase: deck?.dataset.motionState, dealRuns: deck?.dataset.dealRuns, inert: !!node.closest('[inert]'), activeAnimations: node.getAnimations().filter(a => a.playState === 'running').length }; });
    throw Error('LOCAL_CARD_EXPOSED_POINTER_TARGET_REQUIRED ' + JSON.stringify(diagnostics));
  }
  await frame.page().mouse.click(point.x, point.y);
}

// Existing repositories only read here. Starting/selecting remains a real UI
// operation. Each call uses fresh readonly IDB transactions; no global snapshot
// or concurrent-writer consistency is claimed across the two databases.
async function readLocalState(classId) {
  const available = new Map((await indexedDB.databases()).map(item => [item.name, item.version]));
  const openExisting = name => new Promise((resolve, reject) => {
    if (!available.has(name)) return reject(Error('LOCAL_CARD_EXISTING_DATABASE_REQUIRED'));
    const request = indexedDB.open(name, available.get(name)); let abandoned = false;
    request.onupgradeneeded = () => request.transaction?.abort();
    request.onerror = () => reject(Error('LOCAL_CARD_READ_DATABASE_FAILED'));
    request.onblocked = () => { abandoned = true; reject(Error('LOCAL_CARD_READ_DATABASE_BLOCKED')); };
    request.onsuccess = () => { if (abandoned) request.result.close(); else resolve(request.result); };
  });
  const portal = await openExisting('kdl-fusion-workbench-v1'); let localClass;
  try {
    localClass = await new Promise((resolve, reject) => {
      const tx = portal.transaction('accounts', 'readonly'), request = tx.objectStore('accounts').getAll(); let rows;
      request.onsuccess = () => { rows = request.result; };
      tx.oncomplete = () => resolve(rows.flatMap(row => row.classes ?? []).find(row => row.id === classId) ?? null);
      tx.onabort = () => reject(Error('LOCAL_CARD_READ_METADATA_ABORTED')); tx.onerror = () => {};
    });
  } finally { portal.close(); }
  const database = await openExisting('kdl-observation-data-v1');
  try {
    return await new Promise((resolve, reject) => {
      const tx = database.transaction(['sessions', 'bytes'], 'readonly'), sessions = tx.objectStore('sessions');
      const ids = sessions.getAllKeys(), envelope = sessions.get(classId), binary = tx.objectStore('bytes').index('sessionId').getAll(classId);
      tx.oncomplete = () => resolve({ localClass, sessionIds: ids.result, envelope: envelope.result ?? null,
        binary: binary.result.map(row => ({ key: row.key, sessionId: row.sessionId, byteLength: row.bytes.byteLength })) });
      tx.onabort = () => reject(Error('LOCAL_CARD_READ_SOURCE_ABORTED')); tx.onerror = () => {};
    });
  } finally { database.close(); }
}
function sourceIdentity(state) {
  const snapshot = state.envelope?.snapshot;
  return snapshot && { sessionId: snapshot.session.sessionId, status: snapshot.session.sessionStatus, startedAt: snapshot.session.startedAt,
    context: snapshot.observationContext, selected: state.localClass.selected, schemaVersion: snapshot.schemaVersion,
    records: snapshot.records, assets: snapshot.audioAssets, active: snapshot.session.activeCapture, pending: snapshot.session.pendingCaptures, binary: state.binary };
}

/** Batch 1: fictional existing local draft, actual Nuxt/Vue UI, unchanged local
 * recording/storage runtime. Its synthetic preparation sample never becomes an
 * observation or persisted source, and this journey never holds record. */
export async function runNuxtLocalCardChecks({ frame, output, check, localClassId }) {
  const origin = new URL(frame.url()).origin;
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname));
  assert.ok(typeof localClassId === 'string' && localClassId.length > 0);
  const directory = resolve(output, 'nuxt-local-cards'); await mkdir(directory, { recursive: true });
  const checks = [], requests = [], errors = [], page = frame.page(); let started, after;
  const record = (name, passed, detail) => { checks.push({ name, passed: !!passed, ...(detail === undefined ? {} : { detail }) }); check('Local Vue cards: ' + name, passed, detail); assert.ok(passed, name); };
  const onRequest = request => { if (request.frame() === frame) requests.push({ method: request.method(), path: new URL(request.url()).pathname, sameOrigin: new URL(request.url()).origin === origin }); };
  const onError = error => errors.push(error.message);
  page.on('request', onRequest); page.on('pageerror', onError);
  try {
    await frame.evaluate(() => { window.__localCardTrace = []; window.__localCardReadyFrames = new WeakMap(); window.__localDraftReadiness = { count: 0, signature: '' }; });
    const configuration = await frame.evaluate(async () => { const response = await fetch('/api/fusion/config', { credentials: 'same-origin' }); if (!response.ok) throw Error('LOCAL_CARD_FICTIONAL_CONFIG_REQUIRED'); const value = await response.json(); return { protocol: value.protocol, dataClass: value.dataClass, modelRoute: value.modelRoute, automated: navigator.webdriver }; });
    record('only automated fictional configuration with models disabled is used', configuration.protocol === 'kdl.fusion.v1' && configuration.dataClass === 'fictional' && configuration.modelRoute === 'disabled' && configuration.automated);
    await frame.getByTestId('pilot-local-' + localClassId).click(); await frame.getByTestId('pilot-local-workspace').waitFor();
    const draftReady = await frame.waitForFunction(classId => {
      const deck = document.querySelector('[data-testid="pilot-local-candidates"] .online-student-deck'), fan = deck?.querySelector('.online-student-fan');
      const count = deck?.querySelectorAll('.candidate-card:not([hidden])').length ?? 0;
      const eligible = location.pathname.replace(/\/$/, '').endsWith('/local/' + classId) && count >= 2
        && deck.dataset.motionState === 'idle' && fan && !fan.inert && !fan.closest('[inert]')
        && document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).every(a => a.playState !== 'running');
      const signature = JSON.stringify([count, deck?.dataset.motionState, fan?.inert, deck?.dataset.dealRuns, !!eligible]);
      const previous = window.__localDraftReadiness;
      if (previous.signature !== signature) window.__localCardTrace.push({ stage: 'draft-readiness', at: performance.now(), cardCount: count, phase: deck?.dataset.motionState, inert: fan?.inert, dealRuns: deck?.dataset.dealRuns, eligible: !!eligible });
      window.__localDraftReadiness = { count: eligible ? previous.count + 1 : 0, signature };
      return window.__localDraftReadiness.count >= 3;
    }, localClassId, { timeout: 10000 });
    assert.equal(await draftReady.jsonValue(), true, 'LOCAL_DRAFT_READINESS_MUST_BE_TRUE'); await draftReady.dispose();
    const before = await frame.evaluate(readLocalState, localClassId);
    record('the UI opens the already created fictional local draft without a source session', before.localClass?.title === 'Nuxt第1批本地准备' && before.localClass.observer.startsWith('fictional-') && before.envelope === null);
    const candidates = await frame.getByTestId('workbench').locator('.candidate-card:not([hidden])').evaluateAll(nodes => nodes.map(node => ({ id: node.dataset.subject, selected: node.getAttribute('aria-checked') === 'true' })));
    assert.ok(candidates.length >= 2);
    const wanted = candidates.slice(0, 2).map(item => item.id);
    for (const card of candidates) if (card.selected !== wanted.includes(card.id)) { await pointerCard(frame, frame.getByTestId('workbench').locator('.candidate-card').filter({ has: frame.locator('[data-face-subject="' + card.id + '"]') })); await idle(frame); }
    const selected = await frame.evaluate(readLocalState, localClassId), names = wanted.map(id => id.slice('local-subject:'.length));
    record('real card pointer selection persists exactly the chosen local object labels', JSON.stringify(selected.localClass.selected) === JSON.stringify(names));
    await frame.evaluate(() => {
      const Native = window.MediaRecorder, nativeStart = Native.prototype.start, host = document.querySelector('#app'), probe = { Native, nativeStart, recorders: [], stopped: 0, flights: [], observer: null };
      window.__localCardProbe = probe;
      // The existing local engine captured the constructor before this probe.
      // Its native prototype still observes the established preparation sample.
      Native.prototype.start = function(...args) { probe.recorders.push(this); this.addEventListener('stop', () => { probe.stopped++; }, { once: true }); return Reflect.apply(nativeStart, this, args); };
      probe.observer = new MutationObserver(changes => { for (const change of changes) for (const node of change.addedNodes) if (node instanceof HTMLElement && node.matches('.observation-player-flight')) probe.flights.push({ id: node.dataset.player, text: node.textContent }); });
      probe.observer.observe(host, { subtree: true, childList: true });
    });
    await frame.getByTestId('workbench').locator('[data-action="go"]').click(); await frame.getByTestId('fusion-workspace').waitFor(); await frame.waitForFunction(() => document.querySelector('.pilot-vue-local-portal')?.dataset.playerTransition === 'settled'); await idle(frame);
    started = await frame.evaluate(readLocalState, localClassId);
    const identity = sourceIdentity(started), players = await frame.locator('.pilot-local-observation [data-player]').evaluateAll(nodes => nodes.map(node => node.dataset.player));
    record('local GO creates one observing session with unchanged class and object identities', identity?.sessionId === localClassId && identity.status === 'observing' && identity.startedAt && identity.context.observationTarget === names.join('、') && JSON.stringify(players) === JSON.stringify(wanted) && started.sessionIds.filter(id => !before.sessionIds.includes(id)).length === 1, identity);
    record('GO transition uses only identity-matched selected faces and cleans its temporary flights', await frame.evaluate(ids => window.__localCardProbe.flights.length === ids.length && window.__localCardProbe.flights.every(flight => ids.includes(flight.id)) && document.querySelectorAll('.observation-player-flight').length === 0, wanted));
    await frame.getByTestId('back-workbench').click(); await frame.getByTestId('workbench').locator('.vue-review-deck').waitFor(); await idle(frame);
    record('review cards keep the original direct deck parent for GO clipping', await frame.getByTestId('workbench').locator('.vue-review-deck>.candidate-card').count() === wanted.length && await frame.getByTestId('workbench').locator('.vue-review-deck').getAttribute('data-card-renderer') === 'vue');
    const review = frame.getByTestId('workbench').locator('.vue-review-deck>.candidate-card').first(); await review.evaluate(node => window.__localReviewOriginal = node); await pointerCard(frame, review);
    await frame.waitForFunction(() => document.querySelector('[data-testid="pilot-local-subject"]')?.dataset.motionState === 'open');
    record('local object details contain the exact original Vue review card', await frame.getByTestId('pilot-local-subject').evaluate(node => node.querySelector('.online-card-detail-front>.candidate-card') === window.__localReviewOriginal));
    await frame.getByTestId('pilot-local-subject').locator('[data-action="close-subject"]').click(); await frame.getByTestId('pilot-local-subject').waitFor({ state: 'detached' }); await idle(frame);
    record('closing local details restores the same direct review child and focus', await frame.evaluate(() => window.__localReviewOriginal.parentElement.classList.contains('vue-review-deck') && document.activeElement === window.__localReviewOriginal));
    await frame.getByTestId('workbench').locator('[data-action="continue"]').click(); await frame.getByTestId('fusion-workspace').waitFor(); await frame.waitForFunction(() => document.querySelector('.pilot-vue-local-portal')?.dataset.playerTransition === 'settled'); await idle(frame);
    record('continue uses the same selected faces without leftover flights', await frame.evaluate(ids => window.__localCardProbe.flights.length === ids.length * 2 && window.__localCardProbe.flights.every(flight => ids.includes(flight.id)) && document.querySelectorAll('.observation-player-flight').length === 0, wanted));
    await frame.getByTestId('back-workbench').click(); await frame.getByTestId('workbench').locator('.vue-review-deck').waitFor(); await idle(frame); after = await frame.evaluate(readLocalState, localClassId);
    record('domain returns and continuation preserve the session start, context and objects', JSON.stringify(sourceIdentity(after)) === JSON.stringify(identity) && JSON.stringify(after.sessionIds) === JSON.stringify(started.sessionIds));
    const microphone = await frame.evaluate(() => ({ samples: window.__localCardProbe.recorders.length, stopped: window.__localCardProbe.stopped, active: window.__localCardProbe.recorders.filter(recorder => recorder.state !== 'inactive').length }));
    record('only completed synthetic microphone preparation samples occur and none stays active', microphone.samples >= 1 && microphone.samples === microphone.stopped && microphone.active === 0, microphone);
    record('card navigation fabricates no persisted original text, audio or recoverable capture', after.envelope.snapshot.records.length === 0 && after.envelope.snapshot.audioAssets.length === 0 && after.binary.length === 0 && after.envelope.snapshot.session.activeCapture === null && after.envelope.snapshot.session.pendingCaptures.length === 0);
    await frame.getByTestId('pilot-local-back').click(); await frame.getByTestId('pilot-class-list').waitFor();
    record('the ongoing fictional local class remains reachable in the original list', await frame.getByTestId('pilot-local-' + localClassId).isVisible());
    record('the local card journey has no model command or browser error', errors.length === 0 && requests.every(row => row.sameOrigin) && !requests.some(row => row.method === 'POST' && /\/api\/v1\/asr\/jobs(?:\/|$)|\/classification(?:\/|$)|\/(?:guidance|followup)\/(?:generate|request)(?:\/|$)/.test(row.path)), { errors, requests });
    await page.screenshot({ path: resolve(directory, 'local-review-complete.png') });
    await writeFile(resolve(directory, 'report.json'), JSON.stringify({ passed: true, checks, classId: localClassId, started: sourceIdentity(started), after: sourceIdentity(after), microphone, trace: await frame.evaluate(() => window.__localCardTrace), requests, boundary: 'Real Nuxt/Vue pointer interactions and fresh readonly IndexedDB transactions in an isolated fictional profile. The established synthetic microphone preparation briefly samples native audio; no held observation capture, persisted original, paid provider, real device or user acceptance.' }, null, 2));
    return { checks, evidence: directory };
  } catch (failure) {
    await writeFile(resolve(directory, 'report.json'), JSON.stringify({ passed: false, checks, classId: localClassId, requests, errors, trace: await frame.evaluate(() => window.__localCardTrace).catch(() => []), failure: failure instanceof Error ? failure.message : String(failure) }, null, 2)); throw failure;
  } finally {
    page.off('request', onRequest); page.off('pageerror', onError);
    await frame.evaluate(() => { const probe = window.__localCardProbe; if (probe) { probe.observer?.disconnect(); probe.Native.prototype.start = probe.nativeStart; delete window.__localCardProbe; } delete window.__localCardTrace; delete window.__localCardReadyFrames; delete window.__localDraftReadiness; }).catch(() => {});
  }
}
