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
const out = resolve(appRoot, 'evidence/m021-r8-real'); await mkdir(out, { recursive: true });
const bundled = await m021LocalAssets(resolve(appRoot,'dist-m021-r8-local'));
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
  await page.evaluate(() => { window.__failPreparation = true; }); await by('start-button').click(); await page.waitForTimeout(200);
  check('Go preparation failure stays home, releases all input and creates no class', await by('home-shell').isVisible() && !(await stored()) && await page.evaluate(() => __mic.streams.every(s => s.getTracks().every(t => t.readyState === 'ended'))));
  await by('start-button').click(); await phase('ready');
  await page.waitForFunction(() => document.querySelector('[data-testid="page-viewport"]')?.dataset.transition !== 'running');

  // Seed explicitly fictional missing-audio records via the real data service;
  // these only fill the list. Subsequent captures use native MediaRecorder.
  await page.evaluate(async()=>{
    const {openObservationStore}=await import('/data/indexeddb-store.mjs');
    const {createObservationService}=await import('/data/observation-service.mjs');
    const store=await openObservationStore(), data=createObservationService(store,{schemaVersion:'1.4'});
    try { const id=(await store.listSessionIds())[0];
      const run=(type,args={})=>data.execute(id,{type,operationId:crypto.randomUUID(),...args});
      for(let n=1;n<=20;n++) {
        const ref=(await run('beginCapture')).result;
        await run('captureUnavailable',{...ref,endReason:'start_failed'});
        await run('manualText',{...ref,text:'虚构长列表第'+n+'条：练习传球与接球，仅用于布局验证。',confirmed:true,confirmedAudioMissing:true});
      }
    } finally {store.close();}
  });
  await page.reload();await phase('unprepared');await by('record-button').click();await phase('ready');
  check('real IndexedDB recovers 20 fictional long-list records',(await stored()).snapshot.records.length===20);
  const baseline=(await stored()).snapshot.records;
  const firstIds=await capture();await waitJobs(1);await countPaint(1);
  await capture();await waitJobs(2);await countPaint(2);
  const [first,second]=[...jobs.values()];
  second.state='succeeded';second.result={text:'虚构第22条长原文。'.repeat(25)};
  await page.waitForTimeout(750);
  check('out-of-order reply waits for original capture sequence',(await stored()).snapshot.records.length===20);
  async function traceStart(){await page.evaluate(()=>{
    const list=document.querySelector('[data-testid="observation-records"]');list.scrollTop=list.scrollHeight;
    window.__trace={active:true,gaps:[]};
    function tick(){if(!__trace.active)return;__trace.gaps.push(list.scrollHeight-list.clientHeight-list.scrollTop);requestAnimationFrame(tick);}requestAnimationFrame(tick);
  });}
  async function traceEnd(){return await page.evaluate(()=>{__trace.active=false;return {maxGap:Math.max(...__trace.gaps),finalGap:__trace.gaps.at(-1),frames:__trace.gaps.length};});}
  await traceStart();first.state='succeeded';first.result={text:'虚构第21条长原文。'.repeat(18)};
  await page.waitForFunction(()=>document.querySelectorAll('[data-record-id]:not([data-pending-id])').length===22&&!document.querySelector('.m021-paint-card'));
  await page.waitForTimeout(700);report.concurrentTrace=await traceEnd();
  check('real long-list ASR completion stays at latest card every frame',report.concurrentTrace.maxGap<=3&&report.concurrentTrace.frames>5);
  check('ASR records preserve upload bytes and ordered original text',first.uploadHash===first.sourceSha256&&second.uploadHash===second.sourceSha256&&(await stored()).snapshot.records.slice(-2).map(r=>r.rawText).join('|')===first.result.text+'|'+second.result.text);
  await page.screenshot({path:resolve(out,'latest-real-concurrent.png')});
  await capture();await waitJobs(3);await countPaint(1);await page.waitForTimeout(350);
  await by('observation-records').evaluate(e=>{e.scrollTop=0;});
  const third=[...jobs.values()][2];third.state='succeeded';third.result={text:'虚构第23条：主动浏览旧卡片时转写完成。'};
  await page.waitForFunction(()=>document.querySelectorAll('[data-record-id]:not([data-pending-id])').length===23);
  await page.waitForTimeout(700);
  check('real ASR result does not interrupt reading earlier records',await by('observation-records').evaluate(e=>e.scrollTop<3));
  await page.setViewportSize({width:320,height:568});await page.emulateMedia({reducedMotion:'reduce'});
  await capture();await waitJobs(4);await countPaint(1);await page.waitForTimeout(350);
  await traceStart();const fourth=[...jobs.values()][3];fourth.state='succeeded';fourth.result={text:'虚构第24条小屏长原文。'.repeat(30)};
  await page.waitForFunction(()=>document.querySelectorAll('[data-record-id]:not([data-pending-id])').length===24&&!document.querySelector('.m021-paint-card'));
  await page.waitForTimeout(650);report.reducedTrace=await traceEnd();
  check('small-screen reduced-motion real completion stays at bottom',report.reducedTrace.maxGap<=3);
  check('long real cards do not overflow horizontally',await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  check('earlier fictional records are byte-for-byte unchanged',JSON.stringify((await stored()).snapshot.records.slice(0,20))===JSON.stringify(baseline));
  const completed=await stored();await page.reload();await by('record-button').waitFor();
  check('reload retains all completed records and original audio references',JSON.stringify((await stored()).snapshot.records)===JSON.stringify(completed.snapshot.records)&&JSON.stringify((await stored()).blobs)===JSON.stringify(completed.blobs));
  await page.screenshot({path:resolve(out,'latest-real-small.png')});
  check('no browser errors or external requests',!report.errors.length&&!report.externalRequests.length);
} catch (error) { report.errors.push(error.stack); process.exitCode = 1; if (page) await page.screenshot({ path: resolve(out, 'latest-real-failure.png') }).catch(() => {}); }
finally {
  await context?.close(); runtime.server.closeAllConnections(); await new Promise(r => runtime.server.close(r));
  report.passed = !report.errors.length && report.checks.every(c => c.pass); await writeFile(resolve(out, 'latest-real-results.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report));
}
