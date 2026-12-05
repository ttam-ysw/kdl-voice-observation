import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const idle = frame => frame.waitForFunction(() => document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity)
  .every(animation => animation.playState !== 'running') && [...document.querySelectorAll('.online-student-deck')].every(node => !node.dataset.motionState || node.dataset.motionState === 'idle'));
const firstText = '（Nuxt2A合成录音人工首文）蓝07先观察同伴位置后传球。这是明确人工输入的虚构说明，未调用转写。';
const probeFlag = 'kdl-fictional-nuxt2a-capture-probe';

function installCaptureProbe(onlyWhenArmed = false) {
  if (onlyWhenArmed && sessionStorage.getItem('kdl-fictional-nuxt2a-capture-probe') !== 'active') return;
  if (window.__nuxtCaptureCoreProbe) return;
  const nativeGum = navigator.mediaDevices.getUserMedia, nativeStart = MediaRecorder.prototype.start, nativePlay = HTMLMediaElement.prototype.play;
  const probe = { nativeGum, nativeStart, nativePlay, gumCalls: 0, acquisitions: [], recorders: [], playback: [], active: true };
  window.__nuxtCaptureCoreProbe = probe;
  navigator.mediaDevices.getUserMedia = function (...args) { if (probe.active) { probe.gumCalls++; probe.acquisitions.push({ at: performance.now(), path: location.pathname, phase: document.querySelector('[data-testid="recorder"]')?.dataset.phase, stack: new Error().stack }); } return Reflect.apply(nativeGum, this, args); };
  MediaRecorder.prototype.start = function (...args) {
    if (probe.active) {
      const row = { recorder: this, startedAt: performance.now(), stoppedAt: null, chunks: [] }; probe.recorders.push(row);
      this.addEventListener('dataavailable', event => { if (event.data?.size) row.chunks.push(event.data); });
      this.addEventListener('stop', () => { row.stoppedAt = performance.now(); }, { once: true });
    }
    return Reflect.apply(nativeStart, this, args);
  };
  HTMLMediaElement.prototype.play = function (...args) {
    const element = this, result = Reflect.apply(nativePlay, this, args);
    if (probe.active) Promise.resolve(result).then(() => probe.playback.push({ succeeded: true, duration: element.duration, type: element.tagName }),
      error => probe.playback.push({ succeeded: false, error: error.name }));
    return result;
  };
}

// Independent raw IndexedDB read, with one readonly transaction for the exact
// session and its bytes. It cannot create a missing database or source record.
async function readSource(classId) {
  const existing = (await indexedDB.databases()).find(row => row.name === 'kdl-observation-data-v1');
  if (!existing) return null;
  const db = await new Promise((done, reject) => { const request = indexedDB.open(existing.name, existing.version);
    request.onupgradeneeded = () => request.transaction.abort(); request.onsuccess = () => done(request.result); request.onerror = () => reject(request.error); });
  let result;
  try { result = await new Promise((done, reject) => {
    const tx = db.transaction(['sessions', 'bytes'], 'readonly'), envelope = tx.objectStore('sessions').get(classId), binary = tx.objectStore('bytes').index('sessionId').getAll(classId);
    tx.oncomplete = () => done({ envelope: envelope.result ?? null, binary: binary.result }); tx.onabort = () => reject(Error('NUXT_CAPTURE_RAW_READ_ABORTED')); tx.onerror = () => {};
  }); } finally { db.close(); }
  if (!result.envelope) return null;
  const sha = async bytes => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(v => v.toString(16).padStart(2, '0')).join('');
  const snapshot = result.envelope.snapshot;
  return { schemaVersion: snapshot.schemaVersion, sessionId: snapshot.session.sessionId, context: snapshot.observationContext,
    records: snapshot.records, assets: snapshot.audioAssets, activeCapture: snapshot.session.activeCapture, pendingCaptures: snapshot.session.pendingCaptures,
    binary: await Promise.all(result.binary.map(async row => ({ key: row.key, byteLength: row.bytes.byteLength, sha256: await sha(row.bytes), checksum: row.checksum.value }))) };
}
async function pointerCard(frame, card) {
  const point = await card.evaluate(node => {
    const box = node.getBoundingClientRect(), points = [[.5, .5]];
    for (let row = 0; row < 15; row++) for (let col = 0; col < 11; col++) points.push([(col + .5) / 11, (row + .5) / 15]);
    return points.map(([x, y]) => ({ x: box.left + box.width*x, y: box.top + box.height*y }))
      .find(({ x, y }) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight && document.elementFromPoint(x, y)?.closest('button') === node) ?? null;
  });
  assert.ok(point, 'NUXT_CAPTURE_EXPOSED_CARD_POINTER_REQUIRED'); await frame.page().mouse.click(point.x, point.y);
}

