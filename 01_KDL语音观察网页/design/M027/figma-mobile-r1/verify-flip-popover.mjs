import {createRequire} from 'node:module';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
const {chromium}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const previewUrl=process.env.KDL_DESIGN_PREVIEW_URL||'http://127.0.0.1:4231/';
const out=process.env.KDL_UI_EVIDENCE_DIR||fileURLToPath(new URL('evidence/',import.meta.url));
const report={checks:[],errors:[],external:[],limits:['Desktop Chrome with simulated mobile viewport; no physical phone, microphone, model or backend.']};
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
const page=await browser.newPage({viewport:{width:390,height:844}});
page.on('pageerror',e=>report.errors.push(String(e)));page.on('request',r=>{if(!r.url().startsWith(previewUrl))report.external.push(r.url());});
function check(name,pass,details){report.checks.push({name,pass,details});if(!pass)throw Error(name+': '+JSON.stringify(details));}
const ids=()=>page.locator('.deck .subject-card').evaluateAll(ns=>ns.map(n=>n.dataset.subject));
const settle=()=>page.waitForFunction(()=>!document.querySelector('.deck')?.dataset.flipping);
async function clickExposed(id){const point=await page.locator(`.deck [data-subject="${id}"]`).evaluate(n=>{const b=n.getBoundingClientRect();for(let y=b.top+12;y<b.bottom-8;y+=8)for(let x=b.left+12;x<b.right-8;x+=8)if(document.elementFromPoint(x,y)?.closest('.subject-card')===n)return{x,y};return null;});if(!point)throw Error('No exposed target '+id);await page.mouse.click(point.x,point.y);}
const measure=id=>page.locator(`.deck [data-subject="${id}"]`).evaluate(n=>({selected:n.getAttribute('aria-pressed'),transform:getComputedStyle(n).transform,z:n.style.zIndex}));
async function waitOpen(){await page.waitForFunction(()=>document.querySelector('#review-panel').dataset.morph==='open');}
async function waitClosed(){await page.waitForFunction(()=>!document.querySelector('#review-panel').open);}
try{
 for(const width of [390,320]){
  await page.setViewportSize({width,height:844});await page.goto(previewUrl);await page.waitForFunction(()=>document.body.dataset.entry==='settled');
  const first=await ids();check(`${width}: first group contains exactly five`,first.length===5,first);
  await clickExposed('blue07');await page.waitForTimeout(560);const selected=await measure('blue07');
  await page.locator('.flip-candidates').click();check(`${width}: flipping disables repeated requests`,await page.locator('.flip-candidates').isDisabled());
  await settle();const second=await ids();check(`${width}: flip reveals five different candidates, ten total`,second.length===5&&new Set([...first,...second]).size===10,{first,second});
  await clickExposed('green08');await page.waitForTimeout(560);await page.locator('.flip-candidates').click();await settle();
  check(`${width}: first selection and original stack survive round trip`,JSON.stringify(await measure('blue07'))===JSON.stringify(selected),{before:selected,after:await measure('blue07')});
  check(`${width}: selection count includes hidden group`,await page.locator('.selection-label').textContent()==='已选择 2 位对象');
  await page.locator('.flip-candidates').click();await settle();check(`${width}: second group also retains selection`,(await measure('green08')).selected==='true');
  const colors=await page.locator('.deck .card-face[aria-hidden="false"]').evaluateAll(ns=>ns.map(n=>getComputedStyle(n).backgroundColor));check(`${width}: other five retain green blue red palette`,colors.every(c=>['rgb(237, 246, 239)','rgb(232, 242, 247)','rgb(255, 240, 237)'].includes(c)),colors);
  await page.locator('.phone-shell').screenshot({path:out+`candidates-second-${width}.png`});
  await page.getByRole('button',{name:'对象',exact:true}).click();check(`${width}: object manager caps candidates at ten`,await page.locator('.object-items span').count()===10&&!(await page.locator('#object-number').isVisible()));await page.locator('[data-panel-cancel]').click();
 }
 await page.setViewportSize({width:390,height:844});await page.locator('.go').click();await page.waitForFunction(()=>document.body.dataset.view==='observe');
 const recorder=page.frameLocator('#recorder-frame'),record=recorder.getByTestId('record-button');await record.waitFor();await page.waitForTimeout(650);
 const box=await record.boundingBox();await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.waitForTimeout(1250);await page.mouse.up();await recorder.getByTestId('details-p1').waitFor();await page.waitForTimeout(3600);
 await recorder.getByTestId('details-p1').click();
 const motion=await page.locator('#review-panel').evaluate(n=>n.getAnimations().map(a=>({duration:a.effect.getTiming().duration,frames:a.effect.getKeyframes().length})));
 check('three-dot panel uses original sampled spring outline',motion.some(m=>m.duration===460&&m.frames===63),motion);
 await waitOpen();check('observation remains active under the panel',await page.locator('.view.active').getAttribute('data-view')==='observe');
 check('original motion module loaded directly',await page.evaluate(()=>performance.getEntriesByType('resource').some(r=>r.name.endsWith('/_source/history-popover-motion.js'))));
 const detail=page.frameLocator('#detail-frame');
 for(const width of [390,320]){
  await page.setViewportSize({width,height:844});await page.waitForTimeout(200);
  const bounds=await page.evaluate(()=>{const p=document.querySelector('.phone-shell').getBoundingClientRect(),d=document.querySelector('#review-panel').getBoundingClientRect(),s=getComputedStyle(document.querySelector('#review-panel'),'::backdrop');return{left:d.left-p.left,right:p.right-d.right,top:d.top-p.top,bottom:p.bottom-d.bottom,width:d.width,height:d.height,backdrop:s.backgroundColor,filter:s.backdropFilter};});
  check(`${width}: floating panel leaves visible space on all sides`,bounds.left>=15.9&&bounds.right>=15.9&&bounds.top>=48&&bounds.bottom>=48,bounds);
  check(`${width}: background stays clear`,bounds.backdrop==='rgba(0, 0, 0, 0)'&&bounds.filter==='none',bounds);
  const footer=await detail.locator('.confirm').boundingBox(),dialog=await page.locator('#review-panel').boundingBox();check(`${width}: confirm stays inside the panel`,footer.y>=dialog.y&&footer.y+footer.height<=dialog.y+dialog.height,{footer,dialog});
  const overflow=await detail.locator('html').evaluate(n=>({width:n.clientWidth,scroll:n.scrollWidth}));check(`${width}: detail has no horizontal overflow`,overflow.width>=overflow.scroll,overflow);
  await page.locator('.phone-shell').screenshot({path:out+`floating-review-${width}.png`});
 }
 await detail.locator('.thumb').first().focus();await page.keyboard.press('Home');check('slider still responds in bounded panel',await detail.locator('.thumb').first().getAttribute('aria-valuenow')==='-1');
 await detail.locator('.close').click();const closing=await page.locator('#review-panel').evaluate(n=>({open:n.open,state:n.dataset.morph}));check('close plays original return motion before dismissal',closing.open&&closing.state==='closing',closing);await waitClosed();
 check('dismissal keeps original observation card',await recorder.locator('.m021-card[data-record-id="p1"]').count()===1&&await page.locator('.view.active').getAttribute('data-view')==='observe');
 await recorder.getByTestId('details-p1').click();await waitOpen();await detail.locator('.close').focus();await page.keyboard.press('Escape');await waitClosed();check('Escape dismisses from inside iframe',!(await page.locator('#review-panel').evaluate(n=>n.open)));
 await recorder.getByTestId('details-p1').click();await waitOpen();await detail.locator('.confirm').click();await waitClosed();check('confirmation returns to the same observation',await page.locator('.view.active').getAttribute('data-view')==='observe');
 await page.emulateMedia({reducedMotion:'reduce'});await page.getByRole('button',{name:'‹ 工作台',exact:true}).click();await page.getByRole('button',{name:'＋ 创建',exact:true}).click();await page.getByRole('button',{name:'创建并选人'}).click();await page.locator('.flip-candidates').click();await settle();check('reduced motion flips to other five without animation',JSON.stringify(await ids())===JSON.stringify(['green01','blue04','red06','green08','red10']));
 check('no browser errors',report.errors.length===0,report.errors);check('no external requests',report.external.length===0,report.external);
 report.sourceHash=createHash('sha256').update(await readFile(new URL('../../../app/frontend/history-popover-motion.js',import.meta.url))).digest('hex');
}catch(e){report.failure=String(e);await page.screenshot({path:out+'flip-popover-failure.png'});}
finally{await browser.close();await writeFile(out+'flip-popover-verification.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));if(report.failure)process.exitCode=1;}
