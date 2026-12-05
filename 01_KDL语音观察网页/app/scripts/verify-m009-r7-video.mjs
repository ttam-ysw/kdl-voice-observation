import {createRequire} from 'node:module';
import {writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {appRoot} from './files.mjs';
const {chromium}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
try{
  const page=await browser.newPage({viewport:{width:430,height:940}});
  await page.goto(pathToFileURL(resolve(appRoot,'evidence/m009-r7/three-page-interaction.webm')).href);
  await page.waitForFunction(()=>document.querySelector('video')?.readyState>=1);
  const info=await page.locator('video').evaluate(v=>({duration:v.duration,width:v.videoWidth,height:v.videoHeight,readyState:v.readyState}));
  assert.ok(info.duration>10&&Number.isFinite(info.duration));assert.equal(info.width,390);assert.equal(info.height,844);
  await page.locator('video').evaluate(v=>{v.pause();v.currentTime=8;});
  await page.waitForFunction(()=>!document.querySelector('video').seeking);
  await page.screenshot({path:resolve(appRoot,'evidence/m009-r7/video-playback-check.png')});
  await writeFile(resolve(appRoot,'evidence/m009-r7/video-report.json'),JSON.stringify({checkedAt:new Date().toISOString(),...info,decodedFrameAtSeconds:8,passed:true},null,2));
  console.log(JSON.stringify(info));
}finally{await browser.close();}