/** Actual Nuxt local capture journey. All official record/audio writes originate
 * in real UI microphone actions; evaluate only probes and reads persisted rows. */
export async function runNuxtCaptureCoreChecks({ frame, adminFrame, output, check }) {
  const origin = new URL(frame.url()).origin, page = frame.page();
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname)); assert.equal(new URL(adminFrame.url()).origin, origin);
  const directory = resolve(output, 'nuxt-capture-core'); await mkdir(directory, { recursive: true });
  const checks = [], requests = [], errors = []; let classId = '', saved, holding = false;
  const record = (name, passed, detail) => { checks.push({ name, passed: !!passed, ...(detail === undefined ? {} : { detail }) }); check('Nuxt capture core: ' + name, passed); assert.ok(passed, name); };
  const onRequest = request => { if (request.frame() === frame) { const url = new URL(request.url()); requests.push({ method: request.method(), path: url.pathname, sameOrigin: url.origin === origin }); } };
  const onError = error => errors.push(error.message); page.on('request', onRequest); page.on('pageerror', onError);
  try {
    await page.setViewportSize({ width: 390, height: 844 }); await frame.goto(origin + '/app/?compatibility=1'); await frame.getByTestId('pilot-class-list').waitFor();
    const configuration = await frame.evaluate(async () => { const response = await fetch('/api/fusion/config', { credentials: 'same-origin' }); if (!response.ok) throw Error('NUXT_CAPTURE_FICTIONAL_CONFIG_REQUIRED'); const value = await response.json(); return { dataClass: value.dataClass, modelRoute: value.modelRoute, automated: navigator.webdriver }; });
    record('uses a real automated fictional browser fixture with models disabled', configuration.dataClass === 'fictional' && configuration.modelRoute === 'disabled' && configuration.automated);
    await frame.evaluate(installCaptureProbe);
    await frame.getByTestId('pilot-candidates').click(); await frame.getByTestId('pilot-candidate-names').fill('蓝07、红03、绿12'); await frame.getByTestId('pilot-candidate-save').click(); await frame.getByTestId('pilot-candidate-editor').waitFor({ state: 'detached' });
    await frame.getByTestId('pilot-create-local').click(); await frame.getByTestId('pilot-local-title').fill('Nuxt第2A批真实合成采音'); await frame.getByTestId('pilot-local-save').click();
    await frame.getByTestId('pilot-local-workspace').waitFor(); await frame.locator('.pilot-local-workbench .candidate-card').first().waitFor(); await idle(frame);
    classId = new URL(frame.url()).pathname.split('/').at(-1); assert.ok(classId);
    record('new local preparation contains no source ledger before GO', await frame.evaluate(readSource, classId) === null);
    const selected = frame.locator('.pilot-local-workbench .candidate-card:not([hidden])').first();
    if (await selected.getAttribute('aria-checked') !== 'true') { await pointerCard(frame, selected); await idle(frame); }
    await frame.locator('.pilot-local-workbench [data-action="go"]').click(); await frame.getByTestId('fusion-workspace').waitFor(); await idle(frame);
    const recordButton = frame.getByTestId('record-button');
    await frame.waitForFunction(() => document.querySelector('[data-testid="record-button"]')?.textContent.includes('按住'));
    record('real microphone preparation completes without automatically creating a source record', await frame.evaluate(() => {
      const p = window.__nuxtCaptureCoreProbe; return p.gumCalls >= 1 && p.recorders.length >= 1 && p.recorders.every(row => row.stoppedAt !== null && row.recorder.state === 'inactive');
    }) && (await frame.evaluate(readSource, classId)).records.length === 0);
    const captureIndex = await frame.evaluate(() => window.__nuxtCaptureCoreProbe.recorders.length);
    const position = await recordButton.boundingBox(); assert.ok(position); await page.mouse.move(position.x + position.width/2, position.y + position.height/2); await page.mouse.down(); holding = true;
    await frame.waitForFunction(() => document.querySelector('[data-testid="record-button"]')?.getAttribute('aria-pressed') === 'true');
    await frame.waitForTimeout(1250); record('a genuine pointer hold starts exactly one native recorder', await frame.evaluate(index => {
      const p = window.__nuxtCaptureCoreProbe; return p.recorders.length === index + 1 && p.recorders[index].recorder.state === 'recording';
    }, captureIndex));
    await page.mouse.up(); holding = false;
    const manual = frame.locator('[data-testid^="manual-"]').filter({ hasText: '手动输入' }).last(); await manual.waitFor({ state: 'visible' });
    const pending = await frame.evaluate(readSource, classId);
    record('release durably saves original bytes before any first transcription exists', pending.records.length === 0 && pending.binary.length > 0
      && pending.binary.every(row => row.byteLength > 0 && row.sha256 === row.checksum));
    const play = frame.locator('[data-testid^="play-"]:visible').last(); await play.click();
    await frame.waitForFunction(() => window.__nuxtCaptureCoreProbe.playback.some(row => row.succeeded && row.duration > 0));
    record('explicit original-audio playback uses the genuine browser decoder', await frame.evaluate(() => window.__nuxtCaptureCoreProbe.playback.some(row => row.succeeded && row.duration > 0)));
    await manual.click(); await frame.getByTestId('record-text-input').fill(firstText);
    record('manual first text is an explicit action on an existing playable original', await frame.getByTestId('missing-audio-confirm').count() === 0);
    await frame.getByTestId('save-record-text').click(); await frame.locator('[data-testid^="details-"]').first().waitFor();
    saved = await frame.evaluate(readSource, classId);
    const formal = saved.assets[0], binary = saved.binary.find(row => row.key === formal?.storageKey), sourceRecord = saved.records[0];
    const native = await frame.evaluate(async index => {
      const row = window.__nuxtCaptureCoreProbe.recorders[index], bytes = await new Blob(row.chunks).arrayBuffer();
      return { byteLength: bytes.byteLength, sha256: [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(v => v.toString(16).padStart(2, '0')).join(''), durationMs: row.stoppedAt - row.startedAt, inactive: row.recorder.state === 'inactive' };
    }, captureIndex);
    record('formal stored audio matches the exact native recorder chunks independently', native.inactive && native.durationMs >= 1000 && binary?.byteLength === native.byteLength && binary.sha256 === native.sha256
      && binary.sha256 === formal.checksum.value && formal.byteLength === native.byteLength, native);
    record('manual first text remains explicit, unrevised and tied to the same saved audio', saved.schemaVersion === '1.4' && saved.sessionId === classId && saved.records.length === 1
      && sourceRecord.rawText === firstText && sourceRecord.textSource === 'manual' && sourceRecord.editedText === null && sourceRecord.revisionHistory.length === 0
      && sourceRecord.audioId === formal.audioId && saved.activeCapture === null && saved.pendingCaptures.length === 0);
    // Playback releases the warm microphone. Wait for the visible recorder's
    // automatic preparation to settle before measuring a separate navigation.
    await frame.waitForFunction(() => document.querySelector('[data-testid="recorder"]')?.dataset.phase === 'ready' && window.__nuxtCaptureCoreProbe.recorders.every(row => row.recorder.state === 'inactive'));
    await frame.evaluate(() => { const p = window.__nuxtCaptureCoreProbe; p.workspace = document.querySelector('[data-testid="fusion-workspace"]'); p.button = document.querySelector('[data-testid="record-button"]'); p.callsBeforeRoute = p.gumCalls; p.routeAt = performance.now(); });
    await frame.getByTestId('nuxt-open-recovery').click(); await frame.getByTestId('nuxt-route-recovery').waitFor();
    const routeCapture=await frame.evaluate(()=>{const p=window.__nuxtCaptureCoreProbe;return{workspace:p.workspace.isConnected,button:p.button.isConnected,calls:p.gumCalls,before:p.callsBeforeRoute,routeAt:p.routeAt,acquisitions:p.acquisitions,phases:p.recorders.map(row=>row.recorder.state)};});
    record('local route switch retains the exact recorder DOM and does not acquire another microphone', routeCapture.workspace&&routeCapture.button&&routeCapture.calls===routeCapture.before&&routeCapture.phases.every(state=>state==='inactive'),routeCapture);
    await frame.getByTestId('nuxt-return-workspace').click(); await frame.getByTestId('fusion-workspace').waitFor();
    record('return restores the same local recording host and byte-identical first evidence', await frame.evaluate(() => { const p = window.__nuxtCaptureCoreProbe; return p.workspace === document.querySelector('[data-testid="fusion-workspace"]') && p.button === document.querySelector('[data-testid="record-button"]'); })
      && JSON.stringify(await frame.evaluate(readSource, classId)) === JSON.stringify(saved));
    await frame.getByTestId('back-workbench').click(); await frame.getByTestId('workbench').locator('.vue-review-deck').waitFor(); await idle(frame);
    await frame.getByTestId('pilot-local-back').click(); await frame.getByTestId('pilot-class-list').waitFor(); await frame.getByTestId('pilot-local-' + classId).click(); await frame.getByTestId('workbench').locator('.vue-review-deck').waitFor(); await idle(frame);
    record('reopening the local class retains all original evidence', JSON.stringify(await frame.evaluate(readSource, classId)) === JSON.stringify(saved));
    await frame.evaluate(key => sessionStorage.setItem(key, 'active'), probeFlag); await page.addInitScript(installCaptureProbe, true);
    await page.reload(); await frame.getByTestId('workbench').locator('.vue-review-deck').waitFor(); await idle(frame);
    record('actual page reload recovers original evidence without automatically opening a microphone', JSON.stringify(await frame.evaluate(readSource, classId)) === JSON.stringify(saved)
      && await frame.evaluate(() => window.__nuxtCaptureCoreProbe.gumCalls === 0 && window.__nuxtCaptureCoreProbe.recorders.length === 0));
    await frame.locator('.pilot-local-workbench [data-action="continue"]').click(); await frame.getByTestId('fusion-workspace').waitFor(); await idle(frame);
    await frame.getByTestId('play-' + sourceRecord.recordId).click(); await frame.waitForFunction(() => window.__nuxtCaptureCoreProbe.playback.some(row => row.succeeded && row.duration > 0));
    record('explicit continue and playback after reload keep the same original hashes and first text', JSON.stringify(await frame.evaluate(readSource, classId)) === JSON.stringify(saved));
    await frame.getByTestId('back-workbench').click(); await frame.getByTestId('workbench').locator('.vue-review-deck').waitFor(); await frame.getByTestId('pilot-local-back').click(); await frame.getByTestId('pilot-class-list').waitFor();
    record('capture journey has no paid request, external request or script error', errors.length === 0 && requests.every(row => row.sameOrigin)
      && !requests.some(row => row.method === 'POST' && /\/api\/v1\/asr\/jobs(?:\/|$)|\/classification(?:\/|$)|\/(?:guidance|followup)\/(?:generate|request)(?:\/|$)/.test(row.path)), { errors });
    await page.screenshot({ path: resolve(directory, 'local-capture-restored.png') });
    await writeFile(resolve(directory, 'report.json'), JSON.stringify({ passed: true, checks, classId, source: saved, native, requests,
      boundary: 'Actual built Nuxt CSR, browser UI, native MediaRecorder synthetic microphone and native audio decoding. Only first text is explicitly fictional human input. Source bytes are read in fresh readonly IndexedDB transactions and compared with exact native recorder chunks. Existing controller/transcription/export layers remain. No real ASR/model/provider, personal data, real phone or user acceptance.' }, null, 2));
    return { checks, evidence: directory, classId };
  } catch (failure) { await writeFile(resolve(directory, 'report.json'), JSON.stringify({ passed: false, checks, classId, requests, errors, error: failure instanceof Error ? failure.message : String(failure) }, null, 2)); throw failure; }
  finally {
    if (holding) await page.mouse.up().catch(() => {});
    page.off('request', onRequest); page.off('pageerror', onError);
    await frame.evaluate(key => { sessionStorage.removeItem(key); const p = window.__nuxtCaptureCoreProbe; if (!p) return; p.active = false; navigator.mediaDevices.getUserMedia = p.nativeGum; MediaRecorder.prototype.start = p.nativeStart; HTMLMediaElement.prototype.play = p.nativePlay; }, probeFlag).catch(() => {});
  }
}
