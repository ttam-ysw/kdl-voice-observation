import { createRequire } from 'node:module';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { appRoot, sourceFingerprint } from './files.mjs';
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const output = resolve(appRoot, 'evidence/m009-r7'), videos=[];
const browser = await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
try {
  for (const [name,times] of [
    ['three-page-interaction',[7.3,10.7,11.4,12.2,13.5,14.3,16.1,16.6,17.2,18.1,19.4,21.4]],
    ['recovery-and-curve',[.85,1.05,1.15,1.3,1.55,2.5,3,3.45,4.65,4.85,5.1,5.5,6.55,6.8,7,7.4]],
  ]) {
    const page=await browser.newPage({viewport:{width:1100,height:2400}});
    await page.goto(pathToFileURL(resolve(output,`${name}.webm`)).href);
    await page.waitForFunction(()=>document.querySelector('video')?.readyState>=2);
    const info=await page.locator('video').evaluate(v=>({duration:v.duration,width:v.videoWidth,height:v.videoHeight}));
    assert.ok(Number.isFinite(info.duration)&&info.duration>times.at(-1)); assert.equal(info.width,390); assert.equal(info.height,844);
    await page.evaluate(count=>{
      const video=document.querySelector('video');video.pause();video.style.display='none';
      const canvas=document.createElement('canvas');canvas.width=1040;canvas.height=Math.ceil(count/4)*592;document.body.append(canvas);
    },times.length);
    for(let i=0;i<times.length;i++) {
      await page.locator('video').evaluate((v,t)=>new Promise(r=>{v.addEventListener('seeked',r,{once:true});v.currentTime=t;}),times[i]);
      await page.evaluate(({i,t})=>{
        const ctx=document.querySelector('canvas').getContext('2d');const x=i%4*260,y=Math.floor(i/4)*592;
        ctx.fillStyle='#e8edf0';ctx.fillRect(x,y,260,592);ctx.drawImage(document.querySelector('video'),x,y,260,562.67);
        ctx.font='16px sans-serif';ctx.fillStyle='#111';ctx.fillText(t.toFixed(2)+'s',x+8,y+584);
      },{i,t:times[i]});
    }
    await page.locator('canvas').screenshot({path:resolve(output,`${name}-contact.png`)});
    videos.push({name,...info,decodedFrames:times}); await page.close();
  }
  const report={videos,sourceRevision:(await sourceFingerprint()).sha256,method:'Decode actual uninterrupted browser recordings; no synthetic reconstruction.',passed:true};
  await writeFile(resolve(output,'playback-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}finally{await browser.close();}
