import { createRequire } from 'node:module';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot, hash, validateManifest } from './files.mjs';
import { createM017Server } from './m017-demo.mjs';
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');

const out = resolve(appRoot, 'evidence/m017-r1'); await mkdir(resolve(out, 'screenshots'), { recursive: true });
const { server, manifest } = await createM017Server(); await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
const result = { sourceFingerprint: manifest.sha256, checks: [], errors: [], forbidden: [], externalRequests: [], screenshots: [], limitations: ['Fictitious memory-only UI Demo. No file generation, download, IndexedDB, microphone, backend, ASR, real-device or deployment verification.'] };
const check = (name, pass, details = null) => { result.checks.push({ name, pass: Boolean(pass), details }); if (!pass) console.error('FAIL', name, JSON.stringify(details)); };
const browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const contexts = [];
async function pageFor(width = 390, height = 844, reducedMotion = false) {
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: reducedMotion ? 'reduce' : 'no-preference' }); contexts.push(context);
  await context.addInitScript(() => {
    window.__forbidden = [];
    const deny = name => function () { window.__forbidden.push(name); throw new Error(`Forbidden demo effect: ${name}`); };
    for (const name of ['localStorage', 'sessionStorage', 'indexedDB']) Object.defineProperty(window, name, { configurable: true, get: deny(name) });
    window.fetch = deny('fetch'); window.WebSocket = deny('WebSocket'); window.XMLHttpRequest = deny('XHR'); navigator.sendBeacon = deny('beacon');
    if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = deny('microphone'); window.HTMLMediaElement.prototype.play = deny('media');
  });
  const page = await context.newPage(); page.setDefaultTimeout(10000);
  page.on('pageerror', error => result.errors.push(error.message));
  page.on('request', request => { if (!request.url().startsWith(origin + '/')) result.externalRequests.push(request.url()); });
  return page;
}
const by = (page, id) => page.getByTestId(id);
async function go(page, scenario) { await page.goto(`${origin}/?scenario=${scenario}`); await by(page, 'export-page').waitFor(); await page.waitForTimeout(120); }
async function screenshot(page, name) { const path = `screenshots/${name}.png`; await page.screenshot({ path: resolve(out, path) }); result.screenshots.push(path); }
async function geometry(page) { return page.evaluate(() => { const panel = document.querySelector('[data-testid="export-panel"]')?.getBoundingClientRect(); return { scrollWidth: document.documentElement.scrollWidth, width: innerWidth, scrollY, panel: panel ? { x: panel.x, right: panel.right, y: panel.y, bottom: panel.bottom } : null }; }); }

