import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { appRoot, hash, validateManifest } from './files.mjs';
import { createLocalServer } from './serve-m011-local.mjs';
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const report = { checkedAt: new Date().toISOString(), entries: [], checks: [], limitations: ['Runtime page render only: no physical microphone, user browser data, or phone was accessed.'] };
const check = (name, passed) => { report.checks.push({ name, passed }); assert(passed, name); };
const local = validateManifest(JSON.parse(await readFile(resolve(appRoot, 'dist-local/build-manifest.json'), 'utf8')));
const accepted = validateManifest(JSON.parse(await readFile(resolve(appRoot, 'revisions/m012-ui-accepted/dist/build-manifest.json'), 'utf8')));
for (const [origin, manifest, root] of [['http://127.0.0.1:4183', local, 'local-recording.html'], ['http://127.0.0.1:4185', accepted, 'm012.html'], ['http://172.31.216.141:4186', accepted, 'm012.html']]) {
  const rows = await Promise.all(Object.entries(manifest.files).map(async ([name, fingerprint]) => {
    const response = await fetch(origin + '/' + name), bytes = new Uint8Array(await response.arrayBuffer());
    const runtimeHash = response.headers.get(root === 'local-recording.html' ? 'x-kdl-build-sha256' : 'x-kdl-source-sha256');
    assert(response.ok && hash(bytes) === fingerprint && runtimeHash === manifest.sha256, `${origin}/${name}`);
    return name;
  }));
  const response = await fetch(origin + '/'); assert.equal(hash(new Uint8Array(await response.arrayBuffer())), manifest.files[root]);
  report.entries.push({ origin, sha256: manifest.sha256, matchedAssets: rows.length, entry: root });
}
check('accepted UI snapshot remains the exact previously accepted build', accepted.sha256 === '4df80122c5b89723e9af54f4437ab6c8ecd7f50f00aa5051ea06338f888b50f4');
check('MCP demo entry still resolves to that accepted build', hash(await readFile(resolve(appRoot, 'dist/m012.html'))) === accepted.files['m012.html'] && JSON.parse(await readFile(resolve(appRoot, 'dist/build-manifest.json'), 'utf8')).sha256 === accepted.sha256);
const rootResponse = await fetch('http://127.0.0.1:4183/');
check('real endpoint permits same-origin microphone and blob media, denies connections', rootResponse.headers.get('permissions-policy').includes('microphone=(self)') && rootResponse.headers.get('content-security-policy').includes('media-src blob:') && rootResponse.headers.get('content-security-policy').includes("connect-src 'none'"));
check('runtime rejects write requests and non-public files', (await fetch('http://127.0.0.1:4183/', { method: 'POST' })).status === 405 && (await fetch('http://127.0.0.1:4183/.co-creation/workflow.json')).status === 404);
await assert.rejects(createLocalServer({ recording: true, host: '172.31.216.141' })); check('recording mode refuses a LAN binding', true);
const demo = await createLocalServer({ demoOnly: true }); await new Promise(done => demo.listen(0, '127.0.0.1', done));
try {
  const origin = `http://127.0.0.1:${demo.address().port}`;
  check('UI-only server omits recording and data modules', (await fetch(origin + '/recording/media-recorder.mjs')).status === 404 && (await fetch(origin + '/local-recording.html')).status === 404 && (await fetch(origin + '/data/observation-service.mjs')).status === 404 && (await fetch(origin + '/')).headers.get('permissions-policy').includes('microphone=()'));
} finally { await new Promise(done => demo.close(done)); }
const browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  await context.addInitScript(() => { window.__micCalls = 0; navigator.mediaDevices.getUserMedia = async () => { window.__micCalls++; throw new Error('Microphone must not be requested by a runtime render check'); }; });
  const p = await context.newPage(), errors = []; p.on('pageerror', e => errors.push(e.message));
  await p.goto('http://127.0.0.1:4183/'); await p.waitForFunction(() => document.querySelector('[data-testid="page-viewport"]')?.dataset.phase === 'empty');
  check('actual running recording entry renders without requesting microphone', await p.evaluate(() => window.__micCalls === 0) && !errors.length && await p.getByTestId('start-button').count() === 1);
  await p.screenshot({ path: resolve(appRoot, 'evidence/m012-real/runtime/home.png') });
  await context.close();
} finally { await browser.close(); }
report.passed = true; await writeFile(resolve(appRoot, 'evidence/m012-real/runtime-results.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report));
