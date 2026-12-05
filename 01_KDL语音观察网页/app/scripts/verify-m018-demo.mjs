import { createRequire } from 'node:module';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot, hash, validateManifest } from './files.mjs';
import { createM018Server } from './m018-demo.mjs';
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');

const out = resolve(appRoot, 'evidence/m018-r1'); await mkdir(resolve(out, 'screenshots'), { recursive: true });
const { server, manifest } = await createM018Server(); await new Promise(done => server.listen(0, '127.0.0.1', done));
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
  for (const scenario of ['blocked','ready','saving','failed','unknown','conflict','confirmed','due','recovering','recovered']) {
    await go(page, scenario);
    await by(page,'confirmation-card').scrollIntoViewIfNeeded();
    check(scenario+': expected state', await by(page,'confirmation-card').getAttribute('data-state') === scenario.replace('recovered','confirmed').replace('due','confirmed'));
    check(scenario+': live status', await by(page,'confirmation-status').getAttribute('aria-live')==='polite');
    check(scenario+': no deletion', await page.locator('[data-testid="delete-audio"]').count()===0);
    await screenshot(page,scenario);
    if(scenario==='blocked') check('blocked cannot confirm',await by(page,'confirm-files').isDisabled());
    if(scenario==='ready'||scenario==='failed') { await by(page,'confirm-files').click(); check('saving prevents duplicate',await by(page,'confirmation-card').getAttribute('data-state')==='saving'); await page.waitForTimeout(700); check('explicit confirmation succeeds',await by(page,'confirmation-card').getAttribute('data-state')==='confirmed'); }
    if(scenario==='unknown') { await by(page,'query-confirmation').click(); check('read-only query returns ready',await by(page,'confirmation-card').getAttribute('data-state')==='ready'); }
    if(scenario==='conflict') { await by(page,'latest-confirmation').click(); check('conflict latest',await by(page,'confirmation-card').getAttribute('data-state')==='ready'); }
    if(scenario==='due') { await by(page,'export-close').click(); check('due visible outside panel',await by(page,'retention-reminder').isVisible()); }
  }
  for(const [width,font,reduced] of [[320,100,false],[390,100,false],[430,100,false],[768,100,false],[390,200,false],[390,100,true]]) {
    const p=await pageFor(width,844,reduced); await go(p,'ready');
    if(font===200) await p.evaluate(()=>document.documentElement.style.fontSize='200%');
    await by(p,'confirm-files').scrollIntoViewIfNeeded();
    const box=await geometry(p); check(width+'/'+font+': no overflow',box.scrollWidth<=width);
    check(width+'/'+font+': 48px accessible',await by(p,'confirm-files').evaluate(n=>n.getBoundingClientRect().height>=48));
    await by(p,'confirm-files').focus(); await p.keyboard.press('Enter'); await p.waitForTimeout(700);
    check(width+'/'+font+': keyboard confirms',await by(p,'confirmation-card').getAttribute('data-state')==='confirmed');
    await screenshot(p,'responsive-'+width+'-'+font+'-'+reduced);
  }

  const headers = await fetch(origin).then(response => Object.fromEntries(response.headers));
  check('server blocks network and microphone and identifies build', headers['content-security-policy'].includes("connect-src 'none'") && headers['permissions-policy'].includes('microphone=()') && headers['x-kdl-demo'] === 'M018-ledger-export-r1' && headers['x-kdl-source-sha256'] === manifest.sha256);
  for (const path of ['/api/v1/asr/jobs', '/data/indexeddb-store.mjs', '/.env', '/build-manifest.json']) check(`private route ${path} excluded`, (await fetch(origin + path)).status === 404);
  check('static server rejects submission', (await fetch(origin, { method: 'POST', body: 'test' })).status === 405);

  const built = validateManifest(JSON.parse(await readFile(resolve(appRoot, 'dist-m018/build-manifest.json'), 'utf8')));
  check('Demo graph excludes product data, recording and backend modules', !Object.keys(built.files).some(name => /^(?:data|recording|transcription|backend)\//.test(name)), Object.keys(built.files));
  for (const [name, expected] of Object.entries(built.files)) check(`manifest byte match: ${name}`, hash(await readFile(resolve(appRoot, 'dist-m018', name))) === expected);
  const source = (await Promise.all(Object.keys(built.files).filter(name => /\.(?:html|css|js|mjs)$/.test(name)).map(name => readFile(resolve(appRoot, 'dist-m018', name), 'utf8')))).join('\n');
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
