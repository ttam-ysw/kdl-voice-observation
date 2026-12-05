import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot } from './files.mjs';
import { createM020Server } from './m020-demo.mjs';
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const out = resolve(appRoot, 'evidence/m020-layout'); await mkdir(out, { recursive: true });
const { server, manifest } = await createM020Server(); await new Promise(r => server.listen(0, '127.0.0.1', r)); const origin = `http://127.0.0.1:${server.address().port}`;
const report = { sha256: manifest.sha256, checks: [], errors: [], limitations: ['Desktop Chrome mobile viewport/touch emulation, not physical phone or keyboard evidence.'] };
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
try {
 for (const [width, height, font] of [[320,568,100],[390,844,100],[430,932,100],[768,1024,100],[844,390,100],[390,470,100],[390,844,200],[844,390,200]]) {
  const context = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' }); const page = await context.newPage(); page.on('pageerror', e => report.errors.push(e.message));
  for (const scene of ['home','m015-edited','ready']) {
   await page.goto(origin + '/?scenario=' + scene); if (font === 200) await page.evaluate(() => document.documentElement.style.fontSize = '200%'); await page.waitForTimeout(150);
   if (scene === 'home') { await page.getByTestId('observer-input').fill('虚构观察员'); await page.getByTestId('target-input').fill('虚构蓝3'); }
   if (scene === 'm015-edited') await page.getByTestId('edit-1').tap();
   if (scene === 'ready') { await page.getByTestId('cleanup-preview').tap(); await page.getByTestId('cleanup-confirm').scrollIntoViewIfNeeded(); }
   const ids = scene === 'home' ? ['observer-input','target-input','start-button'] : scene === 'm015-edited' ? ['observation-text-editor','save-record-text'] : ['cleanup-confirm','cleanup-cancel'];
   const bounds = [];
   for (const id of ids) {
    await page.getByTestId(id).scrollIntoViewIfNeeded();
    bounds.push(await page.getByTestId(id).evaluate(e => { const r=e.getBoundingClientRect(); const hit=document.elementFromPoint(r.x+r.width/2, r.y+r.height/2); return {id:e.dataset.testid,x:r.x,right:r.right,y:r.y,bottom:r.bottom,reachable:!!hit&&(e===hit||e.contains(hit))}; }));
   }
   const pass = await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth) && bounds.every(r=>r.x>=0&&r.right<=width+1&&r.y>=0&&r.bottom<=height+1&&r.reachable);
   report.checks.push({ name: scene+' '+width+'x'+height+' font'+font, pass, bounds }); await page.screenshot({ path: resolve(out, scene+'-'+width+'-'+height+'-'+font+'.png') });
  }
  await context.close();
 }
} catch (e) { report.errors.push(e.stack); }
finally { await browser.close(); await new Promise(r => server.close(r)); report.passed = !report.errors.length && report.checks.every(c => c.pass); await writeFile(resolve(out,'browser-results.json'),JSON.stringify(report,null,2)); console.log(JSON.stringify({ passed: report.passed, checks: report.checks.length, failures: report.checks.filter(c=>!c.pass), errors: report.errors })); if(!report.passed)process.exitCode=1; }
