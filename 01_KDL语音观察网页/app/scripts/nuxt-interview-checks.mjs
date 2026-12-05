import assert from 'node:assert/strict';
import { fetchFixtureRoute } from './fixture-route-fetch.mjs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

function installInterviewProbe() {
  if (window.__nuxtInterviewProbe) return;
  const nativeGum = navigator.mediaDevices.getUserMedia, nativeStart = MediaRecorder.prototype.start;
  const probe = { nativeGum, nativeStart, gumCalls: 0, streams: [], recorders: [], playEvents: 0, pauseEvents: 0, enabled: true };
  window.__nuxtInterviewProbe = probe;
  document.addEventListener('play', () => { if (probe.enabled) probe.playEvents++; }, true);
  document.addEventListener('pause', () => { if (probe.enabled) probe.pauseEvents++; }, true);
  navigator.mediaDevices.getUserMedia = function (...args) {
    if (probe.enabled) probe.gumCalls++;
    return Reflect.apply(nativeGum, this, args).then(stream => { if (probe.enabled) probe.streams.push(stream); return stream; });
  };
  MediaRecorder.prototype.start = function (...args) {
    if (probe.enabled) {
      const row = { encoder: this, chunks: [], startedAt: performance.now(), stoppedAt: null }; probe.recorders.push(row);
      this.addEventListener('dataavailable', event => { if (event.data?.size) row.chunks.push(event.data); });
      this.addEventListener('stop', () => { row.stoppedAt = performance.now(); }, { once: true });
    }
    return Reflect.apply(nativeStart, this, args);
  };
}

/** Fresh readonly IDB probe. No runtime imports, writes, new databases or task dispatch. */
async function readInterviews({ classId, interviewId, decode = false }) {
  const known = (await indexedDB.databases()).find(row => row.name === 'kdl-interviews-v1');
  if (!known) return [];
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open(known.name, known.version);
    req.onupgradeneeded = () => req.transaction.abort(); req.onerror = () => reject(req.error); req.onsuccess = () => resolve(req.result);
  });
  let values;
  try { values = await new Promise((resolve, reject) => {
    const tx = db.transaction(['sessions', 'chunks'], 'readonly'), sessions = tx.objectStore('sessions').getAll(), chunks = tx.objectStore('chunks').getAll();
    tx.oncomplete = () => resolve({ sessions: sessions.result, chunks: chunks.result });
    tx.onerror = () => {}; tx.onabort = () => reject(Error('NUXT_INTERVIEW_READONLY_PROBE_ABORTED'));
  }); } finally { db.close(); }
  const hash = async blob => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return Promise.all(values.sessions.filter(row => row.classId === classId && (!interviewId || row.id === interviewId)).map(async session => {
    const chunks = values.chunks.filter(row => row.scope === session.scope && row.interviewId === session.id).sort((a, b) => a.sequence - b.sequence);
    const segments = await Promise.all(session.segments.map(async segment => {
      const selected = chunks.filter(row => row.segmentId === segment.id).sort((a, b) => a.segmentSequence - b.segmentSequence);
      const contiguous = selected.length === segment.chunkCount && selected.every((row, index) => row.segmentSequence === index + 1);
      const blob = new Blob(selected.map(row => row.blob), { type: selected[0]?.mimeType ?? segment.mimeType ?? 'audio/webm' });
      let decodedSeconds = null;
      if (decode && blob.size && segment.state === 'complete' && contiguous) {
        const audio = new OfflineAudioContext(1, 1, 48000); decodedSeconds = (await audio.decodeAudioData(await blob.arrayBuffer())).duration;
      }
      return { id: segment.id, state: segment.state, startMs: segment.startMs, endMs: segment.endMs, chunkCount: selected.length, expectedChunkCount: segment.chunkCount,
        tailMayBeMissing: segment.tailMayBeMissing ?? false, contiguous, byteLength: blob.size, mimeType: blob.type, sha256: await hash(blob), decodedSeconds };
    }));
    const binary = await Promise.all(chunks.map(async ({ blob, scope, ...chunk }) => ({ ...chunk, actualByteLength: blob.size, actualSha256: await hash(blob) })));
    return { session, chunks: binary, segments };
  }));
}
const settled = frame => frame.waitForFunction(() => document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity)
  .every(animation => animation.playState !== 'running'));
