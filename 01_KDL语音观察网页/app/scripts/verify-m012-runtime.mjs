import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { appRoot, hash, sourceFingerprint } from './files.mjs';
const origin = 'http://127.0.0.1:4185';
const manifest = JSON.parse(await readFile(resolve(appRoot, 'dist/build-manifest.json'), 'utf8'));
const result = { checkedAt: new Date().toISOString(), origin, entry: origin + '/m012.html', sha256: manifest.sha256, assets: [], errors: [] };
for (const [name, fingerprint] of Object.entries(manifest.files)) {
  const response = await fetch(origin + '/' + name), actual = hash(new Uint8Array(await response.arrayBuffer()));
  result.assets.push({ name, status: response.status, matches: response.status === 200 && actual === fingerprint });
}
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } }); const page = await context.newPage();
  page.on('pageerror', error => result.errors.push(error.message));
  const response = await page.goto(result.entry); await page.getByTestId('home-shell').waitFor();
  await page.waitForFunction(() => !document.querySelector('.home-form')?.inert && document.querySelector('[data-testid="page-viewport"]')?.dataset.phase === 'empty');
  result.microphonePolicy = response.headers()['permissions-policy'];
  await page.getByTestId('observer-input').fill('虚构甲'); await page.getByTestId('target-input').fill('虚构黄2'); await page.getByTestId('start-button').click();
  await page.getByTestId('observation-page').waitFor(); await page.waitForTimeout(2800);
  await page.getByTestId('record-button').click(); await page.waitForFunction(() => document.querySelector('.audio-observation')?.dataset.state === 'ready');
  await page.getByTestId('record-button').focus(); await page.keyboard.down(' '); await page.waitForTimeout(1000); await page.keyboard.up(' ');
  await page.waitForFunction(() => document.querySelector('.audio-capture-card')?.dataset.captureStatus === 'pending');
  result.liveFlow = await page.locator('.audio-capture-card').count() === 1 && await page.getByTestId('observation-summary').textContent() === '记录 0 · 待处理音频 1';
  await page.screenshot({ path: resolve(appRoot, 'evidence/m012-r1/screenshots/live-entry.png') });
  await context.close();
} finally { await browser.close(); }
result.sourceMatches = (await sourceFingerprint()).sha256 === manifest.sha256;
result.passed = result.sourceMatches && result.liveFlow && result.assets.every(a => a.matches) && !result.errors.length && result.microphonePolicy?.includes('microphone=()');
await writeFile(resolve(appRoot, 'evidence/m012-r1/runtime-results.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify({ passed: result.passed, assets: result.assets.length, sha256: manifest.sha256, entry: result.entry, errors: result.errors }));
if (!result.passed) process.exitCode = 1;
