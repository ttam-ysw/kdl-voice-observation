import { createRequire } from 'node:module';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot, sourceFingerprint } from './files.mjs';
const {chromium}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
try {
  const page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:2});
  await page.goto('http://127.0.0.1:4178/');await page.getByTestId('intro-skip').click();
  await page.getByTestId('observer-input').fill('demo');await page.getByTestId('target-input').fill('蓝3');
  await page.waitForTimeout(700);
  const frames=await page.evaluate(()=>new Promise(resolve=>{
    const samples=[],start=performance.now();document.querySelector('[data-testid="start-button"]').click();
    function next(now){
      const d=document.querySelector('[data-letter="D"]');
      if(d){const a=d.getAnimations()[0],m=new DOMMatrixReadOnly(getComputedStyle(d).transform);samples.push({at:now-start,animationTime:a.currentTime,y:m.m42});}
      if(document.querySelector('[data-testid="page-viewport"]').dataset.transition==='running'&&now-start<4200)requestAnimationFrame(next);else resolve(samples);
    }
    requestAnimationFrame(next);
  }));
  const gaps=frames.slice(1).map((f,i)=>f.at-frames[i].at).sort((a,b)=>a-b);
  const lower=frames.filter(f=>f.animationTime>1300&&f.animationTime<1750);
  const still=lower.slice(1).filter((f,i)=>Math.abs(f.y-lower[i].y)<.01).length;
  const report={checkedAt:new Date().toISOString(),sourceRevision:(await sourceFingerprint()).sha256,browser:await browser.version(),viewport:'390x844, deviceScaleFactor 2',frameCount:frames.length,medianGapMs:gaps[Math.floor(gaps.length*.5)],p95GapMs:gaps[Math.floor(gaps.length*.95)],maxGapMs:Math.max(...gaps),lowerHalfConsecutiveStationaryFrames:still,frames,limits:['本机Chrome后台自动化的一次rAF采样，不代表安卓/iPhone真机或所有设备帧率']};
  await writeFile(resolve(appRoot,'evidence/m009-r3/frame-profile.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify({...report,frames:undefined}));
}finally{await browser.close();}
