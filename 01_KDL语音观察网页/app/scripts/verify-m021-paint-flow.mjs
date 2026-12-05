import {createRequire} from 'node:module';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {appRoot} from './files.mjs';
import {createM021Server} from './m021-demo.mjs';
const {chromium}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const out=resolve(appRoot,'evidence/m021-r6/paint-flow');await mkdir(out,{recursive:true});
const {server,manifest}=await createM021Server(resolve(appRoot,'dist-m021-r6'));await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
const context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:2});
const report={sha256:manifest.sha256,checks:[],errors:[],external:[],effects:[],simulated:true};
await context.exposeBinding('reportEffect',(_,key)=>report.effects.push(key));
await context.addInitScript(()=>{for(const [host,key] of [[window,'fetch'],[window,'WebSocket'],[window,'MediaRecorder'],[window,'Audio'],[indexedDB,'open']])Object.defineProperty(host,key,{value:()=>{window.reportEffect(key);throw Error('Forbidden demo effect');}});if(navigator.mediaDevices)navigator.mediaDevices.getUserMedia=()=>{window.reportEffect('microphone');return Promise.reject(Error('Forbidden'));};});
const page=await context.newPage();page.setDefaultTimeout(8000);page.on('pageerror',e=>report.errors.push(e.message));page.on('request',r=>{if(!r.url().startsWith(origin))report.external.push(r.url());});
const by=id=>page.getByTestId(id), phase=()=>by('recorder').getAttribute('data-phase');
const check=(name,pass,detail)=>{report.checks.push({name,pass:!!pass,...(detail?{detail}:{})});if(!pass)throw Error(name);};
const ready=()=>page.waitForFunction(()=>document.querySelector('[data-testid="recorder"]')?.dataset.phase==='ready');
async function scene(s='paint'){await page.goto(origin+'/?scenario='+s);await by('record-button').waitFor();if(await phase()==='unprepared')await by('record-button').click();await ready();await page.waitForTimeout(100);}
async function press(ms=950,x=.4){const r=await by('record-button').boundingBox();await page.mouse.move(r.x+r.width*x,r.y+r.height*.6);await page.mouse.down();await page.waitForTimeout(ms);}
const shot=name=>page.screenshot({path:resolve(out,name+'.png')});
async function colorArea(canvas){return canvas.evaluate(e=>{const d=e.getContext('2d').getImageData(0,0,e.width,e.height).data;let colored=0;for(let i=0;i<d.length;i+=4)if(d[i+3]>150&&Math.max(...d.slice(i,i+3))-Math.min(...d.slice(i,i+3))>55)colored++;return colored/(e.width*e.height);});}
try{
  await scene();const initial=await by('record-button').boundingBox();await press();await shot('01-records-move-up');
  check('original cards move above the splash area',await by('paint-canvas').evaluate(e=>{const c=e.getBoundingClientRect(),r=document.querySelector('[data-record-id="r3"]').getBoundingClientRect();return r.bottom<=c.top+2;}));
  check('hit box stays fixed and seconds are the only recording label',JSON.stringify(initial)===JSON.stringify(await by('record-button').boundingBox())&&/^\d+秒$/.test((await by('record-button').innerText()).trim()));
  const sourceIds=await by('paint-canvas').getAttribute('data-material-ids');
  await page.mouse.up();await by('paint-card-p4').waitFor();await shot('02-forming-card');
  check('saving creates a pending paint card in the released space',await by('paint-card-p4').getAttribute('data-paint-phase')==='saving'&&await by('paint-space').count()===0&&await by('record-button').isDisabled());
  await ready();await page.waitForTimeout(90);await shot('03-refilled-and-transcribing');
  check('recorder unlocks while the first card is still transcribing',await by('paint-card-p4').getAttribute('data-paint-phase')==='transcribing'&&await by('record-button').isEnabled());
  await page.waitForFunction(()=>Number(document.querySelector('[data-testid="paint-card-p4"] canvas')?.dataset.morphProgress)===1);
  check('same splash material identities survive formation',sourceIds===await by('paint-card-p4').locator('canvas').getAttribute('data-material-ids')&&await by('paint-card-p4').locator('canvas').getAttribute('data-material-source')==='splash');
  check('three-color pigment fills the transcribing card',await by('paint-card-p4').locator('canvas').evaluate(e=>{const c=e.getBoundingClientRect(),r=e.parentElement.getBoundingClientRect(),dpr=e.width/c.width,d=e.getContext('2d').getImageData(Math.round((r.left-c.left)*dpr),Math.round((r.top-c.top)*dpr),Math.floor(r.width*dpr),Math.floor(r.height*dpr)).data;let n=0;for(let i=0;i<d.length;i+=4)if(d[i+3]>150&&Math.max(d[i],d[i+1],d[i+2])-Math.min(d[i],d[i+1],d[i+2])>55)n++;return n/(d.length/4)>.9;}));
  await shot('03b-same-pigment-ribbons');
  const before=await by('paint-card-p4').locator('canvas').evaluate(e=>e.toDataURL());await page.waitForTimeout(130);
  check('transcription pigment moves independently',before!==await by('paint-card-p4').locator('canvas').evaluate(e=>e.toDataURL()));
  await page.waitForFunction(()=>document.querySelector('[data-record-id="p4"] .obs-record-text-content'));
  await page.waitForTimeout(520);await shot('04-white-text-card');
  check('completion reveals one white card with text and original audio controls',await page.locator('[data-record-id="p4"]').count()===1&&await by('play-p4').isVisible()&&await by('edit-p4').isVisible()&&await page.locator('[data-record-id="p4"] canvas').count()===0);
  await scene('paint-slow-save');await press();await page.mouse.up();await page.waitForTimeout(120);const start=await colorArea(by('paint-canvas'));await page.waitForTimeout(650);const later=await colorArea(by('paint-canvas'));await shot('05-parallel-refill');
  check('button replenishes while the upper card forms independently',later>start&&await phase()==='saving'&&await by('paint-card-p4').getAttribute('data-paint-phase')==='saving');
  await ready();await page.waitForTimeout(80);const overflow=await by('paint-canvas').evaluate(e=>{const ratio=e.width/e.clientWidth,top=(e.clientHeight-e.parentElement.clientHeight)*ratio,d=e.getContext('2d').getImageData(0,Math.max(0,Math.floor(top-30*ratio)),e.width,Math.floor(30*ratio)).data;return d.some((n,i)=>i%4===3&&n>20);});
  check('ready refill emits a small overflow without blocking input',overflow&&await by('record-button').isEnabled());
  await scene('paint-slow-asr');await press();await page.mouse.up();await ready();await press(950,.75);await page.mouse.up();await ready();await shot('06-two-transcriptions');
  check('two captures transcribe concurrently in collection order',await page.locator('.m021-paint-card').count()===2&&await page.locator('.m021-paint-card').evaluateAll(es=>es.map(e=>e.dataset.recordId).join(',')==='p4,p5'));
  await by('end-observation').click();check('end remains blocked by unfinished transcription',(await by('end-reason').innerText()).includes('待处理')&&await by('confirm-end').isDisabled());await by('cancel-end').click();
  await scene('paint-asr-fail');await press();await page.mouse.up();await ready();await by('manual-p4').waitFor();await shot('07-asr-failed');
  check('transcription failure retains a recoverable pending card',await by('manual-p4').isEnabled()&&await by('retry-p4').isEnabled()&&!await by('edit-p4').count()&&(await by('observation-summary').innerText()).includes('待处理 1'));
  await scene('paint-save-fail');await press();await page.mouse.up();await page.waitForFunction(()=>document.querySelector('[data-testid="recorder"]').dataset.phase==='failed');
  check('save failure never unlocks as ready or fabricates a white successful card',await by('manual-p4').isVisible()&&await by('paint-card-p4').count()===0&&await phase()==='failed');
  await scene();await press(100);await page.mouse.up();await ready();
  check('short press removes the space and creates no new card',await by('paint-space').count()===0&&await page.locator('[data-record-id]').count()===3);
  await press();const b=await by('record-button').boundingBox();await page.mouse.move(b.x+b.width*.5,b.y-45);await page.waitForTimeout(140);await page.mouse.up();await ready();
  check('slide cancellation leaves prior records and removes pigment space',await by('paint-space').count()===0&&await page.locator('[data-record-id]').count()===3);
  for(const [width,height] of [[320,568],[430,932],[768,1024],[844,390]]){
    await page.setViewportSize({width,height});await scene();await press();await page.mouse.up();await ready();
    check(`forming and recording controls fit ${width}x${height}`,await by('record-button').evaluate(e=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight&&document.documentElement.scrollWidth<=innerWidth;})&&await by('paint-card-p4').isVisible());
  }
  await page.setViewportSize({width:390,height:844});await page.emulateMedia({reducedMotion:'reduce'});await scene();await by('record-button').focus();await page.keyboard.down('Space');await page.waitForTimeout(920);await page.keyboard.up('Space');await ready();
  const staticPaint=await by('paint-card-p4').locator('canvas').evaluate(e=>e.dataset.frames);await page.waitForTimeout(120);
  check('reduced motion retains keyboard flow without continuous mixing',staticPaint===await by('paint-card-p4').locator('canvas').evaluate(e=>e.dataset.frames)&&await by('record-button').isEnabled());
  await page.waitForFunction(()=>document.querySelector('[data-record-id="p4"] .obs-record-text-content'));check('reduced-motion completion exposes text immediately',await by('edit-p4').isVisible());
  check('no real device storage backend or external requests',report.effects.length===0&&report.external.length===0&&report.errors.length===0);report.passed=true;
}finally{await writeFile(resolve(out,'verification.json'),JSON.stringify(report,null,2));await browser.close();await new Promise(r=>{server.close(r);server.closeAllConnections();});}
console.log(JSON.stringify({passed:report.passed,checks:report.checks.length,sha256:manifest.sha256}));
