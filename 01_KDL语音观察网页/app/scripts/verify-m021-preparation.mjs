import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { appRoot } from './files.mjs';
import { m021LocalAssets } from './m021-local.mjs';
import { createM014Server } from '../backend/m014-server.mjs';
import { openM014Authorization } from '../backend/m014-authorization.mjs';
import { asrConfiguration } from '../config/asr.mjs';

// Real product entry, MediaRecorder, IndexedDB and paint components. Only the
// audio input and ASR HTTP replies are controlled; nothing reaches a provider.
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const out = resolve(appRoot, 'evidence/m021-r8-preparation-real'); await mkdir(out, { recursive: true });
const bundled = await m021LocalAssets(resolve(appRoot,process.argv.includes('--baseline')?'dist-m021-r8-permission-local':'dist-m021-r8-preparation-local'));
const runtime = createM014Server({ port: 0, ...bundled, authorization: openM014Authorization(), configuration: asrConfiguration({}) });
await new Promise(r => runtime.server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${runtime.server.address().port}`;
const report = { buildSha256: bundled.manifest.sha256, checks: [], errors: [], externalRequests: [], paidCalls: 0,
  limitations: ['Desktop Chrome with synthetic microphone input and controlled local ASR responses. Actual MediaRecorder, IndexedDB and production UI; not real cloud ASR or phone evidence.'] };
const check = (name, value) => { report.checks.push({ name, pass: !!value }); console.log(`${value ? 'PASS' : 'FAIL'} ${name}`); if (!value) throw Error(name); };
const instanceId = randomUUID(), jobs = new Map();
let context, page;
const by = id => page.getByTestId(id);
async function phase(value) { await page.waitForFunction(value => document.querySelector('[data-testid="recorder"]')?.dataset.phase === value, value); }
async function stored() {
  return page.evaluate(async () => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs'); const s = await openObservationStore();
    try { const id = (await s.listSessionIds())[0]; if (!id) return null; const v = await s.read(id);
      return { snapshot: v.envelope.snapshot, blobs: [...v.blobs].map(([key, v]) => ({ key, bytes: v.bytes.byteLength })) };
    } finally { s.close(); }
  });
}
async function press() {
  const b = await by('record-button').boundingBox(); await page.mouse.move(b.x + b.width * .35, b.y + b.height / 2); await page.mouse.down(); await phase('recording'); return b;
}
async function release() { await page.mouse.up(); await phase('ready'); }
async function capture(ms = 1150) {
  await press(); await page.waitForTimeout(ms); const ids = await by('paint-canvas').getAttribute('data-material-ids'); await release(); return ids;
}
async function countPaint(n) { await page.waitForFunction(n => document.querySelectorAll('.m021-paint-card').length === n, n); }
async function waitJobs(n) { for (let i = 0; i < 120 && [...jobs.values()].filter(j => j.uploadHash).length < n; i++) await page.waitForTimeout(50); check(`received ${n} controlled ASR uploads`, [...jobs.values()].filter(j => j.uploadHash).length === n); }
try {
  context = await chromium.launchPersistentContext('', { executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true,
    viewport: { width: 430, height: 932 }, permissions: ['microphone'], args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  await context.addInitScript(() => {
    window.__mic = { calls: 0, streams: [], encoders: [] }; const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async constraints => { __mic.calls++; const stream = await original(constraints); __mic.streams.push(stream); return stream; };
    window.MediaRecorder = new Proxy(window.MediaRecorder, { construct(Target, args) {
      if (window.__failPreparation) { window.__failPreparation = false; throw new DOMException('Synthetic encoder failure', 'NotSupportedError'); }
      const recorder = new Target(...args); __mic.encoders.push(recorder);
      if(window.__slowStart){window.__slowStart=false;const start=recorder.start.bind(recorder);recorder.start=(...values)=>{setTimeout(()=>start(...values),1200);};} return recorder;
    } });
  });
  await context.route('**/api/**', async route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    let result;
    if (path === '/api/m014/connect') result = { ok: true, ready: true, instanceId, pageNonce: randomUUID(), grantId: randomUUID(), sessionId: req.postDataJSON().sessionId };
    else if (path === '/api/v1/asr/jobs') { const job = { ...req.postDataJSON(), ticket: randomUUID(), state: 'reserved', outcome: 'not_sent' }; jobs.set(job.ticket, job); result = { ok: true, job }; }
    else {
      const ticket = path.split('/')[5], job = jobs.get(ticket); if (!job) throw Error('unknown fixture ticket');
      if (path.endsWith('/audio')) { job.uploadHash = createHash('sha256').update(req.postDataBuffer()).digest('hex'); job.state = 'processing'; }
      result = { ok: true, job };
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(result) });
  });
  page = await context.newPage(); page.setDefaultTimeout(12000);
  page.on('pageerror', e => report.errors.push(e.message));
  page.on('request', r => { if (!r.url().startsWith(origin) && !r.url().startsWith('blob:')) report.externalRequests.push(r.url()); });
  await page.goto(origin); await by('observer-input').fill('虚构观察员'); await by('target-input').fill('虚构蓝3');

  await by('start-button').click();await phase('ready');
  async function hide(){await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));});await phase('unprepared');}
  async function show(){await page.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));});}
  await hide();await show();
  await page.evaluate(()=>{const get=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);navigator.mediaDevices.getUserMedia=async c=>{if(window.__holdPermission){await new Promise((resolve,reject)=>{window.__grant=resolve;window.__deny=()=>reject(new DOMException('Synthetic permission refusal','NotAllowedError'));});}return get(c);};window.__holdPermission=true;window.__slowStart=true;});
  await by('record-button').click();await page.waitForFunction(()=>!!window.__grant);
  await page.evaluate(()=>{window.dispatchEvent(new Event('blur'));window.dispatchEvent(new Event('resize'));});
  check('permission dialog blur and resize keep one preparation active',await by('recorder').getAttribute('data-phase')==='preparing');
  await page.evaluate(()=>{window.__holdPermission=false;window.__grant();});await phase('ready');
  check('permission grant automatically reaches hold-to-talk without another click',await by('record-button').getAttribute('aria-label')==='按住说话');
  check('permission grant alone starts no recording or pending draft',(await stored()).snapshot.session.activeCapture===null&&(await stored()).blobs.length===0&&await page.evaluate(()=>__mic.encoders.every(e=>e.state==='inactive')));
  await capture(1000);await waitJobs(1);
  check('first hold after permission records and saves normally',(await stored()).blobs.length===1);
  await hide();await show();await page.evaluate(()=>{window.__holdPermission=true;window.__grant=null;});await by('record-button').click();await page.waitForFunction(()=>!!window.__grant);
  await page.evaluate(()=>{window.dispatchEvent(new Event('blur'));window.__deny();});await phase('failed');
  check('permission refusal remains retryable',!await by('record-button').isDisabled());
  await page.evaluate(()=>{window.__holdPermission=false;});await by('record-button').click();await phase('ready');
  check('explicit retry after denial succeeds',await by('record-button').getAttribute('aria-label')==='按住说话');
  await hide();await show();await page.evaluate(()=>{window.__holdPermission=true;window.__grant=null;});await by('record-button').click();await page.waitForFunction(()=>!!window.__grant);await hide();
  await page.evaluate(()=>{window.__holdPermission=false;window.__grant();});await page.waitForTimeout(1400);await show();
  check('real background cancellation ignores late permission grant',await by('recorder').getAttribute('data-phase')==='unprepared'&&await page.evaluate(()=>__mic.streams.every(s=>s.getTracks().every(t=>t.readyState==='ended'))));
  await by('record-button').click();await phase('ready');await press();await page.waitForTimeout(1000);await page.evaluate(()=>window.dispatchEvent(new Event('blur')));await phase('ready');await page.mouse.up();
  check('blur during held recording still interrupts and preserves original audio',(await stored()).snapshot.session.activeCapture?.phase==='awaiting_user_choice'&&(await stored()).blobs.length===2);
  check('no browser errors or external requests',!report.errors.length&&!report.externalRequests.length);
} catch(error){report.errors.push(error.stack);process.exitCode=1;}
finally{await context?.close();runtime.server.closeAllConnections();await new Promise(r=>runtime.server.close(r));report.passed=!report.errors.length&&report.checks.every(c=>c.pass);await writeFile(resolve(out,process.argv.includes('--baseline')?'baseline.json':'verification.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));}
