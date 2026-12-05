import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { installNuxtPhonePreview } from './phone-preview-frame.mjs';

const idle = frame => frame.waitForFunction(() => !document.querySelector('[data-kdl-page-transition],[data-kdl-page-entry],[data-kdl-page-return]') && document.getAnimations()
  .filter(animation => animation.effect?.getTiming().iterations !== Infinity).every(animation => animation.playState !== 'running')
  && [...document.querySelectorAll('.online-student-deck')].every(node => !node.dataset.motionState || node.dataset.motionState === 'idle'));
async function messages(frame) {
  const selector = 'button[data-message-button="true"]:visible:not(.press-copy)';
  // The shared modal host makes a background header inert without changing its CSS
  // visibility. Its button must never stand in for the current reader's header.
  const modal = frame.locator('[data-kdl-dialog-host] [role=dialog][data-state=open][data-dialog-top=true]').last();
  return await modal.count() ? modal.locator(selector).first() : frame.locator(selector).first();
}

// Native browser objects stay intact. Only delivery of the genuine synthetic
// microphone stream is held, so asynchronous controller creation can win first.
function installProbe() {
  const nativeGum = navigator.mediaDevices.getUserMedia, nativeStart = MediaRecorder.prototype.start;
  const visible = node => {
    if (!node?.isConnected || node.closest('[hidden]')) return false;
    const box = node.getBoundingClientRect(); if (!box.width || !box.height) return false;
    for (let at = node; at instanceof Element; at = at.parentElement) {
      const css = getComputedStyle(at); if (css.display === 'none' || css.visibility === 'hidden' || Number(css.opacity) < .01) return false;
    }
    return true;
  };
  const probe = { nativeGum, nativeStart, visible, phase: '', rows: [], source: null, gate: false, releases: [], waiting: 0,
    gumCalls: 0, streams: [], recorders: [], running: true, reversals: [], ghosts: new WeakMap(), nextGhost: 0,
    pointerReady: new WeakMap(), pointerClicks: [], expectedPointer: null };
  window.__uiMotionProbe = probe;
  navigator.mediaDevices.getUserMedia = async function (...args) {
    probe.gumCalls++; const stream = await Reflect.apply(nativeGum, this, args); probe.streams.push(stream);
    if (probe.gate) { probe.waiting++; await new Promise(done => probe.releases.push(done)); probe.waiting--; }
    return stream;
  };
  MediaRecorder.prototype.start = function (...args) {
    const row = { recorder: this, start: performance.now(), stop: null }; probe.recorders.push(row);
    this.addEventListener('stop', () => { row.stop = performance.now(); }, { once: true });
    return Reflect.apply(nativeStart, this, args);
  };
  const frame = () => {
    if (!probe.running) return;
    if (probe.phase) {
      const local = document.querySelector('.pilot-local-workbench'), recorder = [...document.querySelectorAll('[data-testid="fusion-workspace"]')].find(visible);
      const source = probe.source, status = document.querySelector('[data-testid="pilot-local-entry-status"],[data-testid="online-entry-status"]');
      const sourceBox = source?.getBoundingClientRect(), sourceVisible = visible(source);
      const pressRelay = !!source?.classList.contains('press-hidden') && [...document.querySelectorAll('.press-copy')].some(copy => {
        if (!visible(copy) || copy.textContent.trim() !== source.textContent.trim()) return false;
        const box = copy.getBoundingClientRect(); return Math.abs(box.left + box.width / 2 - sourceBox.left - sourceBox.width / 2) < 3
          && Math.abs(box.top + box.height / 2 - sourceBox.top - sourceBox.height / 2) < 3;
      });
      const dialog = document.querySelector('[role=dialog][data-task-motion="anchored-baseline"]'), body = dialog?.querySelector('[data-task-motion-body]');
      const bodyCss = body && getComputedStyle(body), bodyMatrix = bodyCss && new DOMMatrixReadOnly(bodyCss.transform);
      const pinia = document.querySelector('#__nuxt')?.__vue_app__?.config.globalProperties.$pinia;
      probe.rows.push({ phase: probe.phase, at: performance.now(), path: location.pathname,
        sourceConnected: !!source?.isConnected, sourceVisible, sourcePainted: sourceVisible || pressRelay, pressRelay, sourceDisabled: !!source?.disabled, sourceText: source?.textContent?.trim() ?? '',
        draft: visible(local?.querySelector('[data-action="go"]')), review: visible(local?.querySelector('[data-action="continue"]')),
        workbench: visible(document.querySelector('[data-testid="pilot-class-list"]')), recorder: !!recorder,
        onlinePreparation: visible(document.querySelector('[data-testid="pilot-observe"]')),
        entryPhase: document.querySelector('[data-testid="pilot-local-workspace"]')?.dataset.entryPhase ?? document.querySelector('[data-entry-phase="preparing"]')?.dataset.entryPhase ?? '',
        localStatus: pinia?._s.get('localWorkspace')?.status, feedback: visible(status), feedbackText: status?.textContent?.trim() ?? '',
        gumWaiting: probe.waiting, gumCalls: probe.gumCalls,
        flights: [...document.querySelectorAll('.observation-player-flight')].map(node => {
          const target = [...document.querySelectorAll('.observation-players [data-player]')].find(value => value.dataset.player === node.dataset.player);
          const box = node.getBoundingClientRect(), destination = target?.getBoundingClientRect();
          return { id: node.dataset.player, x: box.x, y: box.y, width: box.width, height: box.height,
            centerError: destination ? Math.hypot(box.x + box.width / 2 - destination.x - destination.width / 2, box.y + box.height / 2 - destination.y - destination.height / 2) : null,
            sizeError: destination ? Math.max(Math.abs(box.width - destination.width), Math.abs(box.height - destination.height)) : null };
        }),
        returns: [...document.querySelectorAll('[data-kdl-page-return]')].map(node => {
          const box = node.getBoundingClientRect(); return { x: box.x, y: box.y, width: box.width, height: box.height };
        }),
        ghosts: [...document.querySelectorAll('[data-kdl-page-transition="back"] > [data-kdl-page-plane="outgoing"]')].map(node => {
          if (!probe.ghosts.has(node)) probe.ghosts.set(node, ++probe.nextGhost);
          const box = node.getBoundingClientRect(); return { id: probe.ghosts.get(node), x: box.x, width: box.width, opacity: Number(getComputedStyle(node).opacity) };
        }),
        ...(dialog ? { dialog: { state: dialog.dataset.motionState, morph: dialog.dataset.morph, width: dialog.getBoundingClientRect().width,
          bodyWidth: body?.getBoundingClientRect().width ?? 0, bodyOpacity: Number(bodyCss?.opacity ?? 0), scaleX: bodyMatrix?.a, scaleY: bodyMatrix?.d,
          text: body?.textContent?.trim() ?? '', triggerHidden: !!source && getComputedStyle(source).visibility === 'hidden',
          relay: !!dialog.querySelector('[data-dialog-relay]') } } : {}) });
    }
    requestAnimationFrame(frame);
  };
  probe.onClick = event => {
    if (event.type === 'click') { const button = event.target.closest('button'); probe.pointerClicks.push({ phase: probe.phase,
      expected: button === probe.expectedPointer, target: button?.dataset.testid ?? button?.getAttribute('aria-label') ?? button?.textContent?.trim() ?? null }); }
    const close = event.target.closest('[role=dialog][data-task-motion="anchored-baseline"] .online-back');
    const dialog = event.type === 'keydown' && event.key === 'Escape' ? document.querySelector('[role=dialog][data-dialog-top=true][data-task-motion="anchored-baseline"]') : close?.closest('[role=dialog]'); if (!dialog) return;
    const before = dialog.getBoundingClientRect();
    queueMicrotask(() => {
      const after = dialog.getBoundingClientRect(); probe.reversals.push({ phase: probe.phase,
        jump: Math.max(...['left', 'top', 'width', 'height'].map(key => Math.abs(before[key] - after[key]))) });
    });
  };
  document.addEventListener('click', probe.onClick, true); document.addEventListener('keydown', probe.onClick, true); requestAnimationFrame(frame);
}

