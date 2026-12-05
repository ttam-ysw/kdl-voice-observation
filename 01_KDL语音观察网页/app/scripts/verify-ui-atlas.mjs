import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {writeFile,readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const out=resolve('evidence/ui-atlas-20261005'),file=resolve('../design/UI全界面批注册-20261005/打开批注册.html');
const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
const report={checks:[],errors:[]};const check=(name,value)=>{report.checks.push({name,pass:!!value});assert(value,name);};
try{
 const context=await browser.newContext({viewport:{width:1440,height:1000},acceptDownloads:true}),page=await context.newPage();page.on('pageerror',e=>report.errors.push(e.message));
 await page.goto(pathToFileURL(file).href);await page.locator('#screen').waitFor();await page.waitForFunction(()=>document.querySelector('#screen').naturalWidth>0);
 check('all 47 interfaces are indexed',await page.locator('.scene').count()===47);
 check('58 embedded screenshot images decode',await page.evaluate(async()=>{let images=[];for(const s of DATA.scenes)for(const image of s.images){const n=new Image();n.src=image.data;await n.decode();images.push(n);}return images.length===58;}));
 const relations=await page.evaluate(()=>DATA.scenes.every(s=>s.parents.every(id=>DATA.scenes.some(p=>p.id===id))));check('every parent relation points to an existing interface',relations);
 await page.locator('#comment').fill('测试批注：缩小标题并保留原始记录。');
 await page.locator('[data-tool="rect"]').click();const box=await page.locator('#ink').boundingBox();await page.mouse.move(box.x+35,box.y+75);await page.mouse.down();await page.mouse.move(box.x+250,box.y+160,{steps:10});await page.mouse.up();
 check('drawing and text autosave together',await page.evaluate(()=>state.items.W01.note.includes('测试批注')&&Object.values(state.items.W01.drawings)[0].length===1));
 await page.locator('#next').click();await page.locator('#previous').click();check('notes survive page navigation',(await page.locator('#comment').inputValue()).includes('测试批注'));
 await page.reload();await page.waitForFunction(()=>document.querySelector('#screen').naturalWidth>0);check('notes and drawings persist across reload',await page.evaluate(()=>state.items.W01.note.includes('测试批注')&&Object.values(state.items.W01.drawings)[0].length===1));
 await page.locator('#map-open').click();check('hierarchy map contains all entries',await page.locator('#map-body tr').count()===47);await page.locator('#map-close').click();
 await page.locator('[data-filter="confirm"]').click();check('confirmation filter includes dedicated and inline confirmations',await page.locator('.scene').count()>=7);await page.locator('[data-filter="all"]').click();
 const [jsonDownload]=await Promise.all([page.waitForEvent('download'),page.locator('#export-json').click()]);await jsonDownload.saveAs(resolve(out,'test-annotations.json'));const json=JSON.parse(await readFile(resolve(out,'test-annotations.json')));check('JSON export contains notes and geometry',json.items.W01.note.includes('测试批注')&&Object.values(json.items.W01.drawings)[0].length===1);
 const [htmlDownload]=await Promise.all([page.waitForEvent('download'),page.locator('#export-html').click()]);await htmlDownload.saveAs(resolve(out,'test-annotated.html'));
 const importedContext=await browser.newContext({viewport:{width:1440,height:1000}}),imported=await importedContext.newPage();imported.on('pageerror',e=>report.errors.push(e.message));await imported.goto(pathToFileURL(resolve(out,'test-annotated.html')).href);await imported.waitForFunction(()=>document.querySelector('#screen').naturalWidth>0);
 check('portable annotated HTML restores without prior browser storage',(await imported.locator('#comment').inputValue()).includes('测试批注')&&await imported.evaluate(()=>Object.values(state.items.W01.drawings)[0].length===1));
 await imported.locator('#comment').fill('临时替换');await imported.locator('#import').setInputFiles(resolve(out,'test-annotations.json'));await imported.waitForFunction(()=>document.querySelector('#save-state').textContent==='批注已导入。');check('JSON annotations can be reimported',(await imported.locator('#comment').inputValue()).includes('测试批注'));
 const [png]=await Promise.all([imported.waitForEvent('download'),imported.locator('#export-image').click()]);await png.saveAs(resolve(out,'test-annotated.png'));check('annotated PNG has valid signature',(await readFile(resolve(out,'test-annotated.png'))).subarray(1,4).toString()==='PNG');
 await importedContext.close();
 // Deliver the pristine artifact; test notes live only in isolated browser profiles.
 await page.evaluate(()=>localStorage.clear());await page.reload();await page.waitForFunction(()=>document.querySelector('#screen').naturalWidth>0);
 await page.screenshot({path:resolve(out,'atlas-desktop.png')});
 await page.setViewportSize({width:390,height:844});await page.screenshot({path:resolve(out,'atlas-mobile.png')});check('annotation page fits mobile viewport',await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 check('no browser script errors',report.errors.length===0);report.pass=true;
}catch(e){report.pass=false;report.failure=e.stack;process.exitCode=1;}finally{await browser.close();await writeFile(resolve(out,'annotation-verification.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));}
