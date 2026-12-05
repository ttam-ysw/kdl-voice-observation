import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {mkdir,writeFile} from 'node:fs/promises';
import {appRoot} from '../scripts/files.mjs';
test('new PCM catalog, original backups, first text and unknown task recovery in real IndexedDB',{timeout:60000},async t=>{
  const server=await createServer({root:appRoot,configFile:false,server:{host:'127.0.0.1',port:0,hmr:false,watch:{ignored:['**']}},optimizeDeps:{noDiscovery:true,include:[]}});await server.listen();t.after(()=>server.close());
  const {chromium}=createRequire(import.meta.url)(resolve(process.env.KDL_TEST_MODULES||'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules','playwright'));
  const browser=await chromium.launch({executablePath:process.env.KDL_TEST_BROWSER||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--no-proxy-server']});t.after(()=>browser.close());const page=await browser.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
  const origin='http://127.0.0.1:'+server.httpServer.address().port;await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  await page.goto(origin+'/tests/fixtures/interview-stream.html');const report={checkedAt:new Date().toISOString(),scope:'REAL_IDB_FICTIONAL_ISOLATED_RECOVERY',errors};const output=resolve(appRoot,'evidence/interview-stream-backup-'+Date.now());await mkdir(output,{recursive:true});
  try{report.checks=await page.evaluate(async()=>(await import('/tests/fixtures/interview-stream-backup.mjs')).run());assert.ok(report.checks.length>=10);assert.equal(errors.length,0);report.passed=true;}catch(error){report.failure=error.message;throw error;}finally{await writeFile(resolve(output,'report.json'),JSON.stringify(report,null,2));t.diagnostic(output);}
});
