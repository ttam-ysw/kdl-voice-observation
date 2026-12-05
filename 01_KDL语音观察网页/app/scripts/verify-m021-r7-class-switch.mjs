import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { m021LocalAssets } from './m021-local.mjs';
import { appRoot } from './files.mjs';
import { createM014Server } from '../backend/m014-server.mjs';
import { asrConfiguration } from '../config/asr.mjs';

const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const out = resolve(appRoot, 'evidence/m021-r7-real/class-switch');
await mkdir(out, { recursive: true });
const bundled = await m021LocalAssets(resolve(appRoot,'dist-m021-r7-local')), submissions = [], connections = [], errors = [];
const configuration = { ...asrConfiguration(), enabled: true, ready: true, code: null,
  apiKey: 'public-test-credential-not-a-secret', clientToken: 'public-test-client-token-not-a-secret' };
const runtime = createM014Server({ port: 0, ...bundled, configuration,
  authorization: { enabled: true, remaining: () => 200 - submissions.length, allow: (ticket, metadata) => submissions.push({ ticket, sessionId: metadata.sessionId }) },
  dependencies: { validateAudio: async bytes => ({ bytes: Buffer.from(bytes), evidence: {} }),
    transcribe: async () => ({ text: `虚构第${submissions.length}节观察原句。` }) } });
await new Promise(r => runtime.server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${runtime.server.address().port}`;
let browser, page;
const report = { checkedAt: new Date().toISOString(), buildSha256: bundled.manifest.sha256, checks: [], errors,
  paidCalls: 0, limitations: ['Independent desktop Chrome with synthetic microphone and in-process synthetic recognition; real gateway, HTTP cookies, session lifecycle and IndexedDB. Not cloud ASR or phone hardware evidence.'] };
function check(name, pass) { report.checks.push({ name, pass: !!pass }); console.log(`${pass ? 'PASS' : 'FAIL'} ${name}`); if (!pass) throw Error(name); }
try {
  browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const context = await browser.newContext({ permissions: ['microphone'], viewport: { width: 430, height: 932 } });
  page = await context.newPage(); page.setDefaultTimeout(12000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('response', async response => {
    if (response.url().endsWith('/api/m014/connect')) {
      const value = await response.json(); connections.push({ status: response.status(), ready: value.ready, grantId: value.grantId, sessionId: value.sessionId });
    }
  });
  page.on('request', request => { if (!request.url().startsWith(origin) && !request.url().startsWith('blob:')) errors.push('Unexpected external request'); });
  const by = id => page.getByTestId(id);
  await page.goto(origin);
  for (let lesson = 1; lesson <= 3; lesson++) {
    await page.waitForFunction(() => { const form = document.querySelector('[data-testid="home-form"]'); return form && !form.inert; });
    await by('observer-input').fill('虚构观察员'); await by('target-input').fill(`虚构课堂${lesson}`);
    await by('start-button').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="recorder"]')?.dataset.phase === 'ready'
      && document.querySelector('[data-testid="page-viewport"]')?.dataset.transition !== 'running');
    check(`class ${lesson} receives its own ready connection`, connections.at(-1)?.ready === true && connections.at(-1)?.status === 200);
    if (lesson === 2) {
      const before = connections.at(-1); await page.reload();
      await page.waitForFunction(() => !!document.querySelector('[data-testid="m021-workspace"]'));
      await page.waitForTimeout(150);
      check('refresh of second class retains the same grant', connections.at(-1)?.grantId === before.grantId && connections.at(-1)?.ready === true);
      await by('record-button').click();
      await page.waitForFunction(() => document.querySelector('[data-testid="recorder"]')?.dataset.phase === 'ready');
    }
    const box = await by('record-button').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
    await page.waitForFunction(() => document.querySelector('[data-testid="recorder"]')?.dataset.phase === 'recording');
    await page.waitForTimeout(1000); await page.mouse.up();
    await page.waitForFunction(() => document.querySelectorAll('[data-record-id]:not([data-pending-id])').length === 1);
    check(`class ${lesson} saves an actual original-audio record through the gateway`, submissions.length === lesson
      && await page.locator('[data-record-id]:not([data-pending-id])').innerText().then(text => text.includes(`虚构第${lesson}节观察原句。`)));
    await by('end-observation').click(); await by('confirm-end').click(); await by('export-close').click();
    await by('new-class').waitFor({ state: 'visible' });
    check(`class ${lesson} ends and reaches the new-course action`, await by('new-class').isVisible());
    if (lesson < 3) await by('new-class').click();
  }
  check('three lessons use distinct session identities and grants', new Set(submissions.map(s => s.sessionId)).size === 3
    && new Set(connections.map(s => s.grantId)).size === 3);
  const persisted = await page.evaluate(async () => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs'); const store = await openObservationStore();
    try { const result = []; for (const id of await store.listSessionIds()) { const value = await store.read(id), s = value.envelope.snapshot;
      result.push({ status: s.session.sessionStatus, records: s.records.length, audioAssets: s.audioAssets.length, blobs: value.blobs.size }); } return result;
    } finally { store.close(); }
  });
  report.persisted = persisted;
  check('all three ended classrooms retain their own record and original audio', persisted.length === 3 && persisted.every(s => s.status === 'ended' && s.records === 1 && s.audioAssets === 1 && s.blobs >= 1));
  check('no browser errors or external calls', errors.length === 0);
  await page.screenshot({ path: resolve(out, 'third-class-ended.png') });
} catch (error) { errors.push(error.stack); process.exitCode = 1; await page?.screenshot({ path: resolve(out, 'failure.png') }).catch(() => {}); }
finally {
  await browser?.close(); runtime.server.closeAllConnections(); await new Promise(r => runtime.server.close(r));
  report.passed = errors.length === 0 && report.checks.every(c => c.pass);
  report.connections = connections.map(({ grantId, sessionId, ...safe }) => safe); report.syntheticUploads = submissions.length;
  await writeFile(resolve(out, 'browser-results.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
}
