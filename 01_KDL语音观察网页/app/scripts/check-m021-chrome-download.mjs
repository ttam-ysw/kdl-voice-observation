// Isolate a Windows Chrome crash from KDL: no app modules, database or server.
import { createRequire } from 'node:module';
import { mkdtemp, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const { chromium }=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const profile=await mkdtemp(join(tmpdir(),'m021-chrome-download-')),checks=[];
const downloadsPath=join(profile,'test-downloads');await mkdir(downloadsPath);
for(let i=0;i<2;i++){
 let context;
 try {
  context=await chromium.launchPersistentContext(profile,{headless:true,executablePath:process.env.M021_BROWSER_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',acceptDownloads:true,downloadsPath});
  const page=await context.newPage();await page.setContent('<button>Download synthetic bytes</button>');
  await page.evaluate(()=>document.querySelector('button').onclick=()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['synthetic isolated bytes'],{type:'application/zip'}));a.download='synthetic.zip';a.click();});
  const next=page.waitForEvent('download');await page.locator('button').click();const d=await next;await d.saveAs(join(profile,`result-${i}.zip`));checks.push({iteration:i,passed:true});
 }catch(e){checks.push({iteration:i,passed:false,error:e.message});process.exitCode=1;}
 finally{await context?.close();}
}
await writeFile(new URL('../evidence/m021-real/chrome-download-diagnostic.json',import.meta.url),JSON.stringify({checks},null,2));console.log(JSON.stringify(checks));
