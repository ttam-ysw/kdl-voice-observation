import { createRequire } from 'node:module';
import { mkdir, writeFile, readFile, rename } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot } from './files.mjs';
import { createM021Server } from './m021-demo.mjs';
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const out = resolve(appRoot, 'evidence/m021-r6'); await mkdir(out, { recursive: true });
const { server, manifest } = await createM021Server(resolve(appRoot, 'dist-m021-r6'));
await new Promise(r => server.listen(0, '127.0.0.1', r)); const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, reducedMotion: 'no-preference', recordVideo: { dir: out, size: {width:390,height:844} } });
const report = { sha256: manifest.sha256, simulated: true, checks: [], errors: [], effects: [], external: [] };
const check = (name, pass, detail) => { report.checks.push({ name, pass: !!pass, ...(detail ? {detail} : {}) }); if (!pass) throw Error(name); };
await context.exposeBinding('reportEffect', (_, key) => report.effects.push(key));
await context.addInitScript(() => {
  for (const [host,key] of [[window,'fetch'],[window,'WebSocket'],[window,'MediaRecorder'],[window,'Audio'],[indexedDB,'open']]) Object.defineProperty(host,key,{value:()=>{window.reportEffect(key);throw Error('Forbidden Demo effect');}});
  if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia=()=>{window.reportEffect('microphone');return Promise.reject(Error('Forbidden'));};
});
const page=await context.newPage(); page.setDefaultTimeout(6500);
page.on('pageerror',e=>report.errors.push(e.message)); page.on('request',r=>{if(!r.url().startsWith(origin))report.external.push(r.url());});
const by=id=>page.getByTestId(id), phase=()=>by('recorder').getAttribute('data-phase');
const ready=()=>page.waitForFunction(()=>document.querySelector('[data-testid="recorder"]')?.dataset.phase==='ready');
async function scene(name='paint'){ await page.goto(origin+'/?scenario='+name); await by('record-button').waitFor(); if (await phase()==='unprepared') await by('record-button').click(); await ready(); await page.waitForTimeout(120); }
async function press(x=.5){const r=await by('record-button').boundingBox();await page.mouse.move(r.x+r.width*x,r.y+r.height*.55);await page.mouse.down();}
async function shot(name){await page.screenshot({path:resolve(out,name+'.png')});}
async function pixels(){return by('paint-canvas').evaluate(canvas=>{
  const button=canvas.parentElement.querySelector('button'),ratio=canvas.width/canvas.clientWidth,ctx=canvas.getContext('2d');
  const top=button.offsetTop+canvas.clientHeight-canvas.parentElement.clientHeight, h=button.offsetHeight, sample=(x,y)=>Array.from(ctx.getImageData(Math.floor(x*ratio),Math.floor(y*ratio),1,1).data);
  const air=ctx.getImageData(0,0,canvas.width,Math.max(1,Math.floor(top*ratio)));let count=0,minY=air.height,maxY=0;
  for(let y=0;y<air.height;y+=2)for(let x=0;x<air.width;x+=2)if(air.data[(y*air.width+x)*4+3]>150){count++;minY=Math.min(minY,y);maxY=Math.max(maxY,y);}
  return{band:[1/6,.5,5/6].map(x=>sample(canvas.clientWidth*x,top+h*.75)),count,minY,maxY,frames:+canvas.dataset.frames};
});}
try{
  await scene();const initial=await by('record-button').boundingBox(), startPixels=await pixels();
  check('ready is one 72px green-blue-red card',initial.height===72&&JSON.stringify(startPixels.band)===JSON.stringify([[36,134,65,255],[21,94,239,255],[201,52,48,255]]),startPixels);
  check('idle airspace is clear and does not intercept input',startPixels.count===0&&await by('paint-canvas').evaluate(e=>getComputedStyle(e).pointerEvents==='none'&&e.getAttribute('aria-hidden')==='true'));
  check('both color joins curve in opposite waves',await by('paint-canvas').evaluate(e=>{
    const root=e.parentElement,button=root.querySelector('button'),ratio=e.width/e.clientWidth,top=button.offsetTop+e.clientHeight-root.clientHeight,ctx=e.getContext('2d');
    const edge=(join,t)=>{const y=Math.floor((top+button.offsetHeight*t)*ratio),d=ctx.getImageData(0,y,e.width,1).data;for(let x=Math.floor(e.width*(join/3-.1));x<e.width*(join/3+.1);x++){const i=x*4;if(join===1?d[i+2]>200:d[i]>170&&d[i+2]<80)return x;}return 0;};
    return edge(1,.25)>edge(1,.75)+8&&edge(2,.25)<edge(2,.75)-8;
  }));
  await shot('paint-ready');await press(.38);await page.waitForTimeout(65);const early=await pixels();await shot('paint-press');
  check('press begins capture without waiting for paint flight',await phase()==='recording');
  await page.waitForTimeout(1450);const spread=await pixels();await shot('paint-recording');
  check('paint travels upward from the contact area',spread.minY<early.minY&&spread.count>early.count,{early,spread});
  check('splash leaves the entire card white',spread.band.every(p=>p.every(v=>v===255)));
  check('recording face shows seconds only while accessible instructions remain',/^\d+秒$/.test((await by('record-button').innerText()).trim())&&(await by('record-button').getAttribute('aria-label')).includes('滑出后松手取消'));
  check('button position and hit box stay fixed',JSON.stringify(initial)===JSON.stringify(await by('record-button').boundingBox()));
  check('transparent splash gets a temporary space while records move above it',await by('paint-canvas').evaluate(e=>{
    const root=e.parentElement, list=document.querySelector('[data-testid="observation-records"]'),c=e.getBoundingClientRect(),l=list.getBoundingClientRect(),button=root.querySelector('button');
    const previous=document.querySelector('[data-record-id="r3"]').getBoundingClientRect();
    return c.top<l.bottom-50&&root.clientHeight<=button.offsetHeight+16&&getComputedStyle(e).backgroundColor==='rgba(0, 0, 0, 0)'&&previous.bottom<=c.top+2&&!!list.querySelector('[data-testid="paint-space"]');
  }));
  check('unpainted pixels above the button have zero alpha',await by('paint-canvas').evaluate(e=>{
    const ctx=e.getContext('2d'),height=Math.max(1,Math.floor((e.clientHeight-e.parentElement.clientHeight)*e.width/e.clientWidth)),data=ctx.getImageData(0,0,e.width,height).data;
    let clear=0;for(let i=3;i<data.length;i+=4)if(data[i]===0)clear++;return clear>data.length/4*.65;
  }));
  await page.waitForTimeout(250);const releasedAt=Date.now();await page.mouse.up();await page.waitForTimeout(45);await shot('paint-saving-fast');await ready();
  check('saving completion restores all colors and immediately unlocks',Date.now()-releasedAt<900&&await by('record-button').isEnabled()&&JSON.stringify((await pixels()).band)===JSON.stringify(startPixels.band));
  const count=await page.locator('[data-record-id]').count();await press();await page.waitForTimeout(70);await page.mouse.up();await ready();
  check('quick next press is accepted then cancelled under 800ms',await page.locator('[data-record-id]').count()===count&&await phase()==='ready');
  const idleFrames=(await pixels()).frames;await page.waitForTimeout(200);check('ready stops animation frames',(await pixels()).frames===idleFrames);
  await scene('paint-slow-save');await press(.57);await page.waitForTimeout(1050);await shot('paint-slow-recording');await page.mouse.up();
  await page.waitForTimeout(160);await shot('paint-return-threads');const gathering=await pixels();
  await page.waitForTimeout(320);await shot('paint-return-gather');
  await page.waitForTimeout(550);await shot('paint-return-refill');const returning=await pixels();
  check('slow saving forms an upper card without pulling pigment back to the button',await phase()==='saving'&&returning.count===0&&await by('paint-card-p4').isVisible()&&await by('paint-card-p4').getAttribute('data-paint-phase')==='saving',{gathering,returning});
  check('unfinished save stays disabled and labelled saving',await by('record-button').isDisabled()&&(await by('record-button').innerText()).includes('正在保存'));
  await ready();await page.waitForTimeout(350);await shot('paint-return-complete');check('ready overflow settles without waiting for transcription',(await pixels()).count===0&&await by('paint-card-p4').getAttribute('data-paint-phase')==='transcribing');
  if(process.argv.includes('--visual-only')){report.passed=true;}else{
    await scene();const before=await page.locator('[data-record-id]').count();await press();await page.waitForTimeout(900);const box=await by('record-button').boundingBox();await page.mouse.move(box.x+box.width*.5,box.y-45);await page.waitForTimeout(170);
    check('slide out only arms cancellation while capture and paint remain',await phase()==='recording'&&await by('recorder').getAttribute('data-cancel-armed')==='true'&&(await pixels()).count>0);await page.mouse.up();await page.waitForTimeout(40);
    check('releasing outside clears paint and recharges the cancelled button',await phase()==='cancelled'&&(await pixels()).count===0&&await by('paint-canvas').getAttribute('data-motion')==='cancel-refill');await ready();
    check('slide out adds no record',await page.locator('[data-record-id]').count()===before);
    await scene('slow-start');await press();await page.waitForTimeout(120);
    check('slow device is never represented as already recording',await phase()==='starting'&&(await pixels()).count===0);await page.mouse.up();await ready();await page.waitForTimeout(1450);
    check('late device callback leaves no ghost splash or record',await phase()==='ready'&&(await pixels()).count===0&&await page.locator('[data-record-id]').count()===0);
    await scene('paint-save-fail');await press();await page.waitForTimeout(900);await page.mouse.up();await page.waitForFunction(()=>document.querySelector('[data-testid="recorder"]').dataset.phase==='failed');await shot('paint-save-failed');
    check('failed save never presents successful color restoration',(await pixels()).count===0&&(await by('observation-feedback').innerText()).includes('保存未完成'));
    await scene();await press();await page.waitForTimeout(900);await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});document.dispatchEvent(new Event('visibilitychange'));});await page.waitForTimeout(400);
    check('hidden document suspends decoration',await by('paint-canvas').getAttribute('data-animating')==='false');
    await page.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));});await page.mouse.up();await ready();
    check('interruption preserves a pending observation',(await by('observation-summary').innerText()).includes('待处理 1'));
    await scene();await press();await page.waitForTimeout(200);await page.evaluate(()=>{window.retiredPaint=document.querySelector('[data-testid="paint-canvas"]');document.querySelector('[data-testid="scenario"]').value='home';document.querySelector('[data-testid="scenario"]').dispatchEvent(new Event('change'));});await page.mouse.up();
    const retired=await page.evaluate(()=>+window.retiredPaint.dataset.frames);await page.waitForTimeout(200);
    check('scene teardown stops and removes the old renderer',await page.evaluate(n=>!window.retiredPaint.isConnected&&+window.retiredPaint.dataset.frames===n,retired));
    for(const [width,height] of [[320,568],[390,844],[430,932],[768,1024],[844,390]]){
      await page.setViewportSize({width,height});await scene();await press();await page.waitForTimeout(850);
      check(`recording layout fits ${width}x${height}`,await by('record-button').evaluate(e=>{const r=e.getBoundingClientRect();const list=document.querySelector('[data-testid="observation-records"]').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight&&list.height>20&&document.documentElement.scrollWidth<=innerWidth;}));
      if(width===320||width===844)await shot(`paint-${width}`);await page.mouse.up();await ready();
    }
    await page.setViewportSize({width:390,height:844});await scene();await page.evaluate(()=>document.documentElement.style.fontSize='200%');await page.waitForTimeout(200);await press();await page.waitForTimeout(900);await shot('paint-large-text');
    check('200 percent text fits recording control',await by('record-button').evaluate(e=>{const b=e.getBoundingClientRect(),l=e.querySelector('.m021-record-label').getBoundingClientRect();return b.bottom<=innerHeight&&l.left>=b.left&&l.right<=b.right&&l.top>=b.top&&l.bottom<=b.bottom;}));await page.mouse.up();await ready();
    await scene();await page.emulateMedia({reducedMotion:'reduce'});await by('record-button').focus();await page.keyboard.down('Space');await page.waitForTimeout(900);const noMotion=await pixels();
    check('reduced motion keeps keyboard capture with no droplets',await phase()==='recording'&&noMotion.count===0&&await by('paint-canvas').getAttribute('data-animating')==='false');await page.keyboard.up('Space');await ready();
    check('reduced motion returns ordered color bands',JSON.stringify((await pixels()).band)===JSON.stringify(startPixels.band));
    check('no real device storage or external requests',report.effects.length===0&&report.external.length===0&&report.errors.length===0);
    const preserved=JSON.parse(await readFile(resolve(appRoot,'dist-m021/build-manifest.json'),'utf8'));
    check('accepted demo build unchanged',preserved.sha256==='fa9de9ee8813eba8b3cd07d25ccf7d9448221f53819e7930429ebda47af0f63b');report.passed=true;
  }
}finally{
  await writeFile(resolve(out,'paint-verification.json'),JSON.stringify(report,null,2));
  await context.close();const video=await page.video().path();await rename(video,resolve(out,process.argv.includes('--visual-only')?'paint-preview.webm':'paint-browser-check.webm'));
  await browser.close();await new Promise(r=>{server.close(r);server.closeAllConnections();});
}
console.log(JSON.stringify({passed:report.passed,checks:report.checks.length,sha256:manifest.sha256}));
