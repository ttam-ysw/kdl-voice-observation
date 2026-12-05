import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { appRoot, hash } from './files.mjs';
const {chromium}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const source='D:/xwechat_files/wxid_kxoaoifa080x22_896a/msg/video/2026-09/244e37f8d6802491fa2c2d3e737dd22c_raw.mp4';
const out=resolve(appRoot,'evidence/m009-r2');await mkdir(out,{recursive:true});
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
try {
  const page=await browser.newPage({viewport:{width:1280,height:1700}});
  await page.goto(pathToFileURL(source).href);
  await page.waitForFunction(()=>document.querySelector('video')?.readyState>=2);
  const meta=await page.locator('video').evaluate(v=>{v.pause();return{duration:v.duration,width:v.videoWidth,height:v.videoHeight};});
  console.log(meta);
  const times=process.argv[2]?process.argv[2].split(',').map(Number):Array.from({length:15},(_,i)=>i*(meta.duration-.06)/14);
  await page.evaluate(()=>{const v=document.querySelector('video');v.style.display='none';const c=document.createElement('canvas');c.id='sheet';document.body.append(c);document.body.style.margin='0';});
  await page.evaluate(({meta,n})=>{const c=document.querySelector('canvas');c.width=1100;c.height=Math.ceil(n/5)*(220*meta.height/meta.width+26);const ctx=c.getContext('2d');ctx.fillStyle='#eeeeee';ctx.fillRect(0,0,c.width,c.height);},{meta,n:times.length});
  for(let i=0;i<times.length;i++){
    await page.locator('video').evaluate((v,time)=>new Promise(r=>{if(Math.abs(v.currentTime-time)<.001){r();return;}v.addEventListener('seeked',r,{once:true});v.currentTime=time;}),times[i]);
    await page.evaluate(({i,time,meta})=>{const c=document.querySelector('canvas'),ctx=c.getContext('2d'),w=220,h=w*meta.height/meta.width,x=i%5*w,y=Math.floor(i/5)*(h+26);ctx.drawImage(document.querySelector('video'),x,y,w,h);ctx.fillStyle='#111';ctx.font='16px sans-serif';ctx.fillText(time.toFixed(3)+'s',x+8,y+h+20);},{i,time:times[i],meta});
  }
  await page.locator('canvas').screenshot({path:resolve(out,process.argv[2]?'reference-detail.png':'reference-contact.png')});
  await writeFile(resolve(out,'reference-video.json'),JSON.stringify({source,sha256:hash(await readFile(source)),...meta,times,handling:'local read and decoded frame inspection only'},null,2));
} finally {await browser.close();}
