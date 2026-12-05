import { createRequire } from 'node:module';
import { writeFile, copyFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createFrontendServer } from './serve.mjs';
import { appRoot, sourceFingerprint } from './files.mjs';
const { chromium }=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const output=resolve(appRoot,'evidence/m009-r8');await mkdir(resolve(output,'surface-recordings'),{recursive:true});
const server=await createFrontendServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
const context=await browser.newContext({viewport:{width:390,height:844},recordVideo:{dir:resolve(output,'surface-recordings'),size:{width:390,height:844}}});
const page=await context.newPage(),events=[],errors=[];page.on('pageerror',e=>errors.push(e.message));
const started=Date.now(),stamp=name=>events.push({name,seconds:(Date.now()-started)/1000});
const by=id=>page.getByTestId(id),click=id=>by(id).evaluate(n=>n.click());
async function press(id){await by(id).scrollIntoViewIfNeeded();const b=await by(id).boundingBox();await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.down();await page.waitForTimeout(200);stamp(id);await page.mouse.up();}
async function place(id,f){await by(id).evaluate((n,f)=>{const r=n.getBoundingClientRect();scrollTo(0,scrollY+(r.top+r.bottom)/2-innerHeight*f);},f);await page.waitForTimeout(70);}
try{
  await page.goto(`http://127.0.0.1:${server.address().port}`);await click('demo-page-observation');await click('demo-scenario-pending');stamp('yellow-start');await page.waitForTimeout(2800);
  await page.screenshot({path:resolve(output,'white-card-capsule.png')});
  await place('details-1',.28);await press('details-1');await page.waitForTimeout(800);stamp('details-close');await page.keyboard.press('Escape');await page.waitForTimeout(620);
  await click('demo-scenario-filled');await page.waitForTimeout(450);await place('edit-2',.65);await press('edit-2');await page.waitForTimeout(800);await by('observation-text-editor').fill('蓝3主动接应队友。');await press('save-record-text');await page.waitForTimeout(800);
  await click('demo-scenario-interrupted');await page.waitForTimeout(450);await place('manual-capture',.28);await press('manual-capture');await page.waitForTimeout(800);await by('observation-text-editor').fill('蓝3完成一次传球。');await press('save-record-text');await page.waitForTimeout(1100);
  await click('demo-page-export');await click('demo-scenario-confirmed');await page.waitForTimeout(750);await press('export-cleanup');await page.waitForTimeout(600);
  for(const id of ['export-delete-audio','export-delete-all']){await by(id).scrollIntoViewIfNeeded();const b=await by(id).boundingBox();await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.down();stamp(`${id}-hold`);await page.waitForTimeout(450);await page.mouse.move(1,1);await page.mouse.up();await page.waitForTimeout(300);}
  await press('export-cancel-cleanup');await page.waitForTimeout(700);stamp('end');
  const video=page.video();await context.close();await copyFile(await video.path(),resolve(output,'adaptive-surfaces.webm'));
  await writeFile(resolve(output,'surface-video-events.json'),JSON.stringify({sourceRevision:(await sourceFingerprint()).sha256,events,errors,method:'Actual uninterrupted browser recording with physical mouse presses; no reconstructed motion.'},null,2));
  if(errors.length)throw new Error(errors.join('\n'));console.log(JSON.stringify({events,errors}));
}finally{await browser.close();await new Promise(r=>server.close(r));}
