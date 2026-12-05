// Render the new fictional class returned by the preview API with the current report component.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createServer} from 'vite';
import vue from '@vitejs/plugin-vue';
import {unzipSync} from 'fflate';
import {analyzeClass,analyzeStudent,studentResultRows} from '../frontend-pilot/src/tgmd/analysis.ts';
const app=resolve(import.meta.dirname,'..'),output=resolve(app,'evidence/tgmd-class-report-demo-20261022');
const result=JSON.parse(await readFile(resolve(output,'server-result.json'),'utf8'));
const expected=JSON.parse(await readFile(resolve(output,'fictional-class.json'),'utf8'));
assert.equal(result.ok,true);assert.deepEqual(result.assessment.students,expected.assessment.students);
assert.deepEqual(result.roster.students,expected.roster.students);
assert.equal(analyzeClass(result.assessment).stats.dq.n,30);
assert.ok(result.assessment.students.every(s=>studentResultRows(analyzeStudent(s,result.assessment.date)).every(row=>row.status==='可计算')));
const base='/evidence/tgmd-class-report-demo-20261022';
await writeFile(resolve(output,'index.html'),`<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>TGMD虚构30人报告预览</title><style>html,body{margin:0;background:#f7f8f6;font-family:"Microsoft YaHei",sans-serif}#app{max-width:1180px;margin:auto;padding:20px;box-sizing:border-box}</style><div id="app"></div><script type="module" src="${base}/entry.ts"></script></html>`);
await writeFile(resolve(output,'entry.ts'),`import {createApp} from 'vue';import Fixture from './Fixture.vue';createApp(Fixture).mount('#app');`);
await writeFile(resolve(output,'Fixture.vue'),`<script setup lang="ts">import TgmdReport from '/frontend-pilot/src/components/tgmd/TgmdReport.vue';import result from './server-result.json';const assessment=result.assessment;</script><template><TgmdReport :assessment="assessment"/></template>`);
const server=await createServer({root:app,configFile:false,plugins:[vue()],cacheDir:resolve(output,'.vite'),optimizeDeps:{noDiscovery:true,entries:[resolve(output,'entry.ts')],include:['vue','reka-ui']},server:{host:'127.0.0.1',port:0,watch:null},logLevel:'error'});
const runtime=process.env.KDL_TEST_MODULES||'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
const require=createRequire(resolve(runtime,'package.json')),{chromium}=require('playwright');
let browser;const checks=[];const pageErrors=[];const exports=[];
try{
  await server.listen();
  browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--no-proxy-server']});
  const page=await browser.newPage({viewport:{width:1200,height:900},acceptDownloads:true});
  page.on('pageerror',e=>pageErrors.push(e.message));
  await page.goto(server.resolvedUrls.local[0].replace(/\/$/,'')+base+'/index.html');
  await page.getByTestId('tgmd-report').waitFor();
  assert.equal(await page.getByTestId('tgmd-report-select').locator('option').count(),31);
  checks.push('class and all 30 students selectable');
  for(const [label,studentId,expectedPages] of [['class','',3],['personal',result.assessment.students[3].id,2]]){
    await page.getByTestId('tgmd-report-select').selectOption(studentId);
    assert.equal(await page.getByTestId('tgmd-pending-results').count(),0);
    assert.equal(await page.getByTestId('tgmd-unavailable-results').count(),0);
    if(!studentId)assert.match(await page.getByTestId('tgmd-report').innerText(),/有效人数 n=30/);
    else assert.match(await page.getByTestId('tgmd-report').innerText(),/[78]岁\d+个月/);
    await page.screenshot({path:resolve(output,label+'-web.png'),fullPage:true});
    await page.setViewportSize({width:390,height:844});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.screenshot({path:resolve(output,label+'-mobile.png'),fullPage:false});
    await page.setViewportSize({width:1200,height:900});
    await page.getByTestId('tgmd-export-png').click();
    await page.getByTestId('tgmd-report-png-preview').waitFor();
    assert.match(await page.getByTestId('tgmd-a4-preview').innerText(),new RegExp(expectedPages+'页'));
    for(const [button,suffix] of [['tgmd-export-pdf','A4.pdf'],['tgmd-export-page-images','A4-images.zip'],['tgmd-export-excel','data.xlsx']]){
      const waiting=page.waitForEvent('download');await page.getByTestId(button).click();const download=await waiting;
      await download.saveAs(resolve(output,label+'-'+suffix));
    }
    const images=unzipSync(new Uint8Array(await readFile(resolve(output,label+'-A4-images.zip'))));
    assert.equal(Object.keys(images).length,expectedPages);
    for(const [name,bytes]of Object.entries(images))await writeFile(resolve(output,label+'-'+name),bytes);
    exports.push({label,pages:expectedPages,studentId:studentId||null});
    checks.push(label+' report renders complete data without notices; 390px fits; PDF, PNG and data export succeed');
  }
  assert.deepEqual(pageErrors,[]);checks.push('no browser page errors');
  await writeFile(resolve(output,'report-render-verification.json'),JSON.stringify({ok:true,source:'server readback of new fictional class; local current report component',assessmentId:result.assessment.id,version:result.assessment.version,checks,exports,pageErrors},null,2));
  console.log(JSON.stringify({ok:true,checks,exports}));
}finally{await browser?.close();await server.close();}
