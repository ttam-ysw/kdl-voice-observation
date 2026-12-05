import {createRequire} from 'node:module';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {appRoot} from './files.mjs';
import {createM021Server} from './m021-demo.mjs';
const {chromium}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const out=resolve(appRoot,'evidence/m021-r6/material-continuity');await mkdir(out,{recursive:true});
const {server,manifest}=await createM021Server(resolve(appRoot,'dist-m021-r6'));await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin=`http://127.0.0.1:${server.address().port}`,browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
const page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:2});
const report={sha256:manifest.sha256,checks:[],frames:[],errors:[],simulated:true};page.on('pageerror',e=>report.errors.push(e.message));
const check=(name,pass,detail)=>{report.checks.push({name,pass:!!pass,detail});if(!pass)throw Error(name);};
try{
 await page.goto(origin+'/?scenario=paint-slow-save');await page.getByTestId('record-button').waitFor();await page.waitForTimeout(150);
 await page.evaluate(()=>{
  const raf=window.requestAnimationFrame.bind(window),base=performance.now();window.materialTime=base;
  Object.defineProperty(performance,'now',{value:()=>window.materialTime,configurable:true});window.requestAnimationFrame=f=>raf(()=>f(window.materialTime));
  window.advanceMaterial=async ms=>{window.materialTime=base+ms;await new Promise(raf);await new Promise(raf);};
  window.paintPixels=e=>{const r=e.getBoundingClientRect(),d=e.getContext('2d').getImageData(0,0,e.width,e.height).data,points=[];for(let y=0;y<e.height;y++)for(let x=0;x<e.width;x++){const i=(y*e.width+x)*4;if(d[i+3]>150&&Math.max(d[i],d[i+1],d[i+2])-Math.min(d[i],d[i+1],d[i+2])>55)points.push(`${Math.round(r.left*2+x)},${Math.round(r.top*2+y)}`);}return points;};
  const b=document.querySelector('[data-testid="record-button"]'),r=b.getBoundingClientRect();window.materialPointer={b,r};b.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,isPrimary:true,pointerId:1,clientX:r.left+r.width*.4,clientY:r.top+r.height*.5}));
 });
 await page.evaluate(()=>window.advanceMaterial(1500));await page.screenshot({path:resolve(out,'00-before-release.png')});
 const sourceIds=await page.getByTestId('paint-canvas').getAttribute('data-material-ids');
 await page.evaluate(()=>{window.sourceMaterialPixels=window.paintPixels(document.querySelector('[data-testid="paint-canvas"]'));const{b,r}=window.materialPointer;b.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,button:0,isPrimary:true,pointerId:1,clientX:r.left+r.width*.4,clientY:r.top+r.height*.5}));});
 await page.getByTestId('paint-card-p4').waitFor();await page.evaluate(()=>window.advanceMaterial(1500));
 const continuity=await page.getByTestId('paint-card-p4').locator('canvas').evaluate(e=>{const current=window.paintPixels(e),set=new Set(current);let matched=0;for(const key of window.sourceMaterialPixels){const[x,y]=key.split(',').map(Number);let found=false;for(let dy=-1;dy<=1&&!found;dy++)for(let dx=-1;dx<=1;dx++)if(set.has(`${x+dx},${y+dy}`)){found=true;break;}if(found)matched++;}return{source:window.sourceMaterialPixels.length,current:current.length,matched:matched/window.sourceMaterialPixels.length};});
 check('initial handoff preserves actual painted pixels and position',continuity.matched>.97&&Math.abs(continuity.current/continuity.source-1)<.05,continuity);
 await page.evaluate(()=>{window.materialFills=[];const fill=CanvasRenderingContext2D.prototype.fill;CanvasRenderingContext2D.prototype.fill=function(...args){if(this.canvas.classList.contains('m021-card-pigment'))window.materialFills.push({alpha:this.globalAlpha,color:this.fillStyle});return fill.apply(this,args);};});
 for(const ms of [0,100,240,440,760,1100]){
  await page.evaluate(async ms=>{window.materialFills=[];await window.advanceMaterial(1500+ms);},ms);
  const c=page.getByTestId('paint-card-p4').locator('canvas');
  const state=await c.evaluate(e=>({ids:e.dataset.materialIds,progress:e.dataset.morphProgress,fills:window.materialFills,pixels:window.paintPixels(e).length}));report.frames.push({ms,...state});
  check(`same 33 pigments at ${ms}ms`,state.ids===sourceIds&&state.ids.split(',').length===33);
  if(state.fills.length)check(`opaque source colors only at ${ms}ms`,state.fills.every(p=>p.alpha===1&&['#248641','#155eef','#c93430'].includes(p.color))&&state.fills.length%33===0);
  await page.screenshot({path:resolve(out,`${String(ms).padStart(4,'0')}-material.png`)});
 }
 check('formed ribbons cover more area than the separate droplets',report.frames.at(-1).pixels>continuity.source*2);
 check('no browser errors',report.errors.length===0);report.passed=true;
}finally{await writeFile(resolve(out,'verification.json'),JSON.stringify(report,null,2));await browser.close();await new Promise(r=>{server.close(r);server.closeAllConnections();});}
console.log(JSON.stringify({passed:report.passed,checks:report.checks.length,sha256:manifest.sha256}));