async function waitLocalReviewDeck(frame) {
  // Route motion paints inert copies retaining CSS classes, but strips test IDs.
  // Wait for the actual workbench to be revealed and interactive after cleanup.
  await frame.waitForFunction(() => {
    const workbench = document.querySelector('[data-testid="workbench"].pilot-local-workbench.active[data-view="workbench"]');
    return workbench instanceof HTMLElement && !workbench.closest('[inert]') && workbench.getClientRects().length > 0
      && getComputedStyle(workbench).visibility === 'visible' && !document.querySelector('[data-kdl-page-transition]')
      && workbench.querySelectorAll('.vue-review-deck').length === 1;
  });
  await frame.getByTestId('workbench').locator('.vue-review-deck').waitFor({ state: 'visible' });
  await settled(frame);
}
async function cardClick(frame, card) {
  const point = await card.evaluate(node => {
    const box = node.getBoundingClientRect();
    for (let row = 0; row < 15; row++) for (let col = 0; col < 11; col++) {
      const x = box.left + box.width * (col + .5) / 11, y = box.top + box.height * (row + .5) / 15;
      if (x >= 0 && y >= 0 && x < innerWidth && y < innerHeight && document.elementFromPoint(x, y)?.closest('button') === node) return { x, y };
    }
    return null;
  });
  assert.ok(point, 'NUXT_INTERVIEW_EXPOSED_CARD_REQUIRED'); await frame.page().mouse.click(point.x, point.y); await settled(frame);
}
async function createLocal(frame, title) {
  const origin = new URL(frame.url()).origin;
  await frame.goto(origin + '/app/?compatibility=1'); await frame.getByTestId('pilot-class-list').waitFor();
  await frame.waitForFunction(() => { const button = document.querySelector('[data-testid="pilot-create-local"]'); return button instanceof HTMLButtonElement && !button.disabled; });
  await frame.getByTestId('pilot-create-local').click(); await frame.getByTestId('pilot-local-title').fill(title); await frame.getByTestId('pilot-local-save').click();
  await frame.getByTestId('pilot-local-workspace').waitFor(); await settled(frame);
  const classId = new URL(frame.url()).pathname.split('/').at(-1); assert.ok(classId);
  const card = frame.locator('.pilot-local-workbench .candidate-card:not([hidden])').first(); await card.waitFor();
  if (await card.getAttribute('aria-checked') !== 'true') await cardClick(frame, card);
  await frame.locator('.pilot-local-workbench [data-action="go"]').click(); await frame.getByTestId('fusion-workspace').waitFor(); await settled(frame);
  return classId;
}
async function openInterview(frame) {
  const local = frame.getByTestId('guidance-interview');
  const prefix = await local.isVisible().catch(() => false) ? 'guidance' : 'online-guidance';
  await frame.getByTestId(prefix + '-interview').click();
  await frame.getByTestId('interview-dialog').waitFor();
  if(await frame.locator('.simple-interview-page').count()){
    await frame.waitForFunction(()=>!!document.querySelector('[data-testid="interview-dialog"]')?.dataset.interviewId);
    await settled(frame);
    const id=await frame.getByTestId('interview-dialog').getAttribute('data-interview-id');
    if(await frame.getByTestId('interview-session-'+id).count())await frame.getByTestId('interview-session-'+id).click();
    await frame.getByTestId('interview-recorder').waitFor();await settled(frame);return id;
  }
  const options=frame.getByTestId('interview-options');
  if(await options.count())await options.click();
  await frame.waitForFunction(() => {
    const select = document.querySelector('[data-testid="interview-sessions"]'); return select instanceof HTMLSelectElement && !!select.value && !select.disabled;
  });
  assert.equal(await frame.getByTestId('interview-dialog').getAttribute('role'), 'dialog');
  await settled(frame);
  const id=await frame.getByTestId('interview-sessions').inputValue();
  if(await options.count()){await frame.page().keyboard.press('Escape');await frame.getByTestId('interview-options-menu').waitFor({state:'detached'});}
  return id;
}
async function waitPhase(frame, phase) {
  await frame.waitForFunction(expected => document.querySelector('[data-testid="interview-dialog"]')?.dataset.recordingPhase === expected, phase);
}
async function nativeAudioClick(frame, audio) {
  const box = await audio.boundingBox(); assert.ok(box && box.height > 10 && box.width > 80, 'NUXT_INTERVIEW_NATIVE_AUDIO_CONTROL_REQUIRED');
  await frame.page().mouse.click(box.x + 28, box.y + box.height / 2);
}
const counts = requests => ({
  audioUploads: requests.filter(row => row.path === '/api/online/interviews/audio' && row.method === 'PUT').length,
  creates: requests.filter(row => row.action === 'create').length,
  begins: requests.filter(row => row.command === 'beginCapture').length,
  derived: requests.filter(row => ['classify', 'followup'].includes(row.action)).length,
});
export {installInterviewProbe,createLocal,openInterview,waitPhase,waitLocalReviewDeck,settled};

/** Actual built Nuxt UI and gateway, native synthetic media and readonly probes.
 * Each source write and command originates in the real application UI. */
