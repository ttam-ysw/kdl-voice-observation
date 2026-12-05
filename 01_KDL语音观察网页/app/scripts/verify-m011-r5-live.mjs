import { request } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { appRoot, hash } from './files.mjs';
const origin = process.argv.find(arg => arg.startsWith('--origin='))?.slice(9) || 'http://192.168.1.24:4182';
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
  
  await page.goto(origin + '/');
  await page.waitForFunction(() => document.querySelector('[data-testid="page-viewport"]')?.dataset.phase === 'empty');
  const capabilities = await page.evaluate(() => ({ secure: isSecureContext, uuid: typeof crypto.randomUUID, randomValues: typeof crypto.getRandomValues }));
  check('same insecure LAN context reproduces UUID capability boundary', !capabilities.secure && capabilities.uuid === 'undefined' && capabilities.randomValues === 'function', capabilities);
  await page.getByTestId('observer-input').fill('虚构手机入口验证');
  await page.getByTestId('target-input').fill('虚构蓝3');
  await page.getByTestId('start-button').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="page-viewport"]')?.dataset.page === 'observation');
  const firstId = await page.getByTestId('observation-page').getAttribute('data-session-id');
  check('LAN Go creates and opens observation successfully', /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(firstId));
  await page.screenshot({ path: resolve(appRoot, 'evidence/m011-r5/screenshots/live-lan-observation.png') });
  await page.getByTestId('end-observation').click();
  await page.getByTestId('export-panel').waitFor();
  check('LAN End opens save page', await page.getByTestId('export-ledger').isVisible());
  await page.screenshot({ path: resolve(appRoot, 'evidence/m011-r5/screenshots/live-lan-save.png') });
  await page.getByTestId('export-close').click(); await page.getByTestId('new-class').click();
  await page.getByTestId('observer-input').fill('虚构下一场'); await page.getByTestId('target-input').fill('虚构红5');
  await page.getByTestId('start-button').click(); await page.getByTestId('observation-page').waitFor();
  check('LAN next class has a separate UUID and preserves ended class', await page.getByTestId('observation-page').getAttribute('data-session-id') !== firstId && /：2 场 · 已结束 1 场/.test(await page.getByTestId('m011-retained').innerText()));
  await page.reload(); await page.getByTestId('home-shell').waitFor();
  check('LAN actual reload clears mock state', await page.getByTestId('observer-input').inputValue() === '');
  await page.goto(origin + '/?scenario=editor'); await page.getByTestId('edit-1').click();
  await page.waitForFunction(() => document.querySelector('dialog')?.dataset.morph === 'open');
  check('live entry displays the new compact editor', await page.locator('dialog .obs-save-check').count() === 1 && await page.getByRole('button', { name: '关闭弹层' }).count() === 0);
  await page.screenshot({ path: resolve(appRoot, 'evidence/m011-r5/screenshots/live-lan-editor.png') });
  await page.keyboard.press('Escape'); await page.getByTestId('details-1').click();
  check('live entry displays renamed original reader', await page.locator('dialog').count() === 1 && await page.getByRole('button', { name: '查看第 1 条原文修订', exact: true }).count() === 1);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto(origin + '/?scenario=many-records'); await page.getByTestId('record-button').waitFor(); await page.waitForTimeout(300);
  await page.getByTestId('observation-records').evaluate(node => node.scrollTop = 0);
  const recordButton = await page.getByTestId('record-button').boundingBox();
  await page.mouse.move(recordButton.x + recordButton.width / 2, recordButton.y + recordButton.height / 2); await page.mouse.down(); await page.waitForTimeout(920);
  const oval = await page.evaluate(() => {
    const glow = document.querySelector('.obs-recorder-glow'), r = glow.getBoundingClientRect(), wave = document.querySelector('.obs-recorder .press-copy .obs-wave') || document.querySelector('.obs-wave');
    const norms = [...wave.children].flatMap(node => { const b = node.getBoundingClientRect(); return [b.left, b.right].flatMap(x => [b.top, b.bottom].map(y => ((x - (r.left + r.right)/2)/(r.width/2))**2 + ((y - (r.top + r.bottom)/2)/(r.height/2))**2)); });
    return { maximum: Math.max(...norms), barCount: wave.children.length, radius: getComputedStyle(glow).borderRadius, top: r.top, bottom: r.bottom };
  });
  check('live recording uses a complete ellipse around every waveform bar', oval.maximum < .82 && oval.barCount === 47 && oval.radius === '50%' && oval.top >= 0 && oval.bottom <= 844, oval);
  await page.screenshot({ path: resolve(appRoot, 'evidence/m011-r5/screenshots/live-lan-oval.png') });
  await page.mouse.up();
  const atBottom = () => page.getByTestId('observation-records').evaluate(node => Math.abs(node.scrollHeight - node.clientHeight - node.scrollTop) < 2);
  check('live release immediately jumps to the newest card', await atBottom());
  await page.getByTestId('record-25').waitFor(); await page.waitForFunction(() => !document.querySelector('[data-testid="record-25"]')?.dataset.recovery);
  check('live latest record settles at the bottom inside the fixed record canvas', await atBottom() && await page.evaluate(() => {
    const r = document.querySelector('[data-testid="record-25"]').getBoundingClientRect(), list = document.querySelector('.obs-records').getBoundingClientRect();
    return r.top >= list.top && r.bottom <= list.bottom && scrollY === 0;
  }));
  await page.setViewportSize({ width: 296, height: 640 }); await page.goto(origin + '/?scenario=start-error');
  await page.waitForFunction(() => document.querySelector('[data-testid="page-viewport"]')?.dataset.phase === 'start-error');
  await page.getByTestId('start-button').click(); await page.waitForFunction(() => document.querySelectorAll('.flight-letter').length === 3);
  check('live narrow-screen flight keeps the original logo proportions in every keyframe', await page.evaluate(() => [...document.querySelectorAll('.flight-letter')].every(node => {
    const image = node.querySelector('img');
    return Math.abs(parseFloat(image.style.width) / parseFloat(image.style.height) - 1881/836) < .001 && node.getAnimations()[0].effect.getKeyframes().every(frame => { const m = new DOMMatrixReadOnly(frame.transform); return Math.abs(m.a - m.d) < .0001; });
  })));
  await page.waitForFunction(() => document.querySelector('[data-testid="page-viewport"]')?.dataset.transition !== 'running');
} finally { await browser.close(); }
const oldRoot = await new Promise((done, reject) => { const req = request('http://192.168.1.24:4179/', res => { const chunks = []; res.on('data', value => chunks.push(value)); res.on('end', () => done(Buffer.concat(chunks))); }); req.on('error', reject); req.end(); });
const oldManifest = JSON.parse(await readFile(resolve(appRoot, 'revisions/m009-accepted/dist/build-manifest.json'), 'utf8'));
check('old accepted phone entry remains unchanged', hash(oldRoot) === oldManifest.files['index.html']);
report.passed = report.checks.every(item => item.pass) && !report.errors.length;
await writeFile(resolve(appRoot, 'evidence/m011-r5/live-results.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ passed: report.passed, origin, checks: report.checks.length, failures: report.checks.filter(item => !item.pass), errors: report.errors })); if (!report.passed) process.exitCode = 1;
