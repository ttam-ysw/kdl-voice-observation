import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, mkdtemp } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
let playwright;
try { playwright = require('playwright'); }
catch { playwright = require(resolve(process.env.KDL_TEST_MODULES ?? 'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules', 'playwright')); }
const app = fileURLToPath(new URL('../', import.meta.url));
const output = resolve(app, 'evidence/m027-fusion-sync-browser');
await mkdir(output, { recursive: true });
const profile = await mkdtemp(join(tmpdir(), 'kdl-m027-fictional-'));
const allowed = path => /^\/(?:data|fusion)\/(?:generated\/(?:v14\/)?)?[a-z0-9-]+\.mjs$/.test(path)
  || path === '/tests/m010/scenarios.mjs';
const server = createServer(async (req, res) => {
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; connect-src 'none'; base-uri 'none'");
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' || req.headers.host !== `127.0.0.1:${server.address().port}`) { res.writeHead(403).end(); return; }
  if (req.url === '/') { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end('<!doctype html><title>M027 fictional IndexedDB check</title>'); return; }
  if (!allowed(req.url)) { res.writeHead(404).end(); return; }
  try { res.setHeader('Content-Type', 'text/javascript; charset=utf-8'); res.end(await readFile(resolve(app, req.url.slice(1)))); }
  catch { res.writeHead(404).end(); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
const eventId = 'fe-' + 'a'.repeat(64);
const binding = { enabled: true, classId: 'fictional-class', localSessionId: 'fictional-session',
  contextVersion: 'context-1', ruleHash: 'b'.repeat(64), dataClass: 'fictional' };
const report = { kind: 'real-desktop-chrome-indexeddb', checks: [], network: [],
  limits: ['Fictional text and explicitly non-audio test bytes only', 'No model, microphone or remote requests', 'Not integrated product UI or phone evidence'] };
const check = (name, pass) => { report.checks.push({ name, pass: Boolean(pass) }); if (!pass) throw Error(name); };
let context;
async function launch() {
  context = await playwright.chromium.launchPersistentContext(profile, {
    executablePath: process.env.KDL_TEST_BROWSER ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true, serviceWorkers: 'block', viewport: { width: 720, height: 600 },
  });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    const permitted = url.origin === origin && (url.pathname === '/' || allowed(url.pathname));
    report.network.push({ sameOrigin: url.origin === origin, path: url.origin === origin ? url.pathname : '[external blocked]', permitted });
    return permitted ? route.continue() : route.abort();
  });
  await context.addInitScript(() => {
    for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'MediaRecorder'])
      Object.defineProperty(window, name, { value: () => { throw Error('external or media API blocked'); }, configurable: true });
  });
}
async function page() { const opened = await context.newPage(); await opened.goto(origin); return opened; }
try {
  await launch(); let tab = await page();
  const first = await tab.evaluate(async binding => {
    const { openFusionStore } = await import('/fusion/derived-store.mjs');
    const store = await openFusionStore();
    let rejectedSecret = false;
    try { await store.putBinding({ ...binding, apiKey: 'fictional-secret-must-not-persist' }); }
    catch (error) { rejectedSecret = error.code === 'FUSION_BINDING_INVALID'; }
    const inserted = await store.putBinding(binding);
    const again = await store.putBinding(binding);
    store.close(); return { inserted, again, rejectedSecret };
  }, binding);
  check('explicit fictional binding is idempotent', first.inserted === true && first.again === false);
  check('binding rejects credential-shaped extra fields', first.rejectedSecret);
  await tab.close(); tab = await page();
  const afterPage = await tab.evaluate(async ({ eventId, binding }) => {
    const { openFusionStore } = await import('/fusion/derived-store.mjs');
    const store = await openFusionStore();
    const restored = await store.readBinding(binding.localSessionId);
    await store.acknowledge(binding.localSessionId, binding.classId, [eventId]);
    const acknowledged = [...await store.acknowledged([eventId])];
    await store.setEnabled(binding.localSessionId, false);
    const paused = await store.readBinding(binding.localSessionId);
    const stores = await new Promise((resolve, reject) => {
      const request = indexedDB.open('kdl-fusion-derived-v1');
      request.onerror = () => reject(Error('cannot inspect derived database'));
      request.onsuccess = () => { const names = [...request.result.objectStoreNames]; request.result.close(); resolve(names); };
    });
    store.close(); return { restored, acknowledged, paused, stores };
  }, { eventId, binding });
  check('closed page recovers binding', JSON.stringify(afterPage.restored) === JSON.stringify(binding));
  check('receipt writes to the separate database', afterPage.acknowledged[0] === eventId);
  check('pause persists without deleting receipt', afterPage.paused.enabled === false);
  check('derived database has no source-text or audio store', JSON.stringify(afterPage.stores.sort()) === JSON.stringify(['acknowledgments', 'bindings']));
  await tab.close(); await context.close(); context = null;
  await launch(); tab = await page();
  const afterBrowser = await tab.evaluate(async ({ eventId, binding }) => {
    const { openFusionStore } = await import('/fusion/derived-store.mjs');
    const store = await openFusionStore();
    const paused = await store.readBinding(binding.localSessionId);
    const acknowledged = [...await store.acknowledged([eventId])];
    const result = await store.setEnabled(binding.localSessionId, true);
    store.close(); return { paused, acknowledged, result };
  }, { eventId, binding });
  check('browser restart retains paused state and receipt', !afterBrowser.paused.enabled && afterBrowser.acknowledged[0] === eventId);
  check('resume preserves the class identity', afterBrowser.result.enabled && afterBrowser.result.classId === binding.classId);
  const sourceBefore = await tab.evaluate(async () => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs');
    const { openFusionStore } = await import('/fusion/derived-store.mjs');
    const { createFusionSync } = await import('/fusion/sync-coordinator.mjs');
    const { harness } = await import('/tests/m010/scenarios.mjs');
    const original = await openObservationStore({ name: 'm027-fictional-observation' });
    const derived = await openFusionStore();
    const h = harness(original, 'fictional-browser-session'); await h.start();
    const localBinding = { enabled: true, classId: 'fictional-browser-class', localSessionId: h.sid,
      contextVersion: 'context-1', ruleHash: 'c'.repeat(64), dataClass: 'fictional' };
    const sync = createFusionSync({ observation: h.service, derived,
      transport: { async postRecordEvents() { throw Error('offline'); } } });
    await sync.enable(localBinding);
    const capture = await h.capture(); await h.command('asrResult', { ...capture, text: '虚构浏览器观察记录' });
    const snapshot = await h.service.read(h.sid), pending = await sync.status(h.sid);
    let offline = false;
    try { await sync.flush(h.sid); } catch (error) { offline = error.message === 'offline'; }
    original.close(); derived.close(); return { snapshot, pending, offline };
  });
  check('real source IndexedDB remains committed when delivery is offline', sourceBefore.offline && sourceBefore.pending.pending === 1);
  await tab.close(); tab = await page();
  const sourceAfter = await tab.evaluate(async () => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs');
    const { createObservationService } = await import('/data/observation-service.mjs');
    const { openFusionStore } = await import('/fusion/derived-store.mjs');
    const { createFusionSync } = await import('/fusion/sync-coordinator.mjs');
    const original = await openObservationStore({ name: 'm027-fictional-observation' });
    const observation = createObservationService(original), derived = await openFusionStore();
    const sent = [];
    const sync = createFusionSync({ observation, derived, transport: { async postRecordEvents({ events }) {
      sent.push(...events);
      return { receipts: events.map(event => ({ event_id: event.event_id, accepted: true })) };
    } } });
    const before = await observation.read('fictional-browser-session');
    const delivery = await sync.flush('fictional-browser-session');
    const after = await observation.read('fictional-browser-session');
    const status = await sync.status('fictional-browser-session');
    original.close(); derived.close(); return { before, after, delivery, status, sent };
  });
  check('page reload recovers and delivers the exact committed fictional event',
    sourceAfter.delivery.delivered === 1 && sourceAfter.sent[0].effective_text === '虚构浏览器观察记录' && sourceAfter.status.pending === 0);
  check('delivery does not mutate the original observation snapshot',
    JSON.stringify(sourceBefore.snapshot) === JSON.stringify(sourceAfter.before) && JSON.stringify(sourceAfter.before) === JSON.stringify(sourceAfter.after));
  check('no external request occurred', report.network.every(item => item.sameOrigin && item.permitted));
  report.result = 'PASSED';
} catch (error) { report.result = 'FAILED'; report.failure = error.message; process.exitCode = 1; }
finally {
  await context?.close(); await new Promise(done => server.close(done));
  report.checkedAt = new Date().toISOString();
  await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ result: report.result, passed: report.checks.filter(item => item.pass).length,
    failure: report.failure, report: resolve(output, 'report.json') }, null, 2));
}
