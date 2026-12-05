import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {mkdir,writeFile} from 'node:fs/promises';
import {createServer} from 'vite';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
test('real browser PCM capture, bounded append storage, interrupted tail and replayable canonical export',{timeout:90000},async t=>{
  const server=await createServer({configFile:false,root,server:{host:'127.0.0.1',port:0,hmr:false,watch:{ignored:['**']}},optimizeDeps:{noDiscovery:true,include:[]}});
  await server.listen();t.after(()=>server.close());
  const {chromium}=createRequire(import.meta.url)(resolve(process.env.KDL_TEST_MODULES||'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules','playwright'));
  const browser=await chromium.launch({executablePath:process.env.KDL_TEST_BROWSER||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--no-proxy-server','--autoplay-policy=no-user-gesture-required']});t.after(()=>browser.close());
  const page=await browser.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
  const origin='http://127.0.0.1:'+server.httpServer.address().port;
  await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  await page.goto(origin+'/tests/fixtures/interview-stream.html');
  const report={checkedAt:new Date().toISOString(),environment:'CHROME_REAL_IDB_AUDIOWORKLET_WORKER_SYNTHETIC_INPUT',checks:[],errors};
  const output=resolve(root,'evidence/interview-stream-browser-'+Date.now());await mkdir(output,{recursive:true});
  try{
    report.checks=await page.evaluate(async()=>{const fixture=await import('/tests/fixtures/interview-stream.mjs');return fixture.run();});
    const before=await page.evaluate(async()=>(await import('/tests/fixtures/interview-stream.mjs')).checkpoint());
    await page.reload();assert.deepEqual(await page.evaluate(async()=>(await import('/tests/fixtures/interview-stream.mjs')).checkpoint()),before);
    report.checks.push('actual page reload preserves all canonical block bytes and first text');assert.equal(errors.length,0);assert.ok(report.checks.length>=18);report.passed=true;
  }catch(error){report.failure=error.message;throw error;}finally{await writeFile(resolve(output,'report.json'),JSON.stringify(report,null,2));t.diagnostic(output);}
});
