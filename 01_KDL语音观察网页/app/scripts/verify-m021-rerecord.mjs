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
const out = resolve(appRoot, 'evidence/m021-r8-rerecord'); await mkdir(out, { recursive: true });
const bundled = await m021LocalAssets(process.argv.includes('--baseline') ? resolve(appRoot,'dist-m021-r8-local') : resolve(appRoot,'dist-m021-r8-rerecord-local'));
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
      return { snapshot: v.envelope.snapshot, blobs: await Promise.all([...v.blobs].map(async ([key, v]) => ({ key, bytes: v.bytes.byteLength, hash: Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', v.bytes))).join(',') }))) };
    } finally { s.close(); }
  });
}
async function press() {
  await page.waitForFunction(() => !document.querySelector('[data-testid="record-button"]')?.disabled);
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
      const recorder = new Target(...args); __mic.encoders.push(recorder); return recorder;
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

  await by('start-button').click(); await phase('ready');
  await page.waitForFunction(() => document.querySelector('[data-testid="page-viewport"]')?.dataset.transition !== 'running');
  await capture(1000); await waitJobs(1); await capture(1000); await waitJobs(2);
  for (const job of jobs.values()) Object.assign(job,{state:'failed',outcome:'failed',error:{code:'ASR_NO_SPEECH'}});
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid^="rerecord-"]')].filter(b=>!b.disabled).length===2);
  const ids=await page.locator('[data-pending-id]').evaluateAll(nodes=>nodes.map(n=>n.dataset.pendingId));
  const original=await stored();
  check('two failed pending audio items reproduced', original.snapshot.session.pendingCaptures.length===2 && original.blobs.length===2);
  check('new recording remains blocked until a target is selected',await by('record-button').isDisabled());
  await by('rerecord-'+ids[0]).click();
  await page.waitForTimeout(200);
  check('selecting first failed card unlocks recording despite second error',!await by('record-button').isDisabled());
  await by('rerecord-'+ids[1]).click();
  await press(); await page.waitForTimeout(250); await release();
  check('switch target then short cancel preserves both original audio hashes',JSON.stringify((await stored()).blobs)===JSON.stringify(original.blobs));
  check('short cancel restores both original attempts',JSON.stringify((await stored()).snapshot.session.pendingCaptures)===JSON.stringify(original.snapshot.session.pendingCaptures));
  await by('rerecord-'+ids[0]).click(); await capture(1000); await waitJobs(3);
  const first=[...jobs.values()][2]; first.state='succeeded';first.result={text:'虚构第一条重录成功'};
  await page.waitForFunction(()=>document.querySelectorAll('[data-record-id]:not([data-pending-id])').length===1);
  const afterFirst=await stored();
  check('first rerecord resolves only chosen draft',afterFirst.snapshot.records.length===1 && afterFirst.snapshot.session.pendingCaptures.length===1 && afterFirst.snapshot.session.pendingCaptures[0].draftId===ids[1]);
  check('first rerecord retains original order',afterFirst.snapshot.records[0].captureOrder===original.snapshot.session.pendingCaptures[0].captureOrder);
  await by('rerecord-'+ids[1]).click(); await capture(1000); await waitJobs(4);
  const second=[...jobs.values()][3];second.state='succeeded';second.result={text:'虚构第二条重录成功'};
  await page.waitForFunction(()=>document.querySelectorAll('[data-record-id]:not([data-pending-id])').length===2);
  const final=await stored();
  check('both errors resolve and normal capture is available',final.snapshot.session.pendingCaptures.length===0&&!await by('record-button').isDisabled());
  check('all original audio bytes retained after rerecord',original.blobs.every(b=>final.blobs.some(v=>v.key===b.key&&v.hash===b.hash)));
  await page.reload(); await by('record-button').waitFor();
  check('reload preserves repaired records and all audio bytes',JSON.stringify((await stored()).snapshot.records)===JSON.stringify(final.snapshot.records)&&JSON.stringify((await stored()).blobs)===JSON.stringify(final.blobs));
  check('no browser errors or external calls',!report.errors.length&&!report.externalRequests.length);
} catch(error) { report.errors.push(error.stack);process.exitCode=1; }
finally { await context?.close();runtime.server.closeAllConnections();await new Promise(r=>runtime.server.close(r));report.passed=!report.errors.length&&report.checks.every(c=>c.pass);await writeFile(resolve(out,process.argv.includes('--baseline')?'baseline.json':'verification.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report)); }
