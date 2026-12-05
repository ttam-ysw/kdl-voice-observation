import {createRequire} from 'node:module';
import {writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
const {chromium}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const previewUrl=process.env.KDL_DESIGN_PREVIEW_URL||'http://127.0.0.1:4231/';
const out=process.env.KDL_UI_EVIDENCE_DIR||fileURLToPath(new URL('evidence/',import.meta.url)),report={checks:[],errors:[],limits:['Local Chrome, fictional data and simulated phone widths; no physical phone test.']};
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true}),page=await browser.newPage({viewport:{width:390,height:844}});
page.on('pageerror',e=>report.errors.push(String(e)));
function check(name,pass,detail){report.checks.push({name,pass,detail});if(!pass)throw Error(name+': '+JSON.stringify(detail));}
const settled=()=>page.waitForFunction(()=>document.body.dataset.entry==='settled');
const flipSettled=()=>page.waitForFunction(()=>!document.querySelector('.deck')?.dataset.flipping);
const animation=n=>n.getAnimations().filter(a=>a.effect.getKeyframes().some(f=>f.transform)).map(a=>({timing:a.effect.getTiming(),frames:a.effect.getKeyframes()}));
try{
 for(const width of [390,320]){
  await page.setViewportSize({width,height:844});await page.goto(previewUrl);await settled();
  await page.getByRole('button',{name:'＋ 创建',exact:true}).click();await page.getByRole('button',{name:'创建并选人'}).click();
  const entries=await page.locator('.deck>.candidate-card').evaluateAll(ns=>ns.map(n=>{const a=n.getAnimations().find(a=>a.effect.getKeyframes()[0].transform?.includes('translateX'));return{delay:a.effect.getTiming().delay,frames:a.effect.getKeyframes().map(f=>({transform:f.transform,easing:f.easing})),x:n.getBoundingClientRect().left};}));
  check(`${width}: five cards start upright off the right edge`,entries.length===5&&entries.every(e=>e.frames[0].transform.includes('rotate(0deg)')&&e.x>width),entries);
  check(`${width}: arrival proceeds from rightmost slot to leftmost`,entries.every((e,i)=>e.delay===(4-i)*70),entries.map(e=>e.delay));
  check(`${width}: moving cards turn into distinct fan angles`,entries.every((e,i)=>e.frames.at(-1).transform.includes('rotate('+[-12,-6,0,6,12][i]+'deg)')),entries.map(e=>e.frames.at(-1)));
  await page.waitForTimeout(470);await page.locator('.phone-shell').screenshot({path:out+`card-deal-moving-${width}.png`});await settled();
  await page.locator('.deck>.candidate-card').evaluateAll(ns=>ns.forEach((n,i)=>n.dataset.slotIdentity='persistent-'+i));
  await page.locator('.flip-candidates').click();
  const turns=await page.locator('.card-turn').evaluateAll(ns=>ns.map(n=>{const a=n.getAnimations()[0];return{delay:a.effect.getTiming().delay,duration:a.effect.getTiming().duration,frames:a.effect.getKeyframes().map(f=>f.transform),offsets:a.effect.getKeyframes().map(f=>f.offset)};}));
  check(`${width}: each card has its own staggered 180 degree turn`,turns.length===5&&turns.every((t,i)=>t.delay===i*85&&t.duration===600&&t.frames[0]==='rotateY(0deg)'&&t.frames.at(-1)==='rotateY(180deg)'),turns);
  const lifts=await page.locator('.candidate-card').evaluateAll(ns=>ns.map(n=>n.getAnimations()[0].effect.getKeyframes().map(f=>f.transform)));
  check(`${width}: each card lifts independently before returning`,lifts.every(f=>f.some(t=>t.includes('translateY(-56px)'))),lifts);
  check(`${width}: whole deck does not rotate`,await page.locator('.deck').evaluate(n=>n.getAnimations().length===0));
  check(`${width}: rotation starts during lift without a long hold`,turns.every(t=>t.offsets[1]*t.duration<=30));
  await page.waitForTimeout(180);const samples=await page.locator('.card-turn').evaluateAll(ns=>ns.map(n=>getComputedStyle(n).transform));check(`${width}: first card turns while final card still waits`,samples[0]!==samples[4]&&samples[4]==='matrix(1, 0, 0, 1, 0, 0)',samples);
  await page.locator('.phone-shell').screenshot({path:out+`card-flip-moving-${width}.png`});await flipSettled();
  const backs=await page.locator('.candidate-card').evaluateAll(ns=>ns.map(n=>({id:n.dataset.subject,slot:n.dataset.slotIdentity,face:n.querySelector('.card-face[aria-hidden="false"]').className,backface:getComputedStyle(n.querySelector('.face-back')).backfaceVisibility})));
  check(`${width}: same five physical cards show their alternate backs`,backs.every((b,i)=>b.slot==='persistent-'+i&&b.face.includes('face-back')&&b.backface==='hidden'),backs);
  await page.locator('.phone-shell').screenshot({path:out+`card-backs-${width}.png`});await page.locator('.flip-candidates').click();await flipSettled();
  check(`${width}: reverse flip restores original face and order`,await page.locator('.candidate-card').evaluateAll(ns=>ns.map(n=>n.dataset.subject).join(',')==='blue02,red01,blue07,red03,blue09'));
  await page.locator('[data-class="ended"]').click();await settled();await page.locator('.review-deck .subject-card').first().click();
  const subjectTurn=await page.locator('.subject-flipper').evaluate(animation);check(`${width}: object review turns once to 180 degree back`,subjectTurn[0].frames.at(-1).transform==='rotateY(180deg)'&&!JSON.stringify(subjectTurn).includes('1080'),subjectTurn);
  check(`${width}: object opening speed increases by 15 percent`,Math.abs(subjectTurn[0].timing.duration-850/1.15)<.01,subjectTurn[0].timing.duration);
  const continuous=await page.evaluate(()=>{const dialog=document.querySelector('#subject-panel'),rotor=document.querySelector('.subject-flipper'),animations=[...dialog.getAnimations(),...rotor.getAnimations()],duration=animations[0].effect.getTiming().duration;animations.forEach(a=>a.pause());const samples=[0,.06,.18,.32,.5,.74].map(fraction=>{animations.forEach(a=>a.currentTime=duration*fraction);const b=dialog.getBoundingClientRect(),matrix=new DOMMatrix(getComputedStyle(rotor).transform);return{fraction,width:b.width,height:b.height,angle:Math.atan2(-matrix.m13,matrix.m11)*180/Math.PI};});animations.forEach(a=>{a.currentTime=0;a.play();});return samples;});
  check(`${width}: record card expands and turns continuously from the start`,continuous.slice(1).every((sample,i)=>sample.width>continuous[i].width+.05&&sample.angle>continuous[i].angle+.05),continuous);
  await page.waitForFunction(()=>document.querySelector('#subject-panel').dataset.morph==='open');
  const bounds=await page.evaluate(()=>{const p=document.querySelector('.phone-shell').getBoundingClientRect(),d=document.querySelector('#subject-panel').getBoundingClientRect();return{left:d.left-p.left,right:p.right-d.right,top:d.top-p.top,bottom:p.bottom-d.bottom,background:document.body.dataset.view};});
  check(`${width}: record back remains a floating panel over workbench`,bounds.left>=15&&bounds.right>=15&&bounds.top>=48&&bounds.bottom>=48&&bounds.background==='workbench',bounds);
  check(`${width}: object records are visible and scroll inside the back`,await page.locator('.records-panel .record').count()===3&&await page.locator('.records-panel').evaluate(n=>n.scrollWidth<=n.clientWidth));
  await page.locator('.phone-shell').screenshot({path:out+`subject-back-floating-${width}.png`});
  await page.locator('.record-meta button').first().click();await page.waitForFunction(()=>document.querySelector('#review-panel').dataset.morph==='open');await page.frameLocator('#detail-frame').locator('.confirm').click();await page.waitForFunction(()=>!document.querySelector('#review-panel').open);
  check(`${width}: nested judgment returns to record back`,await page.locator('#subject-panel').evaluate(n=>n.open)&&await page.locator('.records-panel .record small').first().textContent().then(t=>t.includes('已确认')));
  await page.getByRole('button',{name:'收起对象记录'}).click();const closing=await page.locator('.subject-flipper').evaluate(animation);check(`${width}: return to the source card also runs 15 percent faster`,Math.abs(closing[0].timing.duration-480/1.15)<.01,closing[0].timing.duration);await page.waitForFunction(()=>!document.querySelector('#subject-panel').open);check(`${width}: closing restores the original object card`,await page.locator('.review-deck .subject-card').first().evaluate(n=>getComputedStyle(n).visibility==='visible'));
 }
 await page.locator('.review-deck .subject-card').first().click();await page.waitForTimeout(120);await page.keyboard.press('Escape');await page.waitForFunction(()=>!document.querySelector('#subject-panel').open);check('closing mid-turn leaves no stuck dialog or hidden card',await page.locator('.review-deck .subject-card').first().evaluate(n=>getComputedStyle(n).visibility==='visible'));
 await page.emulateMedia({reducedMotion:'reduce'});await page.locator('.review-deck .subject-card').first().click();await page.waitForFunction(()=>document.querySelector('#subject-panel').dataset.morph==='open');check('reduced motion shows the same 180 degree record back',await page.locator('.subject-flipper').evaluate(n=>n.style.transform==='rotateY(180deg)'&&n.getAnimations().length===0));
 check('no script errors',report.errors.length===0,report.errors);
}catch(e){report.failure=String(e);await page.screenshot({path:out+'card-motion-r2-failure.png'});}
finally{await browser.close();await writeFile(out+'card-motion-r2-verification.json',JSON.stringify(report,null,2));console.log(JSON.stringify({checks:report.checks.length,passed:report.checks.filter(c=>c.pass).length,failure:report.failure,errors:report.errors,failed:report.checks.filter(c=>!c.pass)},null,2));if(report.failure)process.exitCode=1;}
