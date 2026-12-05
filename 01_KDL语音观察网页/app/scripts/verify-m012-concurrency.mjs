import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createLocalServer } from './serve-m011-local.mjs';
import { appRoot } from './files.mjs';
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const out = resolve(appRoot, 'evidence/m012-real'); await mkdir(out, { recursive: true });
const manifest = JSON.parse(await readFile(resolve(appRoot, 'dist-local/build-manifest.json'), 'utf8'));
const result = { sourceFingerprint: manifest.sha256, checks: [], errors: [],
  environment: 'Actual Chrome IndexedDB and Web Locks across separate pages; explicitly stubbed recorder and fault injection. No microphone or playable audio claim.' };
const check = (name, passed, detail) => { result.checks.push({ name, passed: !!passed, detail }); if (!passed) console.error('FAIL', name, detail); };
const server = await createLocalServer({ recording: true }); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const contexts = [];
async function page(context, dbName, sessionId, create) {
  const p = await context.newPage(); p.on('pageerror', e => result.errors.push(e.message)); await p.goto(origin + '/');
  await p.evaluate(async ({ dbName, sessionId, create }) => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs'); const { createObservationService } = await import('/data/observation-service.mjs');
    const { createLocalCaptureController } = await import('/local-capture-controller.js');
    const store = await openObservationStore({ name: dbName }), actual = createObservationService(store);
    if (create) { await actual.create(sessionId, { observer: '虚构并发甲', observationTarget: '虚构蓝2' }, 'create'); await actual.execute(sessionId, { type: 'start', operationId: 'start' }); }
    const fault = { stage: false, verify: false, droppedReceipt: false, slowOpen: false }, calls = [];
    const data = { ...actual, async execute(id, command) {
      calls.push({ type: command.type, operation: command.operationId });
      if (fault.stage && command.type === 'stageCapturedAudio' || fault.verify && command.type === 'verifyAudio') throw new Error('Injected write rejection');
      const value = await actual.execute(id, command);
      if (fault.droppedReceipt && command.type === 'stageCapturedAudio') { fault.droppedReceipt = false; throw new Error('Injected missing acknowledgement after commit'); }
      return value;
    } };
    const effects = { starts: 0, stops: 0, closes: 0 };
    const recorder = {
      async prepare() {}, async open(isCurrent) { if (fault.slowOpen) await new Promise(r => setTimeout(r, 150)); if (!isCurrent()) throw Object.assign(new Error('Cancelled test acquisition'), { code: 'CANCELLED' }); return {}; },
      closeStream(stream) { if (stream) effects.closes++; },
      start() {
        effects.starts++; let active = true, resolve;
        const done = new Promise(r => { resolve = r; });
        return { done, startedAt: Date.now(), duration: () => 1234, get active() { return active; }, stop(reason) {
          if (active) { active = false; effects.stops++; resolve({ bytes: new Uint8Array([11,22,33,44]), metadata: { mimeType: 'audio/webm', fileExtension: 'webm', durationMs: 1234, endReason: reason, audioIntegrity: reason === 'released' ? 'complete' : 'partial' } }); }
          return done;
        } };
      },
    };
    const c = createLocalCaptureController({ data, sessionId, recorder }); window.H = { c, data, actual, store, sessionId, dbName, fault, calls, effects };
    await c.recover(); await c.prepare();
  }, { dbName, sessionId, create }); return p;
}
async function pair(name) {
  const context = await browser.newContext(); contexts.push(context);
  const db = `kdl-m012-test-${name}`, id = `m012-test-${name}`;
  return [await page(context, db, id, true), await page(context, db, id, false)];
}
const state = p => p.evaluate(() => H.c.snapshot());
const snapshot = p => p.evaluate(() => H.actual.read(H.sessionId));
const start = p => p.evaluate(async () => { const ok = H.c.begin(); await H.c.idle(); return ok; });
const stop = p => p.evaluate(async () => { H.c.stop('released'); await H.c.idle(); });
try {
  {
    const context = await browser.newContext({ reducedMotion: 'reduce' }); contexts.push(context); const p = await context.newPage();
    await p.goto(origin + '/'); await p.waitForFunction(() => document.querySelector('[data-testid="page-viewport"]')?.dataset.phase === 'empty' && !document.querySelector('.home-form')?.inert);
    await p.getByTestId('observer-input').fill('虚构空课'); await p.getByTestId('target-input').fill('虚构黄2');
    await p.getByTestId('start-button').click(); await p.waitForFunction(() => document.querySelector('.audio-observation')?.dataset.state === 'not_checked');
    const readAll = () => p.evaluate(async () => {
      const { openObservationStore } = await import('/data/indexeddb-store.mjs'); const { createObservationService } = await import('/data/observation-service.mjs');
      const store = await openObservationStore(); try { const data = createObservationService(store); return Promise.all((await data.listSessionIds()).map(id => data.read(id))); } finally { store.close(); }
    });
    await p.getByTestId('end-observation').click(); await p.getByTestId('new-class').waitFor(); const ended = (await readAll())[0];
    await p.reload(); await p.getByTestId('new-class').waitFor();
    check('recording host seals and restores an empty classroom without microphone preparation', ended.session.sessionStatus === 'ended' && JSON.stringify((await readAll())[0]) === JSON.stringify(ended) && await p.getByTestId('record-button').count() === 0);
    await p.getByTestId('new-class').click(); await p.waitForFunction(() => document.querySelector('[data-testid="page-viewport"]')?.dataset.phase === 'empty' && !document.querySelector('.home-form')?.inert);
    await p.getByTestId('observer-input').fill('虚构新课'); await p.getByTestId('target-input').fill('虚构蓝2');
    await p.getByTestId('start-button').click(); await p.getByTestId('observation-page').waitFor(); const classes = await readAll();
    check('recording host starts an independent next classroom and retains the sealed class', classes.length === 2 && JSON.stringify(classes.find(s => s.session.sessionId === ended.session.sessionId)) === JSON.stringify(ended));
  }
  {
    const [a, b] = await pair('live-owner'); await start(a); const before = await snapshot(a);
    await b.evaluate(() => H.c.recover()); const during = await snapshot(b);
    check('another page cannot recover over a live owner or start concurrent capture', JSON.stringify(before) === JSON.stringify(during) && (await state(b)).occupancy === 'other' && await b.evaluate(() => H.c.begin()) === false);
    await stop(a); await b.evaluate(async () => { await H.c.recover(); await H.c.prepare(); });
    check('a released owner can be followed without changing saved evidence', (await state(b)).occupancy === 'free' && (await snapshot(b)).session.pendingCaptures.length === 1);
  }
  {
    const [a, b] = await pair('race'); await Promise.all([start(a), start(b)]);
    const outcomes = await Promise.all([state(a), state(b)]), value = await snapshot(a);
    check('simultaneous start uses one actual Web Lock and creates one draft', outcomes.filter(s => s.activeId).length === 1 && outcomes.filter(s => s.occupancy === 'other').length === 1 && value.session.activeCapture.attempts.length === 1);
    await Promise.all([stop(a), stop(b)]);
  }
  {
    const [a, b] = await pair('failed-write'); await a.evaluate(() => H.fault.stage = true); await start(a); await stop(a);
    const ref = (await state(a)).captures[0]; await b.evaluate(() => H.c.recover());
    check('failed save retains the same attempt and exclusive owner for retry', (await state(a)).captures[0].attempts[0].status === 'unconfirmed' && (await state(b)).occupancy === 'other' && (await snapshot(b)).session.activeCapture.phase === 'recording');
    await a.evaluate(async () => { H.fault.stage = false; await H.c.retry(H.c.snapshot().captures[0].id); }); const value = await snapshot(a);
    check('retry reuses the original operation and produces one verified byte row', value.session.pendingCaptures.length === 1 && value.session.pendingCaptures[0].draftId === ref.id && value.session.pendingCaptures[0].attempts.length === 1 && await a.evaluate(() => new Set(H.calls.filter(c => c.type === 'stageCapturedAudio').map(c => c.operation)).size === 1));
  }
  {
    const [a] = await pair('lost-receipt'); await a.evaluate(() => H.fault.droppedReceipt = true); await start(a); await stop(a);
    check('committed save with a lost acknowledgement is resolved by reading its receipt', (await state(a)).captures[0].attempts[0].status === 'pending' && await a.evaluate(() => H.calls.filter(c => c.type === 'stageCapturedAudio').length === 1));
  }
  {
    const [a, b] = await pair('close-after-stage'); await a.evaluate(() => H.fault.verify = true); await start(a); await stop(a);
    const staged = (await snapshot(a)).session.activeCapture.attempts[0]; await b.evaluate(() => H.c.recover());
    check('another page cannot finalize bytes while their owner is still retrying verification', (await state(b)).occupancy === 'other' && (await snapshot(b)).session.activeCapture.phase === 'saving');
    await a.close();
    await b.waitForFunction(async () => !(await navigator.locks.query()).held.some(item => item.name.endsWith('/' + H.sessionId)));
    await b.evaluate(() => H.c.recover()); const after = await snapshot(b), recovered = after.session.pendingCaptures[0]?.attempts[0];
    check('closing the old owner releases the browser lock and recovery verifies the same saved bytes', recovered?.storageStatus === 'saved' && recovered.attemptId === staged.attemptId && JSON.stringify(recovered.checksum) === JSON.stringify(staged.checksum) && recovered.byteLength === staged.byteLength,
      recovered ? undefined : { state: await state(b), active: after.session.activeCapture, locks: await b.evaluate(() => navigator.locks.query()) });
  }
  {
    const [a] = await pair('quick-release'); await a.evaluate(async () => { H.fault.slowOpen = true; H.c.begin(); H.c.stop('released'); await H.c.idle(); });
    check('a cancelled delayed start never invokes the recorder or creates an attempt', (await snapshot(a)).session.activeCapture === null && await a.evaluate(() => H.effects.starts === 0));
  }
  {
    const [a, b] = await pair('close-before-bytes'); await start(a); const before = await snapshot(a); await a.close();
    await b.waitForFunction(async () => !(await navigator.locks.query()).held.some(item => item.name.endsWith('/' + H.sessionId)));
    await b.evaluate(() => H.c.recover()); const after = await snapshot(b), attempt = after.session.activeCapture.attempts[0];
    check('closed capture without submitted bytes becomes an explicit unavailable attempt with original identity', attempt.endReason === 'unclean_shutdown_detected' && attempt.temporaryAudioKey === null && after.session.activeCapture.capturedAt === before.session.activeCapture.capturedAt && (await state(b)).captures[0].attempts[0].status === 'unavailable');
  }
  {
    const [a] = await pair('unsupported-locks'); const before = await snapshot(a);
    await a.evaluate(async () => {
      H.c.destroy(); const { createLocalCaptureController } = await import('/local-capture-controller.js'); const { createCaptureLock } = await import('/local-capture-lock.js');
      H.c = createLocalCaptureController({ data: H.data, sessionId: H.sessionId, lock: createCaptureLock(H.sessionId, {}) }); await H.c.recover();
    });
    const view = await state(a);
    check('unsupported page coordination is read-only and is not mislabeled as corrupt audio', view.occupancy === 'unknown' && !view.storageFault && view.occupancyMessage.includes('多页面录音') && JSON.stringify(await snapshot(a)) === JSON.stringify(before));
  }
  {
    const [a] = await pair('rapid-play'); await start(a); await stop(a);
    await a.evaluate(async () => {
      // Explicit media stub: this case tests lease cleanup, not audible playback.
      window.Audio = class { constructor() { this.duration = 99; this.currentTime = 0; this.paused = true; } play() { this.paused = false; return Promise.resolve(); } pause() { this.paused = true; } removeAttribute() {} load() {} };
      const c = H.c.snapshot().captures[0], id = c.attempts[0].id;
      await Promise.all([H.c.play(c.id, id), H.c.play(c.id, id)]);
      await H.c.prepare(); H.c.begin(); await H.c.idle();
    });
    check('rapid play replacement releases its lease before same-page recording', (await state(a)).captures.at(-1).attempts[0].status === 'recording' && (await state(a)).occupancy === 'free'); await stop(a);
  }
  {
    const [a] = await pair('corruption'); await start(a); await stop(a); const before = await snapshot(a);
    await a.evaluate(async () => {
      const db = await new Promise((resolve, reject) => { const r = indexedDB.open(H.dbName); r.onsuccess = () => resolve(r.result); r.onerror = reject; });
      await new Promise((resolve, reject) => { const tx = db.transaction('bytes', 'readwrite'), table = tx.objectStore('bytes'), cursor = table.openCursor();
        cursor.onsuccess = () => { const row = cursor.result.value; row.bytes[0] = 99; table.put(row); }; tx.oncomplete = resolve; tx.onabort = reject;
      }); db.close(); await H.c.recover();
    });
    check('corrupt saved bytes block recovery, recording, playback and ending', (await state(a)).storageFault && await a.evaluate(() => !H.c.begin() && H.c.endReason().includes('不完整')));
    const unchanged = await a.evaluate(async () => (await H.store.read(H.sessionId)).envelope.snapshot);
    check('corruption is not relabeled as missing capture or repaired by overwriting evidence', JSON.stringify(unchanged) === JSON.stringify(before));
  }
} catch (error) { result.errors.push(error.stack); check('concurrency suite completed', false, error.message); }
finally {
  for (const context of contexts) await context.close(); await browser.close(); await new Promise(resolve => server.close(resolve));
  result.passed = !result.errors.length && result.checks.every(c => c.passed);
  await writeFile(resolve(out, 'concurrency-results.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ passed: result.passed, checks: result.checks.length, failures: result.checks.filter(c => !c.passed), errors: result.errors })); if (!result.passed) process.exitCode = 1;
}
