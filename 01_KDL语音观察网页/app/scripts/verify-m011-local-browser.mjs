import { createRequire } from 'node:module';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { appRoot } from './files.mjs';
import { buildLocal } from './build-m011-local.mjs';
import { createLocalServer } from './serve-m011-local.mjs';
import { schemaErrors } from '../../tests/m006/schema-check.mjs';
import { validateLocalInvariants } from '../../tests/m006/invariants.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require(resolve(process.env.KDL_TEST_MODULES || 'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules', 'playwright'));
const output = resolve(appRoot, process.env.KDL_M011_LOCAL_EVIDENCE || 'evidence/m011-local'); await mkdir(output, { recursive: true });
const manifest = await buildLocal();
const server = await createLocalServer(); await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
const report = { checkedAt: new Date().toISOString(), environment: 'DESKTOP_BROWSER', simulated: false, buildSha256: manifest.sha256, files: manifest.files, checks: [], errors: [], external: [], snapshots: [], limitations: ['Fictitious inputs only.', 'Desktop Chrome IndexedDB; not Android/iPhone, power loss, eviction or deployment.', 'No real microphone, ASR, audio or export.'] };
const profile = await mkdtemp(join(tmpdir(), 'kdl-m011-local-fictional-'));
let context, persistentContext;
const check = (name, pass, detail) => { report.checks.push({ name, pass: Boolean(pass), detail }); if (!pass) throw new Error(name); };
const phase = (p, name) => p.waitForFunction(name => document.querySelector('[data-testid="page-viewport"]')?.dataset.phase === name, name);
const press = (p, id) => p.getByTestId(id).evaluate(n => n.click());
async function launch() {
  context = await chromium.launchPersistentContext(profile, { executablePath: process.env.KDL_TEST_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, viewport: { width: 1000, height: 850 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  await context.route('**/*', route => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    report.external.push(route.request().url()); return route.abort();
  });
  await context.addInitScript(() => {
    window.__forbidden = [];
    const blocked = name => () => { window.__forbidden.push(name); throw new Error(name); };
    for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'MediaRecorder', 'AudioContext']) Object.defineProperty(window, name, { value: blocked(name), configurable: true });
    if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = blocked('microphone');
    window.__readFailures = 0;
    const originalPut = IDBObjectStore.prototype.put, originalGet = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.put = function(value, ...args) {
      if (this.name === 'sessions') {
        const status = value.snapshot.session.sessionStatus;
        if (window.__abortStatus === status) { window.__abortStatus = null; throw new DOMException('Injected quota failure', 'QuotaExceededError'); }
        if (window.__readFailAfter === status) {
          window.__readFailAfter = null;
          // Arm before the complete event: promise microtasks run between event listeners.
          window.__readFailures = 2;
        }
      }
      return originalPut.call(this, value, ...args);
    };
    IDBObjectStore.prototype.get = function(...args) {
      if (this.name === 'sessions' && window.__readFailures > 0) { window.__readFailures--; throw new Error('Injected read failure'); }
      return originalGet.apply(this, args);
    };
  });
}
async function open() {
  const page = await context.newPage(); page.setDefaultTimeout(10000);
  page.on('pageerror', e => report.errors.push(e.message));
  await page.goto(origin); await page.waitForFunction(() => { const p = document.querySelector('[data-testid="page-viewport"]')?.dataset.phase; return p && p !== 'recovering'; });
  return page;
}
async function rows(page) {
  return page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => { const r = indexedDB.open('kdl-observation-data-v1'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    try { return await new Promise((resolve, reject) => { const r = db.transaction('sessions').objectStore('sessions').getAll(); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); }); }
    finally { db.close(); }
  });
}
async function fill(page, target = '虚构蓝3') { await page.getByTestId('observer-input').fill('虚构观察员'); await page.getByTestId('target-input').fill(target); }
async function snapshots(page, label) {
  const data = await rows(page);
  for (const row of data) {
    const errors = [...schemaErrors('observation-local', row.snapshot), ...validateLocalInvariants(row.snapshot)];
    check(`${label} / M006 ${row.sessionId}`, !errors.length, errors);
  }
  report.snapshots.push({ label, data }); return data;
}
async function seed(page, id, action) {
  return page.evaluate(async ({ id, action }) => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs');
    const { createObservationService } = await import('/data/observation-service.mjs');
    const store = await openObservationStore(), data = createObservationService(store);
    try {
      await data.create(id, { observer: '虚构种子观察员', observationTarget: '虚构红5' }, `create-${id}`);
      if (action !== 'not_started') await data.execute(id, { type: 'start', operationId: `start-${id}` });
      if (['pending', 'records', 'issues'].includes(action)) {
        const { result } = await data.execute(id, { type: 'beginCapture', operationId: `capture-${id}` });
        if (action === 'records' || action === 'issues') {
          await data.execute(id, { type: 'captureUnavailable', ...result, endReason: 'start_failed', operationId: `missing-${id}` });
          if (action === 'records') await data.execute(id, { type: 'manualText', ...result, text: '明确虚构的测试原文', confirmed: true, operationId: `manual-${id}` });
        }
      }
      return await data.read(id);
    } finally { store.close(); }
  }, { id, action });
}
try {
  await launch(); let page = await open(); report.browser = await page.evaluate(() => navigator.userAgent);
  check('empty homepage rejects missing context', await page.getByTestId('start-button').isDisabled());
  await page.getByTestId('observer-input').fill('虚构观察员'); check('one missing field rejects start', await page.getByTestId('start-button').isDisabled());
  await page.getByTestId('target-input').fill('虚构蓝3');
  await page.evaluate(() => { window.__abortStatus = 'not_started'; });
  await press(page, 'start-button'); await phase(page, 'start-error');
  check('actual IDB write failure retains input and no session', (await rows(page)).length === 0 && await page.getByTestId('observer-input').inputValue() === '虚构观察员');
  await page.reload(); await phase(page, 'unconfirmed');
  check('refresh after aborted create restores durable operation intent', await page.getByTestId('target-input').inputValue() === '虚构蓝3');
  await page.evaluate(() => { window.__abortStatus = 'observing'; });
  await press(page, 'start-button'); await phase(page, 'start-error');
  let saved = await snapshots(page, 'created-unstarted'); const id = saved[0].sessionId;
  check('create committed but start aborted remains not_started', saved.length === 1 && saved[0].snapshot.session.sessionStatus === 'not_started');
  await page.close(); page = await open(); await phase(page, 'resumed');
  check('close and reopen restores exact unstarted context', await page.getByTestId('target-input').inputValue() === '虚构蓝3' && await page.getByTestId('observer-input').getAttribute('readonly') !== null);
  await page.evaluate(() => { window.__readFailAfter = 'observing'; });
  await press(page, 'start-button'); await phase(page, 'unconfirmed');
  check('committed start with failed readback cannot announce success', await page.getByTestId('home-shell').isVisible());
  await page.reload(); await phase(page, 'observing');
  saved = await snapshots(page, 'started-recovered');
  check('reload of unknown start recovers one classroom with two receipts', saved.length === 1 && saved[0].sessionId === id && saved[0].receipts.length === 2);
  check('real mode keeps recording, undo and restore unavailable', await page.getByTestId('record-button').isDisabled() && await page.getByTestId('undo-record').isDisabled() && await page.getByTestId('restore-record').isDisabled());
  check('recorder readiness remains not_checked', saved[0].snapshot.session.recorderReadinessStatus === 'not_checked');
  await page.screenshot({ path: resolve(output, 'observing-desktop.png') });
  const baseline = JSON.stringify(saved); await page.close(); page = await open(); await phase(page, 'observing');
  check('close and reopen observing page preserves exact snapshot and receipts', JSON.stringify(await rows(page)) === baseline);
  await context.close(); context = null; await launch(); page = await open(); await phase(page, 'observing');
  check('entire browser restart using same test profile preserves classroom', JSON.stringify(await rows(page)) === baseline);
  await page.evaluate(() => { window.__abortStatus = 'ended'; }); await press(page, 'end-observation'); await phase(page, 'end-error');
  check('failed end never announces ended', (await rows(page))[0].snapshot.session.sessionStatus === 'observing' && await page.getByTestId('observation-page').isVisible());
  await page.evaluate(() => { window.__readFailAfter = 'ended'; }); await press(page, 'session-retry'); await phase(page, 'end-unconfirmed');
  check('unknown end result does not expose next-class action', await page.getByTestId('new-class').count() === 0);
  await press(page, 'session-retry'); await phase(page, 'ended');
  const ended = (await snapshots(page, 'ended'))[0];
  await page.reload(); await phase(page, 'ended');
  check('ended reload preserves seal, time and receipts', JSON.stringify((await rows(page))[0]) === JSON.stringify(ended));
  check('ended page cannot fake file export', await page.getByTestId('export-unavailable').isDisabled());
  await page.screenshot({ path: resolve(output, 'ended-desktop.png') });
  // Four widths are real desktop windows, not claimed mobile storage tests.
  for (const width of [320, 390, 430, 768]) {
    await page.setViewportSize({ width, height: 844 }); await page.waitForTimeout(100);
    check(`ended new-class action reachable at ${width}`, await page.getByTestId('new-class').isVisible() && await page.getByTestId('new-class').evaluate(n => { const r = n.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight; }));
  }
  await press(page, 'new-class'); await phase(page, 'empty');
  await fill(page, '虚构绿2');
  await page.getByTestId('start-button').evaluate(n => { n.click(); n.click(); n.click(); }); await phase(page, 'observing');
  saved = await snapshots(page, 'independent-next-class');
  check('rapid Go creates one new independent class', saved.length === 2 && saved.find(r => r.sessionId !== id).receipts.length === 2);
  check('new class leaves old ended class byte-for-byte unchanged', JSON.stringify(saved.find(r => r.sessionId === id)) === JSON.stringify(ended));
  await press(page, 'end-observation'); await phase(page, 'ended');
  // A unique unpointed live classroom must take priority over a stale ended pointer.
  await seed(page, 'unpointed-live', 'pending');
  const pending = JSON.stringify(await rows(page)); await page.reload(); await phase(page, 'observing');
  check('active classroom has priority over ended pointer', await page.getByTestId('observation-page').getAttribute('data-session-id') === 'unpointed-live');
  check('pending capture is accurately shown and blocks ending', (await page.getByTestId('observation-summary').innerText()).includes('1 条待处理') && await page.getByTestId('end-observation').isDisabled());
  check('locate does not terminate or rewrite a pending capture', JSON.stringify(await rows(page)) === pending);
  await seed(page, 'second-candidate', 'not_started'); const candidates = JSON.stringify(await rows(page));
  await page.reload(); await phase(page, 'recovery-error');
  check('multiple unfinished candidates block instead of guessing', await page.getByTestId('start-button').isDisabled());
  await press(page, 'home-retry'); await phase(page, 'recovery-error');
  check('ambiguous retry preserves all original data', JSON.stringify(await rows(page)) === candidates);
  await page.screenshot({ path: resolve(output, 'ambiguous-desktop.png') });
  // Each following fixture gets a fresh ephemeral browser partition, never clears the persistent proof profile.
  persistentContext = context;
  for (const action of ['records', 'issues']) {
    context = await persistentContext.browser().newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
    page = await open(); await seed(page, `existing-${action}`, action); const before = JSON.stringify(await rows(page));
    await page.reload(); await phase(page, 'observing');
    const summary = await page.getByTestId('observation-summary').innerText();
    check(`existing ${action} displayed accurately and cannot be ended`, summary.includes(action === 'records' ? '1 条记录' : '1 项需检查') && await page.getByTestId('end-observation').isDisabled(), summary);
    check(`existing ${action} is not rewritten by page recovery`, JSON.stringify(await rows(page)) === before);
    await snapshots(page, `existing-${action}`); await context.close();
  }
  context = await persistentContext.browser().newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  page = await open(); const secondPage = await open();
  await fill(page, '虚构并发A'); await fill(secondPage, '虚构并发B');
  await Promise.all([press(page, 'start-button'), press(secondPage, 'start-button')]);
  await page.waitForFunction(() => !['saving', 'verifying', 'recovering'].includes(document.querySelector('[data-testid="page-viewport"]').dataset.phase));
  await secondPage.waitForFunction(() => !['saving', 'verifying', 'recovering'].includes(document.querySelector('[data-testid="page-viewport"]').dataset.phase));
  const concurrent = await rows(page);
  check('two actual browser tabs race to one classroom with two receipts', concurrent.length === 1 && concurrent[0].receipts.length === 2);
  await secondPage.reload(); await phase(secondPage, 'observing');
  check('losing tab recovers the winning classroom without overwriting context', await secondPage.getByTestId('observation-page').getAttribute('data-session-id') === concurrent[0].sessionId && JSON.stringify(await rows(page)) === JSON.stringify(concurrent));
  await context.close();
  for (const fault of ['malformed-navigation', 'missing-acknowledged-session']) {
    context = await persistentContext.browser().newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    page = await open(); await fill(page); await press(page, 'start-button'); await phase(page, 'observing');
    await page.evaluate(async fault => {
      const db = await new Promise((resolve, reject) => { const r = indexedDB.open(fault === 'malformed-navigation' ? 'kdl-session-navigation-v1' : 'kdl-observation-data-v1'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction(fault === 'malformed-navigation' ? 'navigation' : 'sessions', 'readwrite'); tx.oncomplete = resolve; tx.onabort = () => reject(tx.error);
          if (fault === 'malformed-navigation') tx.objectStore('navigation').put({ revision: 'invalid-fixture' }, 'current');
          else tx.objectStore('sessions').clear();
        });
      } finally { db.close(); }
    }, fault);
    const before = JSON.stringify(await rows(page)); await page.reload(); await phase(page, 'recovery-error');
    check(`${fault} blocks new writes and does not recreate a classroom`, await page.getByTestId('start-button').isDisabled() && JSON.stringify(await rows(page)) === before);
    await context.close();
  }
  context = persistentContext; page = context.pages().at(-1);
  check('no forbidden runtime capabilities', (await page.evaluate(() => window.__forbidden)).length === 0);
  check('no external page requests', report.external.length === 0);
  check('no unhandled browser errors', report.errors.length === 0, report.errors);
  report.result = 'PASSED';
} catch (e) {
  report.result = 'FAILED'; report.failure = e.stack; process.exitCode = 1;
  const current = context?.pages().at(-1);
  if (current) {
    report.failureState = await current.evaluate(() => ({ phase: document.querySelector('[data-testid="page-viewport"]')?.dataset.phase, text: document.body.innerText, readFailures: window.__readFailures, readFailAfter: window.__readFailAfter })).catch(() => null);
    await current.screenshot({ path: resolve(output, 'failure.png') }).catch(() => {});
  }
}
finally {
  await context?.close(); if (persistentContext && persistentContext !== context) await persistentContext.close();
  await new Promise(done => server.close(done)); report.profile = profile;
  await writeFile(resolve(output, 'browser-results.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ result: report.result, passed: report.checks.filter(c => c.pass).length, failure: report.failure, failureState: report.failureState, output }, null, 2));
}
