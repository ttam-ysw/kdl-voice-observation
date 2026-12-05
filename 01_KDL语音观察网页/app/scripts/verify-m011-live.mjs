import { request } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { appRoot, hash } from './files.mjs';
const origin = process.argv.find(arg => arg.startsWith('--origin='))?.slice(9) || 'http://192.168.1.24:4180';
const url = new URL(origin); if (!/^192\.168\.\d+\.\d+$/.test(url.hostname) || url.protocol !== 'http:') throw new Error('Expected local network preview.');
const manifest = JSON.parse(await readFile(resolve(appRoot, 'dist/build-manifest.json'), 'utf8'));
const report = { checkedAt: new Date().toISOString(), origin, sourceFingerprint: manifest.sha256, checks: [], errors: [], limitations: ['Requests and browser were run on this desktop through its LAN interface. Phone accessibility and physical touch behavior still require user experience.'] };
const get = (path, options = {}) => new Promise((done, reject) => {
  const req = request(new URL(path, origin), { ...options, timeout: 5000 }, res => { const chunks = []; res.on('data', chunk => chunks.push(chunk)); res.on('end', () => done({ status: res.statusCode, headers: res.headers, bytes: Buffer.concat(chunks) })); });
  req.on('error', reject); req.on('timeout', () => req.destroy(new Error('Timeout'))); req.end();
});
const check = (name, pass, details) => report.checks.push({ name, pass: Boolean(pass), details });
const root = await get('/');
check('root serves verified M011 entry', root.status === 200 && hash(root.bytes) === manifest.files['m011.html'] && root.headers['x-kdl-source-sha256'] === manifest.sha256);
for (const [name, sha] of Object.entries(manifest.files)) { const response = await get('/' + name); check(`asset ${name}`, response.status === 200 && hash(response.bytes) === sha); }
check('no microphone or network permission', /microphone=\(\)/.test(root.headers['permissions-policy']) && /connect-src 'none'/.test(root.headers['content-security-policy']));
for (const path of ['/.co-creation/workflow.json', '/data/indexeddb-store.mjs', '/approval/test', '/build-manifest.json', '/.env', '/..%5cdata/contract.mjs']) check(`private or nonpublic path refused: ${path}`, (await get(path)).status === 404);
check('POST refused', (await get('/', { method: 'POST' })).status === 405);
check('unrecognized Host refused', (await get('/', { headers: { Host: 'untrusted.invalid' } })).status === 403);
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  page.on('pageerror', error => report.errors.push(error.message));
  await page.goto(origin + '/?scenario=editor'); await page.getByTestId('edit-1').click();
  await page.waitForFunction(() => document.querySelector('dialog')?.dataset.morph === 'open');
  check('live entry displays the new compact editor', await page.locator('dialog .obs-save-check').count() === 1 && await page.getByRole('button', { name: '关闭弹层' }).count() === 0);
  await page.screenshot({ path: resolve(appRoot, 'evidence/m011/screenshots/live-lan-editor.png') });
  await page.keyboard.press('Escape'); await page.getByTestId('details-1').click();
  check('live entry displays renamed original reader', await page.locator('dialog').count() === 1 && await page.getByRole('button', { name: '查看第 1 条原文修订', exact: true }).count() === 1);
} finally { await browser.close(); }
const oldRoot = await new Promise((done, reject) => { const req = request('http://192.168.1.24:4179/', res => { const chunks = []; res.on('data', value => chunks.push(value)); res.on('end', () => done(Buffer.concat(chunks))); }); req.on('error', reject); req.end(); });
const oldManifest = JSON.parse(await readFile(resolve(appRoot, 'revisions/m009-accepted/dist/build-manifest.json'), 'utf8'));
check('old accepted phone entry remains unchanged', hash(oldRoot) === oldManifest.files['index.html']);
report.passed = report.checks.every(item => item.pass) && !report.errors.length;
await writeFile(resolve(appRoot, 'evidence/m011/live-results.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ passed: report.passed, origin, checks: report.checks.length, failures: report.checks.filter(item => !item.pass), errors: report.errors })); if (!report.passed) process.exitCode = 1;
