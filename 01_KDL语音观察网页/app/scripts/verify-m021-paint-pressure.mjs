import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot } from './files.mjs';
import { createM021Server } from './m021-demo.mjs';
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const out = resolve(appRoot, 'evidence/m021-r6'); await mkdir(out, { recursive: true });
const { server, manifest } = await createM021Server(resolve(appRoot, 'dist-m021-r6'));
await new Promise(r => server.listen(0, '127.0.0.1', r)); const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const page = await browser.newPage({ viewport: { width:390, height:844 }, deviceScaleFactor:2 });
const report = { sha256:manifest.sha256, simulated:true, clock:'Controlled presentation clock, not device timing', checks:[], frames:[], errors:[], external:[] };
page.on('pageerror',e=>report.errors.push(e.message));page.on('request',r=>{if(!r.url().startsWith(origin))report.external.push(r.url());});
const check=(name,pass)=>{report.checks.push({name,pass:!!pass});if(!pass)throw Error(name);};
try {
  await page.goto(origin+'/?scenario=paint');await page.getByTestId('record-button').waitFor();
  await page.waitForTimeout(150);
  await page.evaluate(()=>{
    const actualNow=performance.now.bind(performance), actualRAF=window.requestAnimationFrame.bind(window);
    const base=actualNow();window.paintTime=base;
    Object.defineProperty(performance,'now',{configurable:true,value:()=>window.paintTime});
    window.requestAnimationFrame=fn=>actualRAF(()=>fn(window.paintTime));
    window.advancePaint=async ms=>{window.paintTime=base+ms;await new Promise(actualRAF);await new Promise(actualRAF);};
    const b=document.querySelector('[data-testid="record-button"]'),r=b.getBoundingClientRect();
    b.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,isPrimary:true,pointerId:1,clientX:r.left+r.width*.30,clientY:r.top+r.height*.5}));
  });
  for(const ms of [0,200,500,799,800,830,865,930,1000,1080,1420]){
    await page.evaluate(ms=>window.advancePaint(ms),ms);
    const stats=await page.getByTestId('paint-canvas').evaluate(e=>{
      const w=e.width,h=e.height,ratio=w/e.clientWidth,button=e.parentElement.querySelector('button');
      const surface=button.querySelector('.m021-record-surface'),face=surface.getBoundingClientRect(),hit=button.getBoundingClientRect(),label=button.querySelector('.m021-record-label').getBoundingClientRect();
      const top=Math.round((face.top-e.getBoundingClientRect().top)*ratio);
      const d=e.getContext('2d').getImageData(0,0,w,h).data;
      let count=0,sx=0,sy=0,minX=w,maxX=0,maxY=0,airMinY=top,airCount=0,neckPixels=0;
      for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        const i=(y*w+x)*4,r=d[i],g=d[i+1],b=d[i+2];
        if(d[i+3]<180||Math.max(r,g,b)-Math.min(r,g,b)<55)continue;
        if(y<top){airMinY=Math.min(airMinY,y);airCount++;if(y>top-ratio*7)neckPixels++;}
        else {count++;sx+=x;sy+=y-top;minX=Math.min(minX,x);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y-top);}
      }
      return {phase:e.parentElement.dataset.phase,motion:e.dataset.motion,splashStarted:e.dataset.splashStarted,cardPixels:count,cardX:count?sx/count/ratio:null,cardY:count?sy/count/ratio:null,cardWidth:count?(maxX-minX)/ratio:0,cardBottom:maxY/ratio,jetHeight:(top-airMinY)/ratio,airPixels:airCount,neckPixels,buttonHeight:button.offsetHeight,face:face.toJSON(),hit:hit.toJSON(),label:label.toJSON()};
    });report.frames.push({ms,...stats});
    await page.getByTestId('paint-canvas').screenshot({path:resolve(out,`paint-pressure-${String(ms).padStart(4,'0')}.png`)});
  }
  const at=ms=>report.frames.find(f=>f.ms===ms),start=at(0),gather=at(800);
  check('capture is active at time zero before pressure animation',report.frames.every(f=>f.phase==='recording'));
  check('paint inside the card moves upward, not downward',gather.cardY<start.cardY-8&&gather.cardBottom<start.cardBottom-12);
  check('paint converges laterally on the selected outlet',gather.cardX<start.cardX-15&&gather.cardWidth<start.cardWidth*.8);
  check('all paint remains inside the button for the first 799ms',report.frames.filter(f=>f.ms<800).every(f=>f.airPixels===0&&f.splashStarted==='false'&&f.motion==='gathering'));
  check('the splash starts exactly at the 800ms threshold',at(800).splashStarted==='true'&&at(800).motion==='splash'&&at(930).airPixels>0);
  check('jet accelerates after compression',at(930).jetHeight-at(865).jetHeight>at(865).jetHeight-at(830).jetHeight);
  check('jet slows after the burst',at(1000).jetHeight-at(930).jetHeight>(at(1420).jetHeight-at(1080).jetHeight)/4);
  // A subpixel jet connection may cross the top outline; the interior is white.
  check('reservoir empties through the top while paint stays airborne',at(1080).cardBottom<=1&&at(1080).cardPixels<start.cardPixels*.005&&at(1080).airPixels>0);
  check('card visibly contracts but its hit target remains fixed',gather.face.width<start.face.width*.85&&gather.face.height<start.face.height*.9&&JSON.stringify(gather.hit)===JSON.stringify(start.hit));
  check('button face and pigment gathering share the whole 800ms progress',at(200).face.width<start.face.width&&at(500).face.width<at(200).face.width&&at(799).face.width<at(500).face.width&&Math.abs(gather.face.width/start.face.width-.58)<.005&&Math.abs(gather.face.height/start.face.height-.68)<.005);
  check('compression is anchored at the actual contact point',Math.abs((gather.face.left-gather.hit.left)/(gather.hit.width-gather.face.width)-.3)<.01);
  check('seconds stay full size while the card is compressed',Math.abs(gather.label.width-start.label.width)<1&&Math.abs(gather.label.height-start.label.height)<1);
  check('blue dashed cancel box is absent',await page.locator('.m021-cancel-boundary').evaluate(e=>getComputedStyle(e).display==='none'));
  check('card rebounds fully while recording is still held',Math.abs(at(1420).face.width-start.face.width)<1&&Math.abs(at(1420).face.height-start.face.height)<1&&at(1420).phase==='recording');
  check('settled paint detaches completely from the button',at(1420).neckPixels===0&&at(1420).cardPixels===0&&at(1420).airPixels>1500);
  const move=async(x,y,ms)=>{
    await page.getByTestId('record-button').evaluate((b,p)=>{const r=b.getBoundingClientRect();b.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,isPrimary:true,pointerId:1,clientX:r.left+r.width*p.x,clientY:r.top+r.height*p.y}));},{x,y});
    await page.evaluate(ms=>window.advancePaint(ms),ms);
    return page.getByTestId('record-button').evaluate(b=>({hit:b.getBoundingClientRect().toJSON(),face:b.querySelector('.m021-record-surface').getBoundingClientRect().toJSON(),phase:b.parentElement.dataset.phase}));
  };
  const frozen=await page.getByTestId('paint-canvas').evaluate(e=>e.toDataURL());
  const right=await move(.8,.2,1490);report.settledMove=right;
  check('moving after the burst does not stretch or drag the settled paint',right.phase==='recording'&&JSON.stringify(right.face)===JSON.stringify(at(1420).face)&&frozen===await page.getByTestId('paint-canvas').evaluate(e=>e.toDataURL()));
  await page.getByTestId('record-button').evaluate(b=>b.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})));
  await page.waitForFunction(()=>document.querySelector('[data-testid="recorder"]').dataset.phase==='ready');
  await page.getByTestId('record-button').evaluate(b=>{const r=b.getBoundingClientRect();b.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,isPrimary:true,pointerId:1,clientX:r.left+r.width*.8,clientY:r.top+r.height*.2}));});
  await page.evaluate(()=>window.advancePaint(1740));
  const second=await page.getByTestId('record-button').evaluate(b=>({hit:b.getBoundingClientRect().toJSON(),face:b.querySelector('.m021-record-surface').getBoundingClientRect().toJSON()}));
  check('next burst uses its own horizontal and vertical contact',Math.abs((second.face.left-second.hit.left)/(second.hit.width-second.face.width)-.8)<.01&&Math.abs((second.face.top-second.hit.top)/(second.hit.height-second.face.height)-.2)<.01);
  const edge=await move(.01,.8,1890);report.burstFollowEdge=edge;
  check('during burst the contact follows inside the unchanged hit target',edge.phase==='recording'&&Math.abs((edge.face.left-edge.hit.left)/(edge.hit.width-edge.face.width)-.02)<.01&&JSON.stringify(edge.hit)===JSON.stringify(start.hit));
  await page.getByTestId('paint-canvas').screenshot({path:resolve(out,'paint-burst-follow-edge.png')});
  check('no script errors or external network',report.errors.length===0&&report.external.length===0);report.passed=true;
}finally{
  await writeFile(resolve(out,'paint-pressure-verification.json'),JSON.stringify(report,null,2));
  await browser.close();await new Promise(r=>{server.close(r);server.closeAllConnections();});
}
console.log(JSON.stringify({passed:report.passed,checks:report.checks.length,sha256:manifest.sha256}));