async function phase(frame, name, source) {
  const handle = source ? await source.elementHandle() : null;
  try { await frame.evaluate(({ name, node }) => { const p = window.__uiMotionProbe; p.phase = name; p.source = node; }, { name, node: handle }); }
  finally { await handle?.dispose(); }
}
async function pointer(frame, locator) {
  await locator.waitFor({ state: 'visible' });
  const handle = await locator.elementHandle(); assert.ok(handle, 'UI_MOTION_POINTER_NODE_REQUIRED');
  let point;
  try {
    const ready = await frame.waitForFunction(node => {
      const probe = window.__uiMotionProbe, box = node.getBoundingClientRect(), candidates = [[.5, .5]];
      // Center is robust to the control's genuine :active shrink and round corners.
      // A partially overlapped fan card still needs an exposed fallback point.
      for (let row = 0; row < 13; row++) for (let col = 0; col < 11; col++) candidates.push([(col + .5) / 11, (row + .5) / 13]);
      const hit = node.isConnected && !node.disabled && !node.closest('[inert]') && candidates.map(([x, y]) => ({ x: box.left + box.width*x, y: box.top + box.height*y }))
        .find(({ x, y }) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight && document.elementFromPoint(x, y)?.closest('button') === node);
      const previous = probe.pointerReady.get(node), signature = JSON.stringify([box.left, box.top, box.width, box.height, hit?.x, hit?.y]);
      const count = hit ? previous?.signature === signature ? previous.count + 1 : 1 : 0;
      probe.pointerReady.set(node, { signature, count, point: hit || null });
      return count >= 3;
    }, handle, { timeout: 10000 });
    assert.equal(await ready.jsonValue(), true, 'UI_MOTION_POINTER_STABILITY_REQUIRED'); await ready.dispose();
    point = await handle.evaluate(node => { const probe = window.__uiMotionProbe; probe.expectedPointer = node; return probe.pointerReady.get(node).point; });
  } finally { await handle.dispose(); }
  assert.ok(point, 'UI_MOTION_REAL_EXPOSED_POINTER_REQUIRED'); await frame.page().mouse.click(point.x, point.y);
}

