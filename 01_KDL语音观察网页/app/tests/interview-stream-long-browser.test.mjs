import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {mkdir,writeFile} from 'node:fs/promises';
import {appRoot} from '../scripts/files.mjs';
test('real IDB bounded long storage and local canonical ASR adapter',{timeout:300000},async t=>{
  const server=await createServer({root:appRoot,configFile:false,server:{host:'127.0.0.1',port:0,hmr:false,watch:{ignored:['**']}},optimizeDeps:{noDiscovery:true,include:[]}});await server.listen();t.after(()=>server.close());
  const {chromium,webkit}=createRequire(import.meta.url)(resolve(process.env.KDL_TEST_MODULES||'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules','playwright'));
  const isWebkit=process.env.KDL_STREAM_TEST_WEBKIT==='1',profile=resolve(appRoot,'../../.tmp-interview-stream-webkit-'+Date.now());
  if(isWebkit)await mkdir(profile,{recursive:true});
  const browser=isWebkit?await webkit.launchPersistentContext(profile,{executablePath:'C:/Users/30878/AppData/Local/ms-playwright/webkit-2336/Playwright.exe',headless:true,env:{...process.env,TEMP:profile,TMP:profile}}):await chromium.launch({executablePath:process.env.KDL_TEST_BROWSER||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--no-proxy-server']});t.after(()=>browser.close());const page=await browser.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
  const origin='http://127.0.0.1:'+server.httpServer.address().port;await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());await page.goto(origin+'/tests/fixtures/interview-stream.html');
  const blockCount=isWebkit?600:18000,output=resolve(appRoot,'evidence/interview-stream-long-'+(isWebkit?'webkit-':'')+Date.now());await mkdir(output,{recursive:true});const report={checkedAt:new Date().toISOString(),scope:(isWebkit?'WINDOWS_WEBKIT':'CHROME')+'_REAL_IDB_SYNTHETIC_'+blockCount/300+'MIN_AUDIO_NOT_DEVICE_SOAK',errors};
  let polling=false;const progress=setInterval(async()=>{if(polling)return;polling=true;try{const current=await page.evaluate(()=>window.longProgress??null);await writeFile(resolve(output,'progress.json'),JSON.stringify(current));}catch{}finally{polling=false;}},10000);t.after(()=>clearInterval(progress));t.diagnostic(output);
  try{report.local=await page.evaluate(async()=>(await import('/tests/fixtures/interview-stream-long.mjs')).localAsr());report.storage=await page.evaluate(async count=>(await import('/tests/fixtures/interview-stream-long.mjs')).longStorage(count),blockCount);assert.equal(errors.length,0);report.passed=true;}catch(error){report.failure=error.message;report.progress=await page.evaluate(()=>window.longProgress).catch(()=>null);throw error;}finally{await writeFile(resolve(output,'report.json'),JSON.stringify(report,null,2));t.diagnostic(output);}
});