try {
  const page = await pageFor();
  for (const scenario of ['blocked','ready','preparing','failed','unknown','conflict','frozen','handed-off','incomplete','recovered']) {
    await go(page, scenario);
    check(scenario + ': visible shared audio card', await by(page,'export-audio-card').isVisible());
    if (scenario === 'preparing') check('direct preparation scenario retains preparation wording', (await by(page,'export-audio-status').innerText()).includes('正在准备原音') && await by(page,'export-audio-card').getAttribute('aria-busy') === 'true');
    check(scenario + ': no confirmation/cleanup buttons', await page.locator('[data-testid="confirm-export"], [data-testid="delete-audio"], [data-testid="manage-records"]').count()===0);
    if(scenario==='blocked') { check('ledger first lock', await by(page,'export-audio').isDisabled()); await by(page,'export-ledger').click(); await page.waitForTimeout(80); check('ledger handoff enables audio',await by(page,'export-audio').isEnabled()); }
    if(scenario==='ready' || scenario==='failed') { await by(page,'export-audio').click(); check('preparation prevents repeat',await by(page,'export-audio').isDisabled()); await page.waitForTimeout(750); check(scenario + ': handoff', (await by(page,'export-audio-status').innerText()).includes('已交给浏览器')); }
    if(scenario==='unknown') { check('unknown offers query',await by(page,'query-audio-operation').isVisible()); await by(page,'query-audio-operation').click(); await page.waitForTimeout(750); check('query does not deliver', (await by(page,'export-audio-status').innerText()).includes('等待交付')); }
    if(scenario==='conflict') { await by(page,'load-latest-audio').click(); check('conflict recovers latest', (await by(page,'export-audio-detail').innerText()).includes('已恢复')); }
    if(scenario==='incomplete') check('missing count explicit', (await by(page,'export-audio-detail').innerText()).includes('缺失 2 项') && (await by(page,'export-audio-status').innerText()).includes('但有缺失'));
    check(scenario + ': live status', await by(page,'export-audio-status').getAttribute('aria-live')==='polite');
    await screenshot(page,scenario);
  }
  await go(page,'ready'); await by(page,'export-close').click();
  check('close returns focus',await by(page,'export-continue').evaluate(n=>n===document.activeElement));
  await by(page,'export-continue').click(); check('open focuses heading',await page.locator('#m016-real-export-title').evaluate(n=>n===document.activeElement));
  check('audio target 48px',await by(page,'export-audio').evaluate(n=>n.getBoundingClientRect().height>=48));
  for (const [width, font, reduced] of [[320, 100, false], [390, 100, false], [430, 100, false], [768, 100, false], [390, 200, false], [390, 100, true]]) {
    const responsive = await pageFor(width, 844, reduced); await go(responsive, 'recovered');
    if (font === 200) await responsive.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
    const box = await geometry(responsive);
    check(`${width}/${font}/${reduced}: no horizontal overflow`, box.scrollWidth <= width && box.scrollY === 0, box);
    check(`${width}/${font}/${reduced}: panel remains inside viewport width`, box.panel && box.panel.x >= -1 && box.panel.right <= width + 1, box);
    await by(responsive,'export-audio').scrollIntoViewIfNeeded();
    check(width+'/'+font+': audio reachable by scrolling',await by(responsive,'export-audio').evaluate(n=>{const r=n.getBoundingClientRect();return r.top>=0 && r.bottom<=innerHeight;}));
    await by(responsive,'export-audio').click();
    check(width+'/'+font+': audio retry usable',await by(responsive,'export-audio-card').getAttribute('aria-busy')==='true');
    await responsive.waitForTimeout(750);
    await screenshot(responsive, `recovered-${width}-${font}-${reduced}`);
  }

  const headers = await fetch(origin).then(response => Object.fromEntries(response.headers));
  check('server blocks network and microphone and identifies build', headers['content-security-policy'].includes("connect-src 'none'") && headers['permissions-policy'].includes('microphone=()') && headers['x-kdl-demo'] === 'M017-ledger-export-r1' && headers['x-kdl-source-sha256'] === manifest.sha256);
  for (const path of ['/api/v1/asr/jobs', '/data/indexeddb-store.mjs', '/.env', '/build-manifest.json']) check(`private route ${path} excluded`, (await fetch(origin + path)).status === 404);
  check('static server rejects submission', (await fetch(origin, { method: 'POST', body: 'test' })).status === 405);

  const built = validateManifest(JSON.parse(await readFile(resolve(appRoot, 'dist-m017/build-manifest.json'), 'utf8')));
  check('Demo graph excludes product data, recording and backend modules', !Object.keys(built.files).some(name => /^(?:data|recording|transcription|backend)\//.test(name)), Object.keys(built.files));
  for (const [name, expected] of Object.entries(built.files)) check(`manifest byte match: ${name}`, hash(await readFile(resolve(appRoot, 'dist-m017', name))) === expected);
  const source = (await Promise.all(Object.keys(built.files).filter(name => /\.(?:html|css|js|mjs)$/.test(name)).map(name => readFile(resolve(appRoot, 'dist-m017', name), 'utf8')))).join('\n');
  for (const token of ['indexedDB', 'localStorage', 'sessionStorage', 'getUserMedia', 'MediaRecorder', 'XMLHttpRequest', 'WebSocket', '/api/v1/', 'fetch(']) check(`built Demo excludes active ${token}`, !source.includes(token) || token === 'indexedDB' && source.includes('不读写IndexedDB'));
} catch (error) {
  result.errors.push(error.stack); check('suite completed', false, error.message);
} finally {
  for (const context of contexts) { for (const page of context.pages()) result.forbidden.push(...await page.evaluate(() => window.__forbidden).catch(() => [])); await context.close(); }
  await browser.close(); await new Promise(done => server.close(done));
  check('no forbidden effects or external requests', !result.forbidden.length && !result.externalRequests.length && !result.errors.length, { forbidden: result.forbidden, externalRequests: result.externalRequests, errors: result.errors });
  result.passed = result.checks.every(item => item.pass); await writeFile(resolve(out, 'browser-results.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify({ passed: result.passed, checks: result.checks.length, failures: result.checks.filter(item => !item.pass), errors: result.errors })); if (!result.passed) process.exitCode = 1;
}