/** Fictional loopback UI regression. Observes real rAF, native Chrome microphone
 * preparation and real mouse delivery; never forces a hidden/inert control. */
export async function runNuxtUiMotionChecks({ frame, adminFrame, output, check, fixture }) {
  const { online, account, peer, classroom } = fixture, origin = new URL(frame.url()).origin;
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname));
  assert.equal(new URL(adminFrame.url()).origin, origin); assert.equal(typeof check, 'function');
  const directory = resolve(output, 'nuxt-ui-motion'); await mkdir(directory, { recursive: true });
  const checks = [], requests = [], errors = [], page = frame.page(); let localClassId = '', notificationClassId = '';
  let delayedRead = null;
  const record = (name, passed, detail) => { checks.push({ name, passed: !!passed, ...(detail === undefined ? {} : { detail }) }); check('Nuxt UI motion: ' + name, passed); assert.ok(passed, name); };
  const onRequest = request => { const url = new URL(request.url()); if (request.frame() === frame) requests.push({ method: request.method(), path: url.pathname, sameOrigin: url.origin === origin }); };
  const onError = error => errors.push(error.message);
  page.on('request', onRequest); page.on('pageerror', onError);
  const interceptRead = async route => {
    const request = route.request(), gate = delayedRead;
    if (!gate || gate.used || request.frame() !== frame || request.method() !== 'GET') return route.fallback();
    gate.used = true;
    try {
      // Hold one real readonly request, then let the browser send it unchanged.
      // Its original headers, cookies, backend response and JSON framing survive.
      gate.held = true; gate.notify(); await gate.released; await route.continue();
    } catch (failure) { gate.failure = failure; gate.notify(); await route.abort().catch(() => {}); }
  };
  await page.route('**/api/online/classes/' + classroom.id, interceptRead);
  const expectedPending = () => {
    const workspace = online.workspace(peer);
    return workspace.invitations.filter(i => i.status === 'pending' && i.toMemberId === peer).length
      + workspace.classes.filter(c => c.joined).reduce((count, c) => {
        const details = online.classDetails(peer, c.id).classroom, own = details.members.find(m => m.memberId === peer);
        return count + details.handoffs.filter(h => h.status === 'pending' && h.toMemberId === peer).length
          + Number(details.status !== 'open' && !!own && own.observation.state !== 'completed');
      }, 0);
  };
  async function badge(label) {
    const expected = expectedPending();
    await frame.waitForFunction(value => [...document.querySelectorAll('button[data-message-button="true"]')]
      .some(node => !node.closest('[hidden]') && node.getBoundingClientRect().width > 0 && Number(node.dataset.pendingCount) === value), expected);
    const button = await messages(frame);
    const result = await button.evaluate(node => {
      const box = node.getBoundingClientRect(), svg = node.querySelector('svg'), icon = svg?.getBoundingClientRect(), badge = node.querySelector('[data-kdl-ui="badge"]');
      return { testId: node.dataset.testid, modal: node.closest('[role=dialog]')?.dataset.testid ?? null,
        count: Number(node.dataset.pendingCount), label: node.getAttribute('aria-label'), badgeVisible: !!badge && !badge.hidden && getComputedStyle(badge).display !== 'none',
        iconFits: !!icon && icon.width >= 20 && icon.height >= 20 && icon.left >= box.left - 1 && icon.right <= box.right + 1 && icon.top >= box.top - 1 && icon.bottom <= box.bottom + 1,
        clear: !!icon && [[.25,.25],[.5,.5],[.75,.25],[.25,.75],[.75,.75]].every(([x,y]) => document.elementFromPoint(icon.left + icon.width*x, icon.top + icon.height*y)?.closest('button') === node) };
    });
    record(label + ' shows the authoritative pending count and a fully exposed message icon', result.count === expected && result.badgeVisible === (expected > 0)
      && result.label === (expected ? '消息，' + expected + '条待处理' : '消息') && result.iconFits && result.clear, { expected, ...result });
  }
  async function rows(name) { return frame.evaluate(name => window.__uiMotionProbe.rows.filter(row => row.phase === name), name); }
  async function rightReturn(label, button, ready) {
    await phase(frame, label, button); await pointer(frame, button); await ready.waitFor({ state: 'visible' }); await idle(frame);
    const samples = await rows(label), byId = new Map();
    for (const row of samples) for (const ghost of row.ghosts) { const list = byId.get(ghost.id) ?? []; list.push(ghost); byId.set(ghost.id, list); }
    record(label + ' visibly exits right and removes its visual departure', [...byId.values()].some(values => values.length >= 3 && Math.max(...values.map(v => v.x)) - values[0].x > 35)
      && await frame.locator('[data-kdl-page-transition]').count() === 0, [...byId.values()]);
  }
  async function cardReturn(label, button, ready) {
    await phase(frame, label, button); await pointer(frame, button); await ready.waitFor({ state: 'visible' }); await idle(frame);
    const samples = (await rows(label)).flatMap(row => row.returns);
    record(label + ' visibly shrinks to its original classroom card and removes the visual departure', samples.length >= 3
      && samples[0].width - Math.min(...samples.map(row => row.width)) > 16
      && samples[0].height - Math.min(...samples.map(row => row.height)) > 44
      && await frame.locator('[data-kdl-page-return],[data-kdl-page-return-cover]').count() === 0, samples);
  }
  async function enter(label, button, localMode) {
    const microphoneBefore = await frame.evaluate(() => window.__uiMotionProbe.recorders.length);
    if (localMode) await frame.evaluate(() => { const p = window.__uiMotionProbe; p.gate = true; p.streams.forEach(stream => stream.getTracks().forEach(track => track.stop())); });
    else {
      const gate = { used: false, held: false, failure: null, notify: null, release: null, heldPromise: null, released: null };
      gate.heldPromise = new Promise(done => { gate.notify = done; }); gate.released = new Promise(done => { gate.release = done; }); delayedRead = gate;
    }
    await phase(frame, label, button); const began = Date.now(); await pointer(frame, button);
    await frame.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    record(label + ' immediately shows preparation feedback and disables its original button', await frame.evaluate(() => {
      const p = window.__uiMotionProbe, status = document.querySelector('[data-testid="pilot-local-entry-status"],[data-testid="online-entry-status"]');
      return p.source?.isConnected && p.source.disabled && p.visible(p.source) && p.visible(status) && !!status.textContent.trim();
    }));
    if (localMode) await frame.waitForFunction(() => { const p = window.__uiMotionProbe, store = document.querySelector('#__nuxt')?.__vue_app__?.config.globalProperties.$pinia?._s.get('localWorkspace');
      return p.waiting > 0 && store?.status === 'ongoing'; }, undefined, { timeout: 15000 });
    else {
      let timer;
      try { await Promise.race([delayedRead.heldPromise, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('UI_MOTION_REAL_ONLINE_READ_REQUIRED')), 15000); })]); }
      finally { clearTimeout(timer); }
      if (delayedRead.failure) throw delayedRead.failure;
      record(label + ' waits for one genuine online recovery request', delayedRead.held);
    }
    await frame.waitForTimeout(180);
    const pending = await rows(label);
    const preparing = pending.filter(row => localMode ? row.gumWaiting > 0 : row.entryPhase === 'preparing');
    record(label + ' retains its exact source page while actual preparation is pending', preparing.length >= 3
      && pending.every(row => !row.workbench && !row.recorder && row.sourceConnected && row.sourcePainted)
      && preparing.every(row => row.sourceVisible && row.sourceDisabled && row.feedback)
      && (!localMode || pending.every(row => localMode === 'start' ? !row.review : !row.draft)), pending);
    if (localMode) await frame.evaluate(() => { const p = window.__uiMotionProbe; p.gate = false; p.releases.splice(0).forEach(done => done()); });
    else { delayedRead.release(); delayedRead = null; }
    await frame.getByTestId('fusion-workspace').waitFor({ state: 'visible' }); await idle(frame);
    if (localMode) await frame.waitForFunction(() => !document.querySelector('[data-testid="pilot-local-workspace"]')?.dataset.entryPhase);
    // Vue can flush the visible node between probe frames. Require a painted
    // destination sample, so this assertion also checks fast re-entry.
    await frame.waitForFunction(name => window.__uiMotionProbe.rows.some(row => row.phase === name && row.recorder && row.entryPhase !== 'preparing'), label);
    const completed = await rows(label), firstRecorder = completed.findIndex(row => row.recorder), beforeRecorder = completed.slice(0, firstRecorder);
    record(label + ' reveals only the ready observation page without a workbench flash', firstRecorder >= 0 && completed.every(row => !row.workbench)
      && beforeRecorder.every(row => row.sourceConnected && row.sourcePainted) && (!localMode || beforeRecorder.every(row => localMode === 'start' ? !row.review : !row.draft)), { durationMs: Date.now() - began, frames: completed.length, firstRecorder });
    const flights = new Map();
    for (const sample of completed) for (const flight of sample.flights) { const values = flights.get(flight.id) ?? []; values.push(flight); flights.set(flight.id, values); }
    const landing = [...flights.values()].map(values => ({ samples: values.length, last: values.at(-1) }));
    record(label + ' lands card centers and sizes on the actual player targets and releases all visual copies', landing.length > 0 && landing.every(value => value.samples >= 5 && value.last.centerError !== null && value.last.centerError < 2 && value.last.sizeError < 2)
      && await frame.locator('.kdl-player-flight-layer,.observation-player-flight').count() === 0
      && await frame.locator('.observation-players [data-player]').evaluateAll(nodes => nodes.length > 0 && nodes.every(node => getComputedStyle(node).visibility === 'visible' && getComputedStyle(node).transform === 'none')), landing);
    if (!localMode) {
      await frame.waitForFunction(() => document.querySelector('[data-testid="recorder"]')?.dataset.phase === 'ready');
      record(label + ' automatically prepares the native microphone without a second action or held observation', await frame.evaluate(before => {
        const samples = window.__uiMotionProbe.recorders.slice(before); return samples.length === 1 && samples[0].stop !== null && samples[0].recorder.state === 'inactive';
      }, microphoneBefore));
    }
    await badge(label + ' observation header');
  }
  async function dialogCycle(label, early = false) {
    const trigger = await messages(frame); await phase(frame, label, trigger); await pointer(frame, trigger);
    const dialog = frame.getByTestId('pilot-messages'); await dialog.waitFor({ state: 'visible' });
    if (early) await frame.waitForTimeout(90);
    else await frame.waitForFunction(() => document.querySelector('[data-testid="pilot-messages"]')?.dataset.motionState === 'open');
    if (early) await page.keyboard.press('Escape');
    else await pointer(frame, dialog.locator('.online-back').first());
    await dialog.waitFor({ state: 'detached' }); await idle(frame);
    const samples = (await rows(label)).filter(row => row.dialog), widths = samples.map(row => row.dialog.bodyWidth).filter(width => width > 0);
    record(label + ' uses the export baseline without scaling or relaying out text', samples.length >= 5 && samples.every(row => row.dialog.relay)
      && widths.length > 0 && Math.max(...widths) - Math.min(...widths) < 2
      && samples.every(row => Math.abs((row.dialog.scaleX ?? 1) - 1) < .001 && Math.abs((row.dialog.scaleY ?? 1) - 1) < .001)
      && new Set(samples.map(row => row.dialog.text).filter(Boolean)).size === 1
      && new Set(samples.map(row => row.sourceText)).size === 1
      && samples.some(row => row.dialog.triggerHidden) && await trigger.isVisible(), { frames: samples.length, minBodyWidth: Math.min(...widths), maxBodyWidth: Math.max(...widths) });
    if (early) {
      const reversal = await frame.evaluate(name => window.__uiMotionProbe.reversals.filter(row => row.phase === name).at(-1), label);
      record(label + ' reverses from the currently painted outline without jumping', reversal?.jump < 1.5, reversal);
    }
  }
  async function dialogLifecycle() {
    await frame.getByTestId('online-back-list').click(); await frame.getByTestId('pilot-class-list').waitFor(); await idle(frame);
    await page.setViewportSize({ width: 680, height: 900 }); await frame.evaluate(installNuxtPhonePreview, 'observer');
    const trigger = await messages(frame); await phase(frame, 'messages scaled resize', trigger); await pointer(frame, trigger);
    const dialog = frame.getByTestId('pilot-messages');
    await frame.waitForFunction(() => document.querySelector('[data-testid="pilot-messages"]')?.dataset.motionState === 'open');
    let logicalWidth;
    for (const [width, height] of [[680, 900], [380, 620], [680, 900]]) {
      await page.setViewportSize({ width, height }); await idle(frame);
      await frame.waitForFunction(() => {
        const node = document.querySelector('[data-testid="pilot-messages"]'), phone = document.querySelector('#app');
        if (!node || !phone) return false; const box = node.getBoundingClientRect(), screen = phone.getBoundingClientRect();
        return box.left >= screen.left - 1 && box.right <= screen.right + 1 && box.top >= screen.top - 1 && box.bottom <= screen.bottom + 1;
      });
      const geometry = await dialog.evaluate(node => {
        const box = node.getBoundingClientRect(), phone = document.querySelector('#app').getBoundingClientRect();
        const body = node.querySelector('[data-task-motion-body]'), css = getComputedStyle(body), matrix = new DOMMatrixReadOnly(css.transform);
        const host = node.closest('[data-kdl-dialog-host]'), scale = host.getBoundingClientRect().width / host.offsetWidth;
        return { x: box.x, y: box.y, width: box.width, height: box.height, phone: { x: phone.x, y: phone.y, width: phone.width, height: phone.height },
          scale, logicalBodyWidth: body.getBoundingClientRect().width / scale, scaleX: matrix.a, scaleY: matrix.d, text: body.textContent.trim(),
          hit: document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.closest('[role=dialog]') === node };
      });
      logicalWidth ??= geometry.logicalBodyWidth;
      record('shared TaskDialog stays inside the actual scaled phone after resize ' + width + 'x' + height,
        geometry.scale > 0 && geometry.scale < 1 && Math.abs(geometry.logicalBodyWidth - logicalWidth) < 2
        && Math.abs(geometry.scaleX - 1) < .001 && Math.abs(geometry.scaleY - 1) < .001 && geometry.hit, geometry);
    }
    await page.screenshot({ path: resolve(directory, 'scaled-resized-message-dialog.png') });
    await pointer(frame, dialog.locator('.online-back').first()); await dialog.waitFor({ state: 'detached' }); await idle(frame);
    record('resized TaskDialog restores the same original message trigger without leftovers',
      await trigger.isVisible() && await frame.locator('[data-dialog-relay],.press-copy').count() === 0);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    try {
      await phase(frame, 'messages reduced motion', trigger); await pointer(frame, trigger);
      await frame.waitForFunction(() => document.querySelector('[data-testid="pilot-messages"]')?.dataset.motionState === 'open');
      record('reduced motion reveals the complete shared dialog with no finite animation', await dialog.evaluate(node => {
        const body = node.querySelector('[data-task-motion-body]');
        return node.dataset.taskMotion === 'anchored-baseline' && getComputedStyle(body).opacity === '1' && !!body.textContent.trim()
          && document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity).every(animation => animation.playState !== 'running');
      }));
      await pointer(frame, dialog.locator('.online-back').first()); await dialog.waitFor({ state: 'detached' });
      record('reduced motion close restores the original trigger and cleans the relay',
        await trigger.isVisible() && await frame.locator('[data-dialog-relay],.press-copy').count() === 0);
    } finally { await page.emulateMedia({ reducedMotion: 'no-preference' }); }
    await frame.getByTestId('online-card-' + classroom.id).click(); await frame.getByTestId('online-own-deck').waitFor(); await idle(frame);
  }
  try {
    await frame.goto(origin + '/app/'); await frame.getByTestId('pilot-class-list').waitFor();
    const config = await frame.evaluate(async () => { const response = await fetch('/api/fusion/config', { credentials: 'same-origin' }); const value = await response.json(); return { dataClass: value.dataClass, modelRoute: value.modelRoute, automated: navigator.webdriver }; });
    record('runs only in the actual automated fictional disabled-provider fixture', config.dataClass === 'fictional' && config.modelRoute === 'disabled' && config.automated);
    await frame.evaluate(installProbe);
    for (const width of [320, 390, 430]) { await page.setViewportSize({ width, height: 844 }); await idle(frame); await badge('workbench ' + width); }
    await page.setViewportSize({ width: 390, height: 844 });
    await dialogCycle('messages full opening'); await dialogCycle('messages early reversal', true); await dialogCycle('messages reopened');
    await frame.getByTestId('online-card-' + classroom.id).click(); await frame.getByTestId('online-own-deck').waitFor(); await idle(frame); await badge('online preparation');
    await enter('online GO', frame.getByTestId('online-go'), false);
    await rightReturn('online return', frame.getByTestId('back-workbench'), frame.getByTestId('online-go'));
    await enter('online continue', frame.getByTestId('online-go'), false);
    await rightReturn('online repeated return', frame.getByTestId('back-workbench'), frame.getByTestId('online-go'));
    const student = frame.locator('[data-testid="online-own-deck"] .candidate-card:not([hidden])').first();
    await idle(frame); await pointer(frame, student); await frame.getByTestId('online-materials-dialog').waitFor();
    await frame.waitForFunction(() => document.querySelector('[data-testid="online-materials-dialog"]')?.dataset.motionState === 'open'); await badge('online student reader');
    await frame.getByTestId('online-materials-close').click(); await frame.getByTestId('online-materials-dialog').waitFor({ state: 'detached' });
    await cardReturn('online classroom to workspace', frame.getByTestId('online-back-list'), frame.getByTestId('pilot-class-list'));
    await frame.getByTestId('pilot-candidates').click(); await frame.getByTestId('pilot-candidate-names').fill('蓝07、红03、绿12'); await frame.getByTestId('pilot-candidate-save').click();
    await frame.getByTestId('pilot-candidate-editor').waitFor({ state: 'detached' });
    await frame.getByTestId('pilot-create-local').click(); await frame.getByTestId('pilot-local-title').fill('虚构UI动效验证课堂'); await frame.getByTestId('pilot-local-save').click();
    await frame.getByTestId('pilot-local-workspace').waitFor(); await idle(frame); localClassId = new URL(frame.url()).pathname.split('/').at(-1);
    const candidate = frame.getByTestId('workbench').locator('.candidate-card:not([hidden])').first();
    if (await candidate.getAttribute('aria-checked') !== 'true') { await pointer(frame, candidate); await idle(frame); }
    await badge('local preparation');
    await enter('local GO', frame.getByTestId('workbench').locator('[data-action="go"]'), 'start');
    await rightReturn('local return', frame.getByTestId('back-workbench'), frame.getByTestId('workbench').locator('[data-action="continue"]'));
    await badge('local review'); await enter('local continue', frame.getByTestId('workbench').locator('[data-action="continue"]'), 'continue');
    await rightReturn('local repeated return', frame.getByTestId('back-workbench'), frame.getByTestId('workbench').locator('[data-action="continue"]'));
    await rightReturn('local classroom to workspace', frame.getByTestId('pilot-local-back'), frame.getByTestId('pilot-class-list'));
    await badge('restored workbench');
    // Make one independent notification classroom without altering the original
    // classroom's closing state. Subsequent invite/accept/close/complete is UI.
    const workspace = online.workspace(account), roster = workspace.rosters[0], start = Date.now() - 300000;
    const created = online.execute(account, { operationId: randomUUID(), expectedRevision: workspace.revision, command: 'createClass', payload: {
      title: '虚构消息状态验证课堂', rosterId: roster.id, studentIds: roster.students.slice(0, 2).map(s => s.id), visibility: 'private',
      indicatorIds: [workspace.indicators[0].id], plannedStartAt: new Date(start).toISOString(), plannedEndAt: new Date(start + 3600000).toISOString() } });
    notificationClassId = created.result.id;
    await adminFrame.goto(origin + '/app/classes/' + notificationClassId + '/manage'); await adminFrame.getByTestId('online-invite').click();
    await adminFrame.getByTestId('online-invite-member').selectOption(peer); await adminFrame.getByTestId('online-dialog-save').click(); await adminFrame.getByTestId('pilot-dialog').waitFor({ state: 'detached' });
    await frame.getByTestId('online-refresh-home').click(); await idle(frame); await badge('new pending invitation');
    await pointer(frame, await messages(frame)); const invitation = frame.getByTestId('pilot-messages').locator('article').filter({ hasText: '虚构消息状态验证课堂' });
    await invitation.getByRole('button', { name: '接受并加入', exact: true }).click(); await invitation.waitFor({ state: 'detached' });
    await frame.getByTestId('pilot-messages').locator('.online-back').first().click(); await frame.getByTestId('pilot-messages').waitFor({ state: 'detached' }); await badge('accepted invitation clears its count');
    // A not-started member cannot complete an observation. Seed a legitimate
    // unfinished assignment through the existing domain commands before close.
    online.execute(account, { operationId: randomUUID(), expectedRevision: online.workspace(account).revision, command: 'claimStudents',
      payload: { classId: notificationClassId, studentIds: [roster.students[0].id], memberId: peer } });
    online.execute(peer, { operationId: randomUUID(), expectedRevision: online.workspace(peer).revision, command: 'observationAction',
      payload: { classId: notificationClassId, action: 'start' } });
    await adminFrame.goto(origin + '/app/classes/' + notificationClassId + '/manage'); await adminFrame.getByTestId('online-close-class').waitFor();
    const closeClass = adminFrame.getByTestId('online-close-class');
    if (await closeClass.count()) await closeClass.click();
    else await adminFrame.getByRole('button', { name: '结束课堂', exact: true }).click();
    for (let step = 0; step < 3; step++) await adminFrame.getByTestId('online-dialog-save').click();
    await adminFrame.getByTestId('pilot-dialog').waitFor({ state: 'detached' }); await frame.getByTestId('online-refresh-home').click(); await idle(frame); await badge('closed unfinished classroom notification');
    await frame.getByTestId('online-card-' + notificationClassId).click(); await frame.getByRole('button', { name: '完成自己的观察', exact: true }).click();
    await frame.getByTestId('online-dialog-save').click(); await frame.getByTestId('pilot-dialog').waitFor({ state: 'detached' }); await badge('personal completion clears the closed-class count');
    await frame.getByTestId('online-back-list').click(); await frame.getByTestId('online-card-' + classroom.id).click(); await frame.getByTestId('online-section-handoff').click(); await frame.getByTestId('online-handoff-stage').waitFor();
    for (const handoff of online.classDetails(peer, classroom.id).classroom.handoffs.filter(h => h.status === 'pending' && h.toMemberId === peer)) {
      await frame.getByTestId('online-handoff-decline-' + handoff.id).click(); await frame.getByTestId('online-handoff-card-' + handoff.id).waitFor({ state: 'detached' });
    }
    await badge('processed incoming handoffs clear the remaining badge');
    record('all fictional pending notifications have been explicitly handled', expectedPending() === 0);
    await frame.getByTestId('online-section-observe').click(); await frame.getByTestId('online-own-deck').waitFor(); await idle(frame);
    await dialogLifecycle();
    const microphone = await frame.evaluate(() => ({ calls: window.__uiMotionProbe.gumCalls, samples: window.__uiMotionProbe.recorders.map(row => ({ duration: row.stop === null ? null : row.stop - row.start, active: row.recorder.state !== 'inactive' })) }));
    record('real microphone self-checks remain complete and no observation recording is started', microphone.calls >= 4 && microphone.samples.length >= 4 && microphone.samples.every(row => !row.active && row.duration >= 900), microphone);
    record('the isolated motion journey issues no paid or foreign request and has no browser error', errors.length === 0 && requests.every(row => row.sameOrigin)
      && !requests.some(row => row.method === 'POST' && /\/api\/v1\/asr\/jobs(?:\/|$)|\/classification(?:\/|$)|\/(?:guidance|followup)\/(?:generate|request)(?:\/|$)/.test(row.path)), { errors });
    await page.screenshot({ path: resolve(directory, 'observer-final.png') });
    await writeFile(resolve(directory, 'report.json'), JSON.stringify({ passed: true, checks, requests, microphone, localClassId, notificationClassId,
      samples: await frame.evaluate(() => window.__uiMotionProbe.rows), pointerClicks: await frame.evaluate(() => window.__uiMotionProbe.pointerClicks), boundary: 'Actual Nuxt/Vue, native Chrome rAF and real pointer in fictional loopback HTTPS/SQLite and isolated browser IndexedDB. Online checks delay sending one genuine readonly recovery request and then continue it unchanged, without fetching or replacing the response. Local checks hold delivery of a genuine synthetic microphone stream. Established one-second native preparation remains; online observation now prepares automatically without an extra click. One independent notification classroom and its legitimate assigned/started domain state are direct-store fixture setup; invitation and personal completion are real UI. No held recording, paid provider, real device, production activation or user acceptance.' }, null, 2));
    return { checks, evidence: directory };
  } catch (failure) {
    await writeFile(resolve(directory, 'report.json'), JSON.stringify({ passed: false, checks, requests, errors, localClassId, notificationClassId,
      samples: await frame.evaluate(() => window.__uiMotionProbe?.rows ?? []).catch(() => []), pointerClicks: await frame.evaluate(() => window.__uiMotionProbe?.pointerClicks ?? []).catch(() => []), error: failure instanceof Error ? failure.message : String(failure) }, null, 2)); throw failure;
  } finally {
    delayedRead?.release(); delayedRead = null; await page.unroute('**/api/online/classes/' + classroom.id, interceptRead);
    page.off('request', onRequest); page.off('pageerror', onError);
    await frame.evaluate(() => { const p = window.__uiMotionProbe; if (!p) return; p.running = false; p.gate = false; p.releases.splice(0).forEach(done => done()); navigator.mediaDevices.getUserMedia = p.nativeGum; MediaRecorder.prototype.start = p.nativeStart; document.removeEventListener('click', p.onClick, true); document.removeEventListener('keydown', p.onClick, true); }).catch(() => {});
  }
}
