import { request } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { appRoot, hash } from './files.mjs';
import { localRoot } from './build-m011-local.mjs';
const manifest = JSON.parse(await readFile(resolve(localRoot, 'build-manifest.json'), 'utf8'));
const uiOutput = resolve(appRoot, process.env.KDL_M011_EVIDENCE || 'evidence/m011-r9');
const localOutput = resolve(appRoot, process.env.KDL_M011_LOCAL_EVIDENCE || 'evidence/m011-r9/local');
await mkdir(uiOutput, { recursive: true }); await mkdir(localOutput, { recursive: true });
const demoUrl = process.env.KDL_M011_DEMO_URL || 'http://172.23.89.178:4184/';
const { chromium } = createRequire(import.meta.url)(resolve(process.env.KDL_TEST_MODULES || 'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules', 'playwright'));
const report = { checkedAt: new Date().toISOString(), buildSha256: manifest.sha256, endpoints: [], checks: [] };
const check = (name, pass) => { report.checks.push({ name, pass }); if (!pass) throw new Error(name); };
const get = url => new Promise((accept, reject) => {
  const req = request(url, { timeout: 4000 }, res => {
    const chunks = []; res.on('data', chunk => chunks.push(chunk)); res.on('end', () => accept({ status: res.statusCode, headers: res.headers, bytes: Buffer.concat(chunks) }));
  }); req.on('timeout', () => req.destroy(new Error('timeout'))); req.on('error', reject); req.end();
});
const browser = await chromium.launch({ executablePath: process.env.KDL_TEST_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
try {
  for (const [url, demoOnly, mode] of [['http://127.0.0.1:4183/', false, 'M011-local-session'], [demoUrl, true, 'M011-iteration-9-ui']]) {
    const entry = await get(url); check(`${mode} root and immutable build header`, entry.status === 200 && entry.headers['x-kdl-build-sha256'] === manifest.sha256 && entry.headers['x-kdl-mode'] === mode);
    let verified = 0;
    for (const [name, sha] of Object.entries(manifest.files)) {
      const response = await get(new URL(name, url));
      if (demoOnly && (name.startsWith('data/') || name.startsWith('local'))) check(`${mode} denies ${name}`, response.status === 404);
      else { check(`${mode} exact bytes ${name}`, response.status === 200 && hash(response.bytes) === sha); verified++; }
    }
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    const page = await context.newPage(); await page.goto(demoOnly ? url + '?scenario=many-records' : url); await page.getByTestId(demoOnly ? 'observation-records' : 'observer-input').waitFor();
    check(`${mode} actual served entry renders`, await page.getByTestId(demoOnly ? 'edit-17' : 'start-button').count() === 1);
    await page.screenshot({ path: resolve(demoOnly ? uiOutput : localOutput, demoOnly ? 'served-4184.png' : 'served-4183.png') });
    if (demoOnly) {
      await page.goto(url);
      await page.getByTestId('observer-input').fill('虚构入口测试'); await page.getByTestId('target-input').fill('虚构绿2'); await page.getByTestId('start-button').click();
      await page.waitForFunction(() => document.querySelector('[data-testid="page-viewport"]')?.dataset.phase === 'observing');
      const record = page.getByTestId('record-button');
      check('served LAN Go offers hold-to-talk instead of unopened recording', await record.isEnabled() && await record.innerText() === '按住说话');
      const box = await record.boundingBox(); await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
      check('served LAN first press immediately runs the recording demo', await page.locator('.obs-recorder').getAttribute('data-recording') === 'true');
      await page.waitForTimeout(950); await page.mouse.up(); await page.getByTestId('record-1').waitFor();
      check('served LAN release creates an editable fixture card', await page.getByTestId('edit-1').isVisible() && (await page.getByTestId('record-1').innerText()).includes('虚构绿2'));
      await page.screenshot({ path: resolve(uiOutput, 'served-go-record-card.png') });
    }
    await context.close(); report.endpoints.push({ url, mode, verifiedAssets: verified });
  }
  report.passed = true;
} finally { await browser.close(); await writeFile(resolve(localOutput, 'preview-results.json'), JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify({ passed: report.passed, endpoints: report.endpoints, checks: report.checks.length }, null, 2));
