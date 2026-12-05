import { createRequire } from 'node:module';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { appRoot, sourceFingerprint } from './files.mjs';
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const output = resolve(appRoot, 'evidence/m009-r6');
const browser = await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
try {
  const page=await browser.newPage({viewport:{width:1200,height:1900}});
  await page.goto(pathToFileURL(resolve(output,'three-page-interaction.webm')).href);
  await page.waitForFunction(()=>document.querySelector('video')?.readyState>=2);
  const times=[7.3,10.7,11.4,12.2,13.5,14.3,16.1,16.6,17.2,18.1,19.4,21.4];
  await page.evaluate(()=>{
    document.querySelector('video').pause();
    document.querySelector('video').style.display='none';
    const canvas=document.createElement('canvas');canvas.id='contact';canvas.width=1040;canvas.height=1776;
    document.body.append(canvas);
  });
  for (let i=0;i<times.length;i++) {
    await page.locator('video').evaluate((v,t)=>new Promise(r=>{v.addEventListener('seeked',r,{once:true});v.currentTime=t;}),times[i]);
    await page.evaluate(({i,t})=>{
      const ctx=document.querySelector('canvas').getContext('2d');const x=i%4*260,y=Math.floor(i/4)*592;
      ctx.fillStyle='#e8edf0';ctx.fillRect(x,y,260,592);ctx.drawImage(document.querySelector('video'),x,y,260,562.67);
      ctx.font='16px sans-serif';ctx.fillStyle='#111';ctx.fillText(t.toFixed(1)+'s',x+8,y+584);
    },{i,t:times[i]});
  }
  await page.locator('canvas').screenshot({path:resolve(output,'actual-playback-contact.png')});
  await writeFile(resolve(output,'playback-contact.json'),JSON.stringify({times,sourceRevision:(await sourceFingerprint()).sha256,method:'Decode sampled frames from actual browser recording; no synthetic motion reconstruction.'},null,2));
}finally{await browser.close();}
