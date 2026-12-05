import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
const runtime=JSON.parse(await readFile(process.env.KDL_M027_LIVE_RUNTIME,'utf8'));
const out=resolve('evidence/m027-mobile-live-20260929');
const report={checkedAt:new Date().toISOString(),assetOverlay:false,scope:'Final running server; existing fictional ended class; read/review only, no ASR or model submission',checks:[],errors:[],asrWrites:[],assets:[]};
const {chromium}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
const context=await browser.newContext({viewport:{width:390,height:844},ignoreHTTPSErrors:true,serviceWorkers:'block',storageState:resolve(process.env.TEMP,'kdl-m027-cloud-browser-private.json')});
const page=await context.newPage();page.setDefaultTimeout(18000);page.on('pageerror',e=>report.errors.push(e.message));
const check=(name,value)=>{report.checks.push({name,pass:!!value});assert.ok(value,name);};
await context.route('**/*',async route=>{const req=route.request(),u=new URL(req.url());if(u.origin!==runtime.origin)return route.abort();
 if(u.pathname.startsWith('/api/asr/')&&['POST','PUT'].includes(req.method())){report.asrWrites.push(u.pathname);return route.abort();}await route.continue();});
const config=()=>page.evaluate(async()=>(await fetch('/api/fusion/config',{headers:{'x-kdl-request':'1'}})).json());
try{
 await page.goto(runtime.pairedUrl);await page.getByTestId('workbench').waitFor();await page.waitForFunction(()=>document.querySelector('.m027-card-portal')?.dataset.entry==='settled');
 report.before=await config();check('Model route restored with consumed budget',report.before.modelRoute==='enabled'&&report.before.remainingCalls===16);
 const manifest=JSON.parse(await readFile('dist-m014-local/build-manifest.json','utf8'));const digest=b=>createHash('sha256').update(b).digest('hex');
 for(const [name,sha]of Object.entries(manifest.files)){const r=await context.request.get(runtime.origin+'/'+name);report.assets.push({name,matches:r.ok()&&digest(await r.body())===sha});}
 check('Every final built asset matches actual running server',report.assets.every(a=>a.matches));report.buildSha256=manifest.sha256;
 await page.locator('.review-deck .subject-card').last().click();await page.waitForFunction(()=>document.querySelector('#subject-panel').dataset.morph==='open');
 check('Existing reviewed class record survives service restart',(await page.locator('.records-panel').innerText()).includes('1 条观察记录'));
 await page.locator('[data-record]').first().click();await page.waitForFunction(()=>document.querySelector('.fusion-bounded-review')?.dataset.morph==='open');
 check('Saved teacher object and direction survive service restart',await page.locator('.fusion-subject-field select option:checked').innerText()==='红01'&&await page.getByRole('slider').getAttribute('aria-valuenow')==='0');
 const thumb=page.getByRole('slider'),rail=page.locator('.fusion-direction .rail');await thumb.focus();await thumb.press('Home');await page.waitForTimeout(500);
 const t=await thumb.boundingBox(),r=await rail.boundingBox();await page.mouse.move(t.x+t.width/2,t.y+t.height/2);await page.mouse.down();await page.waitForTimeout(180);await page.mouse.move(r.x+r.width-4,r.y+r.height/2,{steps:16});
 check('Final visible slider moves without a stale button copy',await page.locator('.press-copy.thumb').count()===0&&(await thumb.boundingBox()).x-t.x>150&&await thumb.evaluate(n=>!n.classList.contains('press-hidden')));
 check('Final held slider is larger and green',(await thumb.boundingBox()).width>t.width*1.1&&await thumb.evaluate(n=>getComputedStyle(n).backgroundColor)==='rgb(36, 134, 65)');
 await page.screenshot({path:resolve(out,'final-live-slider.png')});await page.mouse.up();await page.getByTestId('detail-close').click();await page.waitForFunction(()=>!document.querySelector('.fusion-bounded-review'));
 await page.locator('[data-action="close-subject"]').click();await page.waitForFunction(()=>!document.querySelector('dialog[open]'));
 report.after=await config();check('Read-only verification consumed no model calls',report.after.remainingCalls===report.before.remainingCalls);check('No ASR submitted',report.asrWrites.length===0);check('No browser exception',report.errors.length===0);report.pass=true;
}catch(error){report.failure=error.message;process.exitCode=1;}
finally{await writeFile(resolve(out,'final-runtime-report.json'),JSON.stringify(report,null,2));await browser.close();console.log(JSON.stringify({pass:report.pass,checks:report.checks,assetCount:report.assets.length,failure:report.failure}));}
