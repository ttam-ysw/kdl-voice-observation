import {browserDependencies} from '../../../app/tests/m028/online-browser-fixture.mjs';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const base=process.env.DEMO_URL||'http://127.0.0.1:4320/design/feature-trim-navigation-20261030-e7b3/';
const publication=await readFile(new URL('./publication-build.json',import.meta.url),'utf8').then(JSON.parse).catch(()=>null);
const folder=new URL('./evidence/motion/'+new Date().toISOString().replace(/[:.]/g,'-')+'/',import.meta.url);await mkdir(folder,{recursive:true});
const {chromium,executablePath}=browserDependencies(),browser=await chromium.launch({executablePath,headless:true});
const results=[],errors=[],requests=[],screens=[];let page,context;
const btn=name=>page.getByRole('button',{name,exact:true});
const id=name=>page.locator(`[data-testid="${name}"]:not([aria-hidden="true"] *):not([inert] *)`).filter({visible:true});
const check=(name,result)=>{assert.ok(result,name);results.push({name,result:'PASSED'});};
async function shot(name){const path=fileURLToPath(new URL(name+'.png',folder));await page.screenshot({path});screens.push({name,path,viewport:page.viewportSize()});}
async function idle(){await page.locator('[data-kdl-page-transition]').waitFor({state:'detached'});await page.waitForFunction(()=>!document.querySelector('#app[data-area-moving="true"]'));}
async function fresh(role='admin',viewport={width:390,height:844},reducedMotion='no-preference'){
 await context?.close();context=await browser.newContext({viewport,reducedMotion});page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(new URL(r.url()).origin!==new URL(base).origin||r.url().includes('/api/'))requests.push(r.url());});await page.goto(base+'?role='+role);await id('lesson-sample').waitFor();
}
async function frozen(name,direction,scope){
 const layer=page.locator(`[data-kdl-page-transition="${direction}"][data-motion-state="running"]`);await layer.waitFor();
 const info=await layer.evaluate(async(el)=>{
  const animations=el.getAnimations({subtree:true});for(const a of animations){a.pause();await a.ready;a.currentTime=Number(a.effect.getTiming().duration)*.45;}
  await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
  const rect=el.getBoundingClientRect();return{top:rect.top,width:rect.width,left:rect.left,durations:animations.filter(a=>a.effect.target?.hasAttribute('data-kdl-page-plane')).map(a=>a.effect.getTiming().duration),planes:[...el.querySelectorAll('[data-kdl-page-plane]')].map(p=>({name:p.getAttribute('data-kdl-page-plane'),x:p.getBoundingClientRect().x,transform:getComputedStyle(p).transform})),identityCount:el.querySelectorAll('[id],[data-testid]').length,hidden:el.getAttribute('aria-hidden'),inert:el.inert};
 });
 check(name+': expected duration',info.durations.length===2&&info.durations.every(d=>d===(direction==='forward'?480:300)));
 check(name+': both planes move',info.planes.every(p=>p.transform!=='none')&&Math.abs(info.planes[0].x-info.planes[1].x)>8);
 check(name+': inert snapshots without duplicated identities',info.inert&&info.hidden==='true'&&info.identityCount===0);
 const box=await scope.boundingBox();check(name+': animation uses exact content area',Math.abs(info.top-box.y)<1&&Math.abs(info.width-box.width)<1);
 await shot(name);await layer.evaluate(el=>el.getAnimations({subtree:true}).forEach(a=>a.play()));await idle();return info;
}
try{
 await fresh();const tabs=page.locator('.full-tabs').first(),header=page.locator('.full-header').first(),home=page.locator('.full-home-content:not([aria-hidden="true"])');
 const initialTabs=await tabs.boundingBox(),initialHeader=await header.boundingBox();await btn('在线课堂管理').click();
 await frozen('01-workbench-to-management','forward',home);check('Tabs remain fixed in management',JSON.stringify(await tabs.boundingBox())===JSON.stringify(initialTabs)&&JSON.stringify(await header.boundingBox())===JSON.stringify(initialHeader));check('Management actions replace workspace actions',await btn('班级名单').isVisible());check('Tab focus stays on selected control',await btn('在线课堂管理').evaluate(el=>el===document.activeElement));
 await btn('课堂工作台').click();await frozen('02-management-to-workbench','back',home);check('Workbench actions restored',await btn('TGMD 测评').isVisible());await shot('03-workbench-settled');
 await btn('在线课堂管理').click();await page.locator('[data-motion-state="running"][data-kdl-page-transition]').waitFor();await btn('课堂工作台').click();await idle();check('Rapid reversal keeps latest tab and cleans clones',await home.getAttribute('data-home-tab')==='workspace'&&await page.locator('[data-kdl-page-transition]').count()===0);check('Content not left inert',!await home.evaluate(el=>el.inert||getComputedStyle(el).visibility==='hidden'));
 await btn('课堂工作台').focus();await page.keyboard.press('ArrowRight');await idle();check('Keyboard arrow switches with selected focus',await home.getAttribute('data-home-tab')==='manage'&&await btn('在线课堂管理').evaluate(el=>el===document.activeElement));await page.keyboard.press('ArrowLeft');await idle();
 await btn('TGMD 测评').click();await frozen('04-tgmd-entry','forward',page.locator('[data-demo-area="tgmd"]:not([aria-hidden="true"])'));check('TGMD entrance restores heading focus',await page.locator('.dt-header h2').evaluate(el=>el===document.activeElement));
 await id('tgmd-filter-ongoing').click();await id('tgmd-back').click();await frozen('05-tgmd-return','back',page.locator('[data-demo-area="classroom"]:not([aria-hidden="true"])'));check('TGMD return restores trigger focus',await btn('TGMD 测评').evaluate(el=>el===document.activeElement));
 await btn('TGMD 测评').click();await idle();check('TGMD filter survives round trip',await id('tgmd-filter-ongoing').getAttribute('aria-pressed')==='true');await shot('06-tgmd-settled');await id('tgmd-back').click();await idle();
 await btn('在线课堂管理').click();await page.locator('[data-kdl-page-transition][data-motion-state="running"]').waitFor();await page.setViewportSize({width:430,height:844});await idle();check('Resize cancels safely with correct selected content',await home.getAttribute('data-home-tab')==='manage'&&await btn('班级名单').isVisible());
 await btn('课堂工作台').click();await idle();await btn('TGMD 测评').click();await page.locator('[data-kdl-page-transition][data-motion-state="running"]').waitFor();await page.setViewportSize({width:390,height:844});await idle();check('TGMD resize cancellation leaves active page usable',await id('tgmd-create').isEnabled());
 await id('tgmd-back').click();await idle();await btn('TGMD 测评').click();await page.locator('[data-kdl-page-transition][data-motion-state="running"]').waitFor();await id('demo-options').click();await page.locator('[role="dialog"][data-dialog-phase="open"]').waitFor();await idle();check('Options safely interrupts TGMD entry',await page.getByRole('dialog').evaluate(el=>el.contains(document.activeElement)));await btn('收起选项').click();await page.getByRole('dialog').waitFor({state:'hidden'});check('Interrupted TGMD entrance remains usable after dialog',await id('tgmd-create').isEnabled());
 await fresh('admin',{width:320,height:568});const scroller=page.locator('.classroom-list');await scroller.evaluate(el=>el.scrollTop=el.scrollHeight);const scroll=await scroller.evaluate(el=>el.scrollTop);check('Narrow viewport exercises actual list scroll',scroll>0);await btn('在线课堂管理').click();await idle();await btn('课堂工作台').click();await idle();check('Per-tab list scroll restored',Math.abs(await scroller.evaluate(el=>el.scrollTop)-scroll)<1);await btn('TGMD 测评').click();await idle();await shot('07-tgmd-320');await id('tgmd-back').click();await idle();check('TGMD return preserves list scroll',Math.abs(await scroller.evaluate(el=>el.scrollTop)-scroll)<1);
 for(const role of ['admin','observer'])for(const width of [390,430,1280]){
  await fresh(role,{width,height:width===1280?900:844});await btn('TGMD 测评').click();await idle();check(`${role} ${width}: no horizontal overflow`,await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&[...document.querySelectorAll('.demo-child:not([style*="display: none"])')].every(el=>el.scrollWidth<=el.clientWidth+1)));await shot(`${role}-tgmd-${width}`);await id('tgmd-back').click();await idle();check(`${role} ${width}: successful return`,await btn('TGMD 测评').isVisible());
 }
 await fresh('admin',{width:390,height:844},'reduce');await btn('在线课堂管理').click();await idle();check('Reduced motion tab change is immediate and usable',await btn('班级名单').isVisible());await btn('课堂工作台').click();await idle();await btn('TGMD 测评').click();await idle();check('Reduced motion TGMD entry has no animated clone',await id('tgmd-create').isEnabled()&&await page.locator('[data-kdl-page-transition]').count()===0);await id('tgmd-back').click();await idle();check('Reduced motion return works',await btn('TGMD 测评').isVisible());
 check('No runtime errors',errors.length===0);check('No external or business API calls',requests.length===0);
}catch(error){results.push({name:'Motion journey',result:'FAILED',error:String(error),stack:error.stack});await shot('failure').catch(()=>{});process.exitCode=1;}
finally{await browser.close();const report={base,archiveSha256:publication?.archiveSha256,results,errors,requests,screens,passed:results.filter(r=>r.result==='PASSED').length,failed:results.filter(r=>r.result==='FAILED').length};await writeFile(new URL('report.json',folder),JSON.stringify(report,null,2));await writeFile(new URL('./evidence/motion-latest.json',import.meta.url),JSON.stringify(report,null,2));console.log(JSON.stringify({base,passed:report.passed,failed:report.failed,folder:fileURLToPath(folder),failures:results.filter(r=>r.result==='FAILED')}));}