export async function runNuxtInterviewChecks({ frame, adminFrame, output, check, fixture }) {
  const origin = new URL(frame.url()).origin, page = frame.page(), context = page.context();
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname));
  assert.equal(new URL(adminFrame.url()).origin, origin); assert.ok(fixture?.classroom?.id && fixture.interviews && fixture.peer);
  const directory = resolve(output, 'nuxt-interview'); await mkdir(directory, { recursive: true });
  const checks = [], requests = [], errors = [], external = [], dropped = [];
  let localClassId = '', localInterviewId = '', onlineInterviewId = '', duplicate, loseReceipts, beforeOnlineRecovery, localSource, onlineSource, saveFailure;
  const verify = (name, passed, detail) => { checks.push({ name, passed: !!passed, ...(detail === undefined ? {} : { detail }) }); check('Nuxt interview: ' + name, passed); assert.ok(passed, name); };
  const onError = error => errors.push(error.message);
  const onRequest = request => {
    const url = new URL(request.url());
    if (url.origin !== origin && !['blob:', 'data:'].includes(url.protocol)) { external.push(url.origin + url.pathname); return; }
    if (!url.pathname.startsWith('/api/')) return;
    const row = { method: request.method(), path: url.pathname };
    if (request.method() === 'POST' && ['/api/online/commands', '/api/online/interviews'].includes(url.pathname)) {
      try { const value = request.postDataJSON(); Object.assign(row, { action: value.action, command: value.command, operationId: value.operationId,
        interviewId: value.payload?.interviewId, state: value.payload?.state }); } catch {}
    }
    if (url.pathname === '/api/online/interviews/audio') Object.assign(row, { interviewId: url.searchParams.get('interviewId'), chunkId: url.searchParams.get('chunkId') });
    requests.push(row);
  };
  page.on('pageerror', onError); page.on('request', onRequest);
  const read = async (classId, interviewId, decode = false) => (await frame.evaluate(readInterviews, { classId, interviewId, decode }))[0] ?? null;
  async function waitSource(classId, interviewId, predicate) {
    const deadline = Date.now() + 25000;
    do { const result = await read(classId, interviewId); if (result && predicate(result)) return result; await frame.waitForTimeout(40); } while (Date.now() < deadline);
    throw Error('NUXT_INTERVIEW_DURABLE_CONDITION_TIMEOUT');
  }
  async function vueOwner() { verify('one shared Vue capture component owns this interview surface', await frame.locator('[data-testid="interview-recorder"][data-interview-capture-owner="vue"]').count() === 1); }
  async function screenshot(name) { await page.screenshot({ path: resolve(directory, name + '.png') }); }
  try {
    await page.setViewportSize({ width: 390, height: 844 }); await page.addInitScript(installInterviewProbe); await frame.evaluate(installInterviewProbe);
    const configuration = await frame.evaluate(async () => (await fetch('/api/fusion/config', { credentials: 'same-origin' })).json());
    verify('the real Nuxt gateway uses fictional data and no model route', configuration.dataClass === 'fictional' && configuration.modelRoute === 'disabled');
    await frame.goto(origin + '/app/?compatibility=1'); await frame.getByTestId('pilot-class-list').waitFor();
    await frame.getByTestId('pilot-candidates').click(); await frame.getByTestId('pilot-candidate-names').fill('蓝07、红03、绿12');
    await frame.getByTestId('pilot-candidate-save').click(); await frame.getByTestId('pilot-candidate-editor').waitFor({ state: 'detached' });
    localClassId = await createLocal(frame, 'Nuxt第2D批访谈与设备占用');
    const record = frame.getByTestId('record-button');
    await frame.waitForFunction(() => document.querySelector('[data-testid="record-button"]')?.textContent.includes('按住'));
    const warmed = await frame.evaluate(() => ({ gumCalls: window.__nuxtInterviewProbe.gumCalls, streams: window.__nuxtInterviewProbe.streams.length,
      live: window.__nuxtInterviewProbe.streams.flatMap(stream => stream.getTracks()).filter(track => track.readyState === 'live').length }));
    verify('entering observation automatically prepares one idle warm microphone', warmed.gumCalls > 0 && warmed.live > 0);
    const stageButton=frame.getByTestId('guidance-phase');
    await stageButton.click(); await frame.getByRole('dialog',{name:'课堂阶段'}).locator('[data-phase="P1"]').click();
    await frame.getByRole('dialog',{name:'课堂阶段'}).waitFor({state:'detached'});
    verify('the direct phase control retains the saved warm-up stage',await stageButton.getAttribute('data-current-phase')==='P1' && (await stageButton.textContent()).includes('讲解与热身'));
    verify('the observation header exposes one direct interview button',await frame.getByTestId('guidance-interview').isVisible() && await frame.locator('.observation-assistant').count()===0);
    await screenshot('warmup-direct-interview');
    localInterviewId = await openInterview(frame); await vueOwner();
    verify('opening an interview never automatically starts another microphone', await frame.evaluate(expected => window.__nuxtInterviewProbe.gumCalls === expected, warmed.gumCalls));
    await frame.getByRole('navigation',{name:'访谈助手'}).getByRole('button',{name:'提纲',exact:true}).click();
    await frame.getByTestId('interview-outline-section').click();
    await frame.getByTestId('interview-outline').fill('😀你先看到了谁？\n之后怎样配合传球？');await frame.getByTestId('interview-outline-save').click();
    await frame.getByTestId('interview-outline').waitFor({state:'detached'});
    const typedHeight=await frame.locator('.interview-side-chat').evaluate(node=>node.getBoundingClientRect().height);
    await frame.waitForFunction(()=>{const rows=[...document.querySelectorAll('.interview-side-chat .assistant-typewriter')];return rows.length===2&&rows.every(row=>row.querySelector('.assistant-text-display')?.textContent===row.querySelector('.assistant-text-measure')?.textContent);});
    verify('outline typing preserves complete Unicode text and reserves stable paragraph space',await frame.locator('.interview-side-chat .assistant-text-display').allTextContents().then(rows=>rows.join('\n')==='😀你先看到了谁？\n之后怎样配合传球？')
      && Math.abs(await frame.locator('.interview-side-chat').evaluate(node=>node.getBoundingClientRect().height)-typedHeight)<1);
    await frame.getByRole('navigation',{name:'访谈助手'}).getByRole('button',{name:'追问',exact:true}).click();
    await frame.waitForFunction(()=>{const row=document.querySelector('[data-testid="interview-followup-question"] .assistant-typewriter');return !!row?.querySelector('.assistant-text-measure')?.textContent&&row.querySelector('.assistant-text-display')?.textContent===row.querySelector('.assistant-text-measure')?.textContent;});
    verify('follow-up typing exposes its complete current text without invented model output',await frame.getByTestId('interview-followup-question').evaluate(row=>row.querySelector('.assistant-text-display')?.textContent===row.querySelector('.assistant-text-accessible')?.textContent));
    await frame.getByTestId('interview-start').click(); await waitPhase(frame, 'recording');
    verify('active interview shows listening figure and explicit segmented-transcription state',await frame.getByTestId('interview-dialog').locator('.interview-listening-stage>.kdl-assistant-figure').getAttribute('data-action')==='listen'
      && await frame.getByTestId('interview-live-transcript').textContent().then(text=>text.includes('正在听，文字按录音分段更新')));
    await page.emulateMedia({reducedMotion:'reduce'});await frame.getByRole('navigation',{name:'访谈助手'}).getByRole('button',{name:'提纲',exact:true}).click();
    verify('reduced-motion listening is still visible and outline text is complete immediately',await frame.getByTestId('interview-dialog').evaluate(dialog=>[...dialog.querySelectorAll('.kdl-assistant-figure *')].every(node=>getComputedStyle(node).animationName==='none')
      && dialog.querySelector('.kdl-assistant-figure')?.getAttribute('data-playing')==='false'&&dialog.querySelector('.kdl-assistant-figure')?.getAttribute('data-motion')==='listen'
      && dialog.querySelector('.assistant-sprite')?.complete&&dialog.querySelector('.assistant-sprite')?.naturalWidth===192
      &&[...dialog.querySelectorAll('.interview-side-chat .assistant-typewriter')].every(row=>row.querySelector('.assistant-text-display').textContent===row.querySelector('.assistant-text-measure').textContent)));
    await page.setViewportSize({width:320,height:568});
    const shortLayout=await frame.getByTestId('interview-dialog').evaluate(dialog=>{const box=dialog.getBoundingClientRect(),nodes=['.interview-controls','.interview-side-tabs','.interview-side-chat'].map(selector=>dialog.querySelector(selector).getBoundingClientRect());return {pageFits:document.documentElement.scrollHeight<=innerHeight+1&&document.documentElement.scrollWidth<=innerWidth+1,dialogFits:box.left>=-1&&box.right<=innerWidth+1&&box.top>=-1&&box.bottom<=innerHeight+1,reachable:nodes.every(row=>row.width>0&&row.height>0&&row.left>=-1&&row.right<=innerWidth+1&&row.top>=-1&&row.bottom<=innerHeight+1),boxes:nodes.map(row=>row.toJSON())};});
    verify('short-screen listening controls and side outline remain reachable at 320 by 568',shortLayout.pageFits&&shortLayout.dialogFits&&shortLayout.reachable,shortLayout);
    await screenshot('local-listening-short-320');await frame.getByTestId('interview-outline-section').scrollIntoViewIfNeeded();
    const outlineReachable=await frame.getByTestId('interview-outline-section').evaluate(button=>{const box=button.getBoundingClientRect(),container=button.closest('.interview-side-chat').getBoundingClientRect();return box.top>=container.top-1&&box.bottom<=container.bottom+1&&box.left>=container.left-1&&box.right<=container.right+1&&document.documentElement.scrollHeight<=innerHeight+1;});
    await screenshot('local-outline-short-reachable-320');await frame.getByTestId('interview-outline-section').click();await frame.getByTestId('interview-outline').waitFor();
    verify('short-screen outline action is fully reachable by its own content scroll and keeps live recording',outlineReachable
      && await frame.getByTestId('interview-outline').inputValue()==='😀你先看到了谁？\n之后怎样配合传球？'
      && (await read(localClassId,localInterviewId)).session.status==='recording');
    await frame.getByTestId('interview-dialog').locator('form').getByRole('button',{name:'取消',exact:true}).click();
    await page.setViewportSize({width:390,height:844});await page.emulateMedia({reducedMotion:'no-preference'});
    await waitSource(localClassId, localInterviewId, value => value.session.chunkCount >= 2);
    verify('an explicit interview click hands over the idle short-observation source', await frame.evaluate(expected => {
      const probe = window.__nuxtInterviewProbe; return probe.gumCalls === expected + 1 && probe.streams[0].getTracks().every(track => track.readyState === 'ended')
        && probe.recorders.filter(row => row.encoder.state === 'recording').length === 1;
    }, warmed.gumCalls));
    await frame.getByTestId('interview-task-words').click(); await frame.getByTestId('interview-task-questions').click();
    verify('switching questions and words keeps the same interview recording', (await read(localClassId, localInterviewId)).session.status === 'recording'
      && await frame.getByTestId('interview-sessions').inputValue() === localInterviewId);

    // A different classroom avoids mistaking the short-observation session lock
    // for a working cross-scene, cross-tab media lock.
    duplicate = await context.newPage(); duplicate.on('pageerror', onError); duplicate.on('request', onRequest); await duplicate.addInitScript(installInterviewProbe);
    await duplicate.goto(origin + '/app/?compatibility=1');
    const duplicateClassId = await createLocal(duplicate.mainFrame(), 'Nuxt第2D批另一标签设备争用');
    await duplicate.waitForFunction(() => document.body.innerText.includes('设备') || document.body.innerText.includes('正在使用'));
    verify('another real tab and classroom cannot acquire the recording device', duplicateClassId !== localClassId
      && await duplicate.evaluate(() => window.__nuxtInterviewProbe.gumCalls === 0 && window.__nuxtInterviewProbe.recorders.length === 0));
    await duplicate.close(); duplicate = null;
    await frame.getByTestId('interview-pause').click(); await waitPhase(frame, 'paused');
    const paused = await read(localClassId, localInterviewId, true);
    verify('pause commits a complete independently decoded encoder segment', paused.session.segments.length === 1 && paused.segments[0].state === 'complete'
      && paused.segments[0].contiguous && paused.segments[0].decodedSeconds > 0 && paused.chunks.every(chunk => chunk.byteLength === chunk.actualByteLength && chunk.sha256 === chunk.actualSha256));
    await frame.getByTestId('interview-task-audio').click();
    const audio = frame.getByTestId('interview-recordings').locator('audio').first(); await audio.waitFor();
    await audio.evaluate(node => { node.currentTime = 0; }); await nativeAudioClick(frame, audio);
    await frame.waitForFunction(() => { const audio = document.querySelector('[data-testid="interview-recordings"] audio'); return audio && !audio.paused; });
    const beforeBlockedResume = await frame.evaluate(() => window.__nuxtInterviewProbe.gumCalls);
    await frame.getByTestId('interview-resume').click();
    await frame.waitForFunction(() => /MEDIA_OWNED|设备|占用/.test(document.querySelector('[data-testid="interview-recorder"]')?.textContent ?? ''));
    verify('native audio controls hold ownership and block conflicting resume before opening the microphone', await frame.evaluate(expected => window.__nuxtInterviewProbe.gumCalls === expected, beforeBlockedResume)
      && (await read(localClassId, localInterviewId)).session.segments.length === 1);
    await audio.evaluate(node => node.pause()); await frame.waitForTimeout(50);
    await frame.getByTestId('interview-resume').click(); await waitPhase(frame, 'recording');
    await waitSource(localClassId, localInterviewId, value => value.session.segments.length === 2 && value.session.segments[1].chunkCount >= 1);
    verify('ending playback permits explicit resume in one session and a new segment', await frame.getByTestId('interview-sessions').inputValue() === localInterviewId);
    const playbackAttempts = await frame.evaluate(() => window.__nuxtInterviewProbe.playEvents);
    await nativeAudioClick(frame, audio);
    await frame.waitForFunction(previous => { const audio = document.querySelector('[data-testid="interview-recordings"] audio');
      return window.__nuxtInterviewProbe.playEvents > previous && audio && audio.paused; }, playbackAttempts);
    verify('native playback is rejected while the interview encoder owns the device', await frame.evaluate(() => window.__nuxtInterviewProbe.recorders.filter(row => row.encoder.state === 'recording').length === 1)
      && (await read(localClassId, localInterviewId)).session.status === 'recording');
    const beforeSaveFailure = await read(localClassId, localInterviewId);
    await frame.evaluate(() => {
      const originalAdd = IDBObjectStore.prototype.add, originalPut = IDBObjectStore.prototype.put;
      const fault = { originalAdd, originalPut, failed: [] }; window.__nuxtInterviewStorageFault = fault;
      // The production repository uses chunks.add; keep put guarded too without
      // changing session metadata, other stores, or any database/schema values.
      for (const [method, original] of [['add', originalAdd], ['put', originalPut]]) IDBObjectStore.prototype[method] = function (...args) {
        if (this.name === 'chunks') { fault.failed.push(structuredClone(args[0])); throw new DOMException('Fictional interview quota fault', 'QuotaExceededError'); }
        return Reflect.apply(original, this, args);
      };
    });
    await frame.getByTestId('interview-stop').click(); await waitPhase(frame, 'save_failed');
    await frame.getByTestId('interview-export-pending').waitFor();
    verify('actual source-write failure keeps a stopped native encoder and a recoverable unsaved tail', await frame.evaluate(() => {
      const fault = window.__nuxtInterviewStorageFault, probe = window.__nuxtInterviewProbe;
      return fault.failed.length > 0 && probe.recorders.at(-1).encoder.state === 'inactive' && probe.streams.every(stream => stream.getTracks().every(track => track.readyState === 'ended'));
    }));
    saveFailure = { layouts: [] };
    for (const width of [320, 390, 430]) {
      await page.setViewportSize({ width, height: 844 }); await settled(frame);
      const layout = await frame.getByTestId('interview-dialog').evaluate(dialog => {
        const card = dialog.querySelector('[data-testid="interview-recorder"]'), controls = card.querySelector('.interview-controls');
        const dialogBox = dialog.getBoundingClientRect(), inside = node => {
          const box = node.getBoundingClientRect(); return box.width > 0 && box.height > 0 && box.left >= Math.max(0, dialogBox.left) - 1
            && box.right <= Math.min(innerWidth, dialogBox.right) + 1 && box.top >= Math.max(0, dialogBox.top) - 1 && box.bottom <= Math.min(innerHeight, dialogBox.bottom) + 1;
        };
        const buttons = [...controls.querySelectorAll('button')].filter(node => getComputedStyle(node).display !== 'none' && node.getBoundingClientRect().height > 0);
        const error = card.querySelector('[role="alert"]');
        return { width: innerWidth, wholePageFits: document.documentElement.scrollHeight <= innerHeight + 1 && document.documentElement.scrollWidth <= innerWidth + 1,
          dialogFits: dialogBox.left >= -1 && dialogBox.right <= innerWidth + 1 && dialogBox.top >= -1 && dialogBox.bottom <= innerHeight + 1,
          controlsFit: controls.scrollWidth <= controls.clientWidth + 1 && buttons.every(button => inside(button) && button.scrollWidth <= button.clientWidth + 1),
          errorFits: !!error?.textContent.trim() && inside(error) && error.scrollWidth <= error.clientWidth + 1 && error.scrollHeight <= error.clientHeight + 1,
          buttons: buttons.map(button => ({ id: button.dataset.testid, text: button.textContent.trim(), disabled: button.disabled, rectangle: button.getBoundingClientRect().toJSON() })),
          error: error?.textContent, cardRectangle: card.getBoundingClientRect().toJSON() };
      });
      saveFailure.layouts.push(layout);
      verify('real save-failed controls and complete error remain reachable in one screen at ' + width,
        layout.wholePageFits && layout.dialogFits && layout.controlsFit && layout.errorFits && layout.buttons.length === 4
        && ['interview-resume', 'interview-stop', 'interview-retry-save', 'interview-export-pending'].every(id => layout.buttons.some(button => button.id === id)), layout);
      await screenshot('local-save-failed-' + width);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    saveFailure.pending = await frame.evaluate(async () => {
      const fault = window.__nuxtInterviewStorageFault;
      IDBObjectStore.prototype.add = fault.originalAdd; IDBObjectStore.prototype.put = fault.originalPut;
      const sha = async blob => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))].map(value => value.toString(16).padStart(2, '0')).join('');
      const failed = await Promise.all(fault.failed.map(async ({ blob, ...chunk }) => ({ ...chunk, actualSha256: await sha(blob), actualByteLength: blob.size })));
      const native = window.__nuxtInterviewProbe.recorders.at(-1), source = new Blob(native.chunks);
      delete window.__nuxtInterviewStorageFault;
      return { failed, native: { sha256: await sha(source), byteLength: source.size, chunks: native.chunks.length } };
    });
    await frame.getByTestId('interview-retry-save').click(); await waitPhase(frame, 'stopped');
    localSource = await read(localClassId, localInterviewId, true);
    verify('explicit save retry preserves the original session segment IDs sequences and exact native tail bytes', localSource.session.id === localInterviewId
      && JSON.stringify(localSource.session.segments.map(segment => segment.id)) === JSON.stringify(beforeSaveFailure.session.segments.map(segment => segment.id))
      && beforeSaveFailure.chunks.every(chunk => localSource.chunks.some(saved => JSON.stringify(saved) === JSON.stringify(chunk)))
      && localSource.chunks.every((chunk, index) => chunk.sequence === index + 1)
      && saveFailure.pending.failed.every(chunk => localSource.chunks.some(saved => saved.id === chunk.id && saved.sequence === chunk.sequence
        && saved.segmentSequence === chunk.segmentSequence && saved.sha256 === chunk.sha256 && saved.actualSha256 === chunk.actualSha256 && saved.actualByteLength === chunk.actualByteLength))
      && localSource.segments.at(-1).sha256 === saveFailure.pending.native.sha256 && localSource.segments.at(-1).byteLength === saveFailure.pending.native.byteLength);
    verify('stop preserves two complete separately decoded segments with continuous capture time', localSource.segments.length === 2
      && localSource.segments.every(segment => segment.state === 'complete' && segment.contiguous && segment.decodedSeconds > 0)
      && localSource.segments[1].startMs === localSource.segments[0].endMs && localSource.session.chunkCount === localSource.chunks.length);
    await frame.getByTestId('interview-task-words').click(); await frame.getByTestId('interview-add-turn').click();
    const firstText = '😀虚构人工原话：我先看同伴，再传球。', revised = '😀虚构人工修订：我观察同伴位置后传球。';
    await frame.getByTestId('interview-turn-text').fill(firstText); await frame.getByTestId('interview-turn-save').click(); await frame.getByTestId('interview-turn-text').waitFor({ state: 'detached' });
    const turn = (await read(localClassId, localInterviewId)).session.document.turns[0];
    await frame.getByTestId('interview-revise-' + turn.id).click(); await frame.getByTestId('interview-revise-text').fill(revised);
    await frame.getByTestId('interview-revise-save').click(); await frame.getByTestId('interview-revise-text').waitFor({ state: 'detached' });
    const edited = await read(localClassId, localInterviewId, true), savedTurn = edited.session.document.turns[0];
    verify('explicit manual revisions preserve immutable first words and source history', savedTurn.manualOriginal.text === firstText && savedTurn.firstFinal === null
      && savedTurn.effectiveText === revised && savedTurn.history.some(history => history.type === 'text' && history.source?.text === firstText));
    verify('editing text preserves every original chunk hash and encoder segment', JSON.stringify(edited.chunks) === JSON.stringify(localSource.chunks)
      && JSON.stringify(edited.segments) === JSON.stringify(localSource.segments));
    localSource = edited; await screenshot('local-stopped-originals');
    await page.reload(); await waitLocalReviewDeck(frame);
    verify('real reload never automatically opens a recording device', await frame.evaluate(() => window.__nuxtInterviewProbe.gumCalls === 0 && window.__nuxtInterviewProbe.recorders.length === 0));
    await frame.locator('.pilot-local-workbench [data-action="continue"]').click(); await frame.getByTestId('fusion-workspace').waitFor();
    await openInterview(frame); await waitPhase(frame, 'stopped');
    const restored = await read(localClassId, localInterviewId, true);
    verify('reopening preserves the same source segments bytes first words and revisions after reload', JSON.stringify(restored.chunks) === JSON.stringify(localSource.chunks)
      && JSON.stringify(restored.segments) === JSON.stringify(localSource.segments) && JSON.stringify(restored.session.document) === JSON.stringify(localSource.session.document));
    await screenshot('local-restored'); await frame.getByTestId('interview-close').click(); await frame.getByTestId('interview-dialog').waitFor({ state: 'detached' });
    await frame.getByTestId('back-workbench').click(); await waitLocalReviewDeck(frame); await frame.getByTestId('pilot-local-back').click(); await frame.getByTestId('pilot-class-list').waitFor();
    verify('local interview migration generates no upload or paid task', counts(requests).audioUploads === 0 && counts(requests).derived === 0
      && !requests.some(row => row.path.startsWith('/api/v1/asr/jobs') && row.method !== 'GET'));

    await frame.getByTestId('online-card-' + fixture.classroom.id).click(); await frame.getByTestId('online-own-deck').waitFor();
    await frame.getByTestId('online-go').click(); await frame.getByTestId('fusion-workspace').waitFor(); await settled(frame);
    onlineInterviewId = await openInterview(frame); await vueOwner();
    await frame.getByTestId('interview-start').click(); await waitPhase(frame, 'recording');
    await waitSource(fixture.classroom.id, onlineInterviewId, value => value.session.chunkCount >= 1);
    verify('online recording uses the existing capture lease and one persistent interview create', counts(requests).begins === 1 && counts(requests).creates === 1
      && requests.filter(row => row.command === 'beginCapture' || row.action === 'create').every(row => typeof row.operationId === 'string' && row.operationId.length > 0));
    loseReceipts = async route => {
      const request = route.request(), url = new URL(request.url());
      let action;
      if (request.method() === 'POST') { try { action = request.postDataJSON(); } catch {} }
      const audio = url.pathname === '/api/online/interviews/audio' && request.method() === 'PUT';
      const finalState = action?.action === 'setState' && action.payload?.interviewId === onlineInterviewId && action.payload?.state === 'completed';
      let lastChunk = false;
      if (audio && url.searchParams.get('interviewId') === onlineInterviewId && !dropped.some(row => row.kind === 'audio')) {
        const source = await read(fixture.classroom.id, onlineInterviewId);
        lastChunk = source.session.status === 'stopped' && source.chunks.at(-1)?.id === url.searchParams.get('chunkId');
      }
      if (lastChunk || finalState && dropped.some(row => row.kind === 'audio') && !dropped.some(row => row.kind === 'state')) {
        const response = await fetchFixtureRoute(route, origin, { ...await request.allHeaders(), origin, 'sec-fetch-site': 'same-origin' });
        assert.ok(response.ok(), 'NUXT_INTERVIEW_LOST_RECEIPT_MUST_FOLLOW_A_REAL_COMMIT');
        const value = await response.json(); assert.equal(value.schema, 'kdl.interview.v1'); assert.equal(value.interview?.id, onlineInterviewId);
        dropped.push({ kind: lastChunk ? 'audio' : 'state', status: response.status(), operationId: action?.operationId ?? null, chunkId: url.searchParams.get('chunkId') });
        await route.abort('failed');
      } else await route.continue();
    };
    await page.route('**/api/online/interviews**', loseReceipts);
    await frame.getByTestId('interview-stop').click(); await waitPhase(frame, 'stopped');
    await frame.waitForFunction(() => { const button = document.querySelector('[data-testid="interview-new"]'); return button instanceof HTMLButtonElement && !button.disabled; });
    const lostDeadline = Date.now() + 20000;
    while (dropped.length < 2 && Date.now() < lostDeadline) await frame.waitForTimeout(25);
    verify('the gateway commits original audio and completed-state command before their HTTP receipts are lost', dropped.length === 2 && dropped.every(row => row.status >= 200 && row.status < 300));
    const unknown = await read(fixture.classroom.id, onlineInterviewId), pending = Object.values(unknown.session.onlineSync.operations).filter(operation => !operation.done);
    verify('lost state receipt keeps its exact original durable operation body', pending.some(operation => operation.operationId === dropped.find(row => row.kind === 'state').operationId
      && operation.action === 'setState' && operation.payload.lastSequence === unknown.session.chunkCount));
    const remote = fixture.interviews.interview(fixture.peer, fixture.classroom.id, onlineInterviewId);
    verify('all remote original chunks are retained once despite lost responses', remote.chunks.length === unknown.chunks.length && remote.completeAudio === true
      && remote.chunks.every(chunk => chunk.audioReady && unknown.chunks.some(local => local.id === chunk.id && local.sha256 === chunk.sha256)));
    beforeOnlineRecovery = counts(requests); await page.unroute('**/api/online/interviews**', loseReceipts); loseReceipts = null;
    await page.reload(); await frame.getByTestId('online-own-deck').waitFor(); await settled(frame);
    verify('workbench reload has no microphone or encoder before observation entry', await frame.evaluate(() => window.__nuxtInterviewProbe.gumCalls === 0 && window.__nuxtInterviewProbe.recorders.length === 0));
    await frame.getByTestId('online-go').click(); await frame.getByTestId('fusion-workspace').waitFor();
    await frame.waitForFunction(() => document.querySelector('[data-testid="record-button"]')?.textContent.includes('按住'));
    const preparedAfterReload = await frame.evaluate(() => ({ gumCalls: window.__nuxtInterviewProbe.gumCalls,
      encoders: window.__nuxtInterviewProbe.recorders.length }));
    const restoredId = await openInterview(frame); await waitPhase(frame, 'stopped');
    await waitSource(fixture.classroom.id, onlineInterviewId, value => Object.values(value.session.onlineSync?.operations ?? {}).every(operation => operation.done));
    onlineSource = await read(fixture.classroom.id, onlineInterviewId, true);
    const recoveredMedia = await frame.evaluate(() => ({ gumCalls: window.__nuxtInterviewProbe.gumCalls,
      encoders: window.__nuxtInterviewProbe.recorders.length, activeEncoders: window.__nuxtInterviewProbe.recorders.filter(row => row.encoder.state !== 'inactive').length }));
    verify('refresh and reopen retain original chunks and segment hashes with no new microphone acquisition', restoredId === onlineInterviewId
      && JSON.stringify(onlineSource.chunks) === JSON.stringify(unknown.chunks) && recoveredMedia.gumCalls === preparedAfterReload.gumCalls
      && recoveredMedia.encoders === preparedAfterReload.encoders && recoveredMedia.activeEncoders === 0,
      { restoredId, onlineInterviewId, sourceUnchanged: JSON.stringify(onlineSource.chunks) === JSON.stringify(unknown.chunks), preparedAfterReload, recoveredMedia });
    const afterRecovery = counts(requests);
    verify('recovery performs no duplicate upload interview create capture reservation or paid derivation', JSON.stringify(afterRecovery) === JSON.stringify(beforeOnlineRecovery) && afterRecovery.derived === 0);
    const lostStateId = dropped.find(row => row.kind === 'state').operationId;
    const replay = requests.filter(row => row.action === 'setState' && row.operationId === lostStateId);
    verify('the uncertain completed-state command reuses its saved operation identity', replay.length >= 2 && new Set(replay.map(row => row.operationId)).size === 1);
    verify('all recovered online encoder segments independently decode and preserve verified source hashes', onlineSource.segments.every(segment => segment.state === 'complete' && segment.contiguous && segment.decodedSeconds > 0)
      && onlineSource.chunks.every(chunk => chunk.sha256 === chunk.actualSha256 && chunk.byteLength === chunk.actualByteLength));
    await screenshot('online-reconciled'); await frame.getByTestId('interview-close').click(); await frame.getByTestId('interview-dialog').waitFor({ state: 'detached' });
    await frame.getByTestId('back-workbench').click(); await frame.getByTestId('online-own-deck').waitFor();
    verify('the complete interview journey stays inside the fictional loopback fixture', errors.length === 0 && external.length === 0
      && !requests.some(row => /\/api\/v1\/asr\/jobs/.test(row.path) && row.method !== 'GET'));
    await writeFile(resolve(directory, 'report.json'), JSON.stringify({ passed: true, checks, localClassId, localInterviewId, onlineInterviewId, localSource, onlineSource,
      requests, dropped, saveFailure, beforeOnlineRecovery, afterOnlineRecovery: counts(requests), errors, external,
      boundary: 'Actual built Nuxt CSR and HTTPS gateway, native synthetic MediaRecorder and native browser decoder/IndexedDB/locks. UI-originated fictional operations only. No real person, provider, model, cloud, billing, mobile device or user acceptance.' }, null, 2));
    return { checks, evidence: directory, localClassId, localInterviewId, onlineInterviewId, requests };
  } catch (failure) {
    await writeFile(resolve(directory, 'report.json'), JSON.stringify({ passed: false, checks, localClassId, localInterviewId, onlineInterviewId, requests, dropped, saveFailure, errors, external,
      failure: failure instanceof Error ? failure.message : String(failure) }, null, 2)); throw failure;
  } finally {
    if (loseReceipts) await page.unroute('**/api/online/interviews**', loseReceipts).catch(() => {});
    await duplicate?.close().catch(() => {}); page.off('request', onRequest); page.off('pageerror', onError);
    await frame.evaluate(() => {
      const fault = window.__nuxtInterviewStorageFault;
      if (fault) { IDBObjectStore.prototype.add = fault.originalAdd; IDBObjectStore.prototype.put = fault.originalPut; delete window.__nuxtInterviewStorageFault; }
      const probe = window.__nuxtInterviewProbe; if (probe) probe.enabled = false;
    }).catch(() => {});
  }
}
