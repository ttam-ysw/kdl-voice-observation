import {resolve} from 'node:path';
import {writeFile} from 'node:fs/promises';

export async function verifyUiAnnotations({page,output,check}) {
 const shot=name=>page.screenshot({path:resolve(output,name+'.png')});
 const workbench=()=>page.waitForFunction(()=>document.querySelector('.m027-card-portal')?.dataset.entry==='settled');
 const opened=()=>page.waitForFunction(()=>document.querySelector('[data-testid="fusion-dialog"]')?.dataset.morph==='open');
 const closed=()=>page.waitForFunction(()=>!document.querySelector('[data-testid="fusion-dialog"]'));
 const navigated=()=>page.waitForFunction(()=>document.querySelectorAll('.fusion-record-page').length===1&&!document.querySelector('.fusion-record-page').inert);
 await page.setViewportSize({width:390,height:844});await workbench();
 check('W01 both secondary actions have visible button boundaries',await page.locator('.coverage-entry-row>button').evaluateAll(ns=>ns.length===2&&ns.every(n=>{const s=getComputedStyle(n);return parseFloat(s.borderWidth)>=1&&s.backgroundColor!=='rgba(0, 0, 0, 0)'&&n.offsetHeight>=44;})));
 await shot('W01-after');
 await page.locator('[data-action="objects"]').click();
 check('W03 compact object chips retain a 44px remove target',await page.locator('.object-items>span').evaluateAll(ns=>ns.every(n=>n.offsetWidth>=88&&n.offsetHeight===44&&n.querySelector('button').offsetWidth>=44)));
 await page.locator('#candidate-names').click();await page.locator('#candidate-names').fill('21');
 check('W03 focused input uses its own border without an outer focus frame',await page.locator('#candidate-names').evaluate(n=>{const s=getComputedStyle(n);return s.outlineStyle==='none'&&s.appearance==='none'&&s.fontSize==='16px'&&s.borderColor==='rgb(21, 94, 239)';}));
 await shot('W03-input-after');await page.locator('[data-panel-cancel]').click();

 const reviewCase=await page.evaluate(()=>{const state=fixture.control.snapshot();for(const parent of state.sourceRecords){const child=parent.children?.find(c=>state.records.find(r=>r.id===c.id)?.judgments.length);if(child)return {recordId:parent.id,childId:child.id};}return {};});
 const {recordId,childId}=reviewCase;
 check('review fixture has a split original',!!recordId);
 await page.emulateMedia({reducedMotion:'no-preference'});
 await page.evaluate(async id=>{
  const {openFusionRecordDetail}=await import('./fusion-record-detail.js');
  fixture.uiClosed=0;
  fixture.uiReview=openFusionRecordDetail({controller:{...fixture.control,review:async()=>({error:'虚构复核失败，原记录保留'})},id,
   shell:document.querySelector('.phone-shell'),trigger:document.querySelector('[data-action="continue"]'),onClose:()=>fixture.uiClosed++});
  fixture.uiReviewNode=fixture.uiReview.node;
 },recordId);await opened();
 check('R01 removes the redundant return button from an original',await page.getByTestId('review-back').count()===0);
 await shot('R01-after');
 await page.getByTestId('review-child-'+childId).click();
 await page.waitForFunction(()=>document.querySelectorAll('.fusion-record-page').length===2);
 const motion=await page.evaluate(()=>[...document.querySelectorAll('.fusion-record-page')].flatMap(n=>n.getAnimations()).map(a=>{a.pause();a.currentTime=110;return {duration:a.effect.getTiming().duration,frames:a.effect.getKeyframes().map(k=>k.transform)};}));
 check('R05 review navigation slides in 220ms without collapsing the modal',motion.length===2&&motion.every(a=>a.duration===220&&a.frames.every(v=>v.includes('translateX')&&!v.includes('scale')))&&await page.evaluate(()=>fixture.uiReview.node===fixture.uiReviewNode&&fixture.uiReviewNode.open&&fixture.uiReviewNode.dataset.morph==='open'&&fixture.uiClosed===0));
 check('R05 navigation clears the previous button press overlay',await page.locator('.fusion-bounded-review .press-copy').count()===0);
 await shot('R05-switch-midpoint');
 await page.evaluate(()=>document.querySelectorAll('.fusion-record-page').forEach(n=>n.getAnimations().forEach(a=>a.play())));await navigated();
 check('R05 child has only one original-record navigation control',await page.getByTestId('open-parent-record').count()===1&&await page.getByTestId('review-back').count()===0);
 check('R05 old page and sliders are removed after transition',await page.locator('.fusion-record-page').count()===1&&await page.evaluate(()=>document.activeElement===fixture.uiReviewNode.querySelector('h2')));
 await shot('R05-after');
 const firstAnswers=page.locator('[data-testid^="model-answers-"] summary').first();if(await firstAnswers.count())await firstAnswers.click();
 await shot('R06-after');
 const subjectLayout=await page.locator('.fusion-subject-field').evaluateAll(ns=>ns.map(n=>{const range=document.createRange();range.selectNodeContents(n.firstChild);const a=range.getBoundingClientRect(),b=n.querySelector('select').getBoundingClientRect();return {label:a.toJSON(),select:b.toJSON(),field:n.getBoundingClientRect().toJSON(),gap:getComputedStyle(n).gap};}));
 await writeFile(resolve(output,'subject-layout.json'),JSON.stringify(subjectLayout,null,2));
 check('R06 subject label and number selector have a clear gap',subjectLayout.length>0&&subjectLayout.every(n=>n.select.left-n.label.right>=15&&n.select.right<=n.field.right+1));
 await page.getByTestId('confirm-record').click();
 check('review error keeps the current record open',await page.locator('.m021-error').isVisible()&&await page.evaluate(()=>fixture.uiClosed===0));
 await page.getByTestId('open-parent-record').click();await navigated();
 check('navigation clears the previous page error',!await page.locator('.m021-error').isVisible());
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.getByTestId('review-child-'+childId).click();await navigated();
 check('reduced motion changes record directly in the same modal',await page.evaluate(()=>fixture.uiReview.node===fixture.uiReviewNode&&document.querySelectorAll('.fusion-record-page').length===1&&document.querySelector('.fusion-record-page').getAnimations().length===0));
 await page.getByTestId('detail-close').focus();await page.keyboard.press('Tab');
 check('record navigation retains modal keyboard focus',await page.evaluate(()=>fixture.uiReviewNode.contains(document.activeElement)));
 await page.getByTestId('detail-close').click();await closed();
 check('closing review restores the entry focus exactly once',await page.evaluate(()=>fixture.uiClosed===1&&document.activeElement===document.querySelector('[data-action="continue"]')));
 await page.emulateMedia({reducedMotion:'no-preference'});
 await page.evaluate(id=>fixture.open(id),recordId);await opened();
 await page.getByTestId('review-child-'+childId).click();
 await page.setViewportSize({width:320,height:568});await navigated();
 check('resizing during slide leaves one interactive page',await page.locator('.fusion-record-page').count()===1);
 await page.getByTestId('detail-close').click();await closed();
 await page.emulateMedia({reducedMotion:'reduce'});await page.setViewportSize({width:390,height:844});
 await page.locator('[data-action="continue"]').click();await page.getByTestId('record-button').waitFor();
 check('O01 workbench and finish share shape and preserve blue text',await page.evaluate(()=>{const a=getComputedStyle(document.querySelector('[data-testid="back-workbench"]')),b=getComputedStyle(document.querySelector('.fusion-finish'));return a.border===b.border&&a.borderRadius===b.borderRadius&&a.backgroundColor===b.backgroundColor&&a.color==='rgb(21, 94, 239)';}));
 await shot('O01-after');await page.getByTestId('guidance-more').click();await opened();
 check('O02 reminder menu actions have full-width button boundaries',await page.locator('.observation-cue-options>button').evaluateAll(ns=>ns.length>0&&ns.every(n=>parseFloat(getComputedStyle(n).borderWidth)>=1&&n.offsetHeight>=48)));
 await shot('O02-after');await page.getByTestId('detail-close').click();await closed();
 await page.getByTestId('back-workbench').click();await workbench();
 await page.evaluate(async()=>{
  const {openFusionClassSettings}=await import('./fusion-class-settings.js');
  openFusionClassSettings({controller:{...fixture.control,snapshot:()=>({...fixture.control.snapshot(),ended:true})},trigger:document.querySelector('[data-action="export"]'),host:document.querySelector('.phone-shell')});
 });await opened();
 check('E01 export actions are full-width separate buttons',await page.locator('.fusion-settings-actions>.m021-action').evaluateAll(ns=>ns.length===3&&ns.every((n,i)=>{const r=n.getBoundingClientRect();return r.height>=48&&parseFloat(getComputedStyle(n).borderWidth)>=1&&(!i||r.top>=ns[i-1].getBoundingClientRect().bottom+10);})));await shot('E01-after');
 await page.getByTestId('detail-close').click();await closed();

 // Candidate fan geometry exercises actual components without creating records.
 for(const count of [1,2,5,10]){
  await page.evaluate(async count=>{
   fixture.annotationPortal?.destroy();const {createFusionCardPortal}=await import('./fusion-card-portal.js');
   const names=Array.from({length:count},(_,i)=>String(i+7));
   fixture.annotationPortal=createFusionCardPortal({account:'fixture',candidateRoster:names,candidateTones:{7:'green',8:'blue'},classes:[{id:'ui-draft',title:'足球 · 测试课堂',selected:[],observer:'fixture'}],noticeText:'虚构测试',persist:async()=>{},createController:async()=>fixture.control,openController:async()=>fixture.control});
  },count);await workbench();
  for(const [width,height] of [[320,568],[390,844],[430,932]]){
   await page.setViewportSize({width,height});await page.waitForTimeout(30);
   await page.locator('.candidate-card:not([hidden])').evaluateAll(ns=>ns.forEach(n=>{if(n.getAttribute('aria-pressed')==='true')n.click();}));
   await page.waitForTimeout(30);
   const fits=()=>page.locator('.candidate-card:not([hidden])').evaluateAll(ns=>ns.every(n=>{const r=n.getBoundingClientRect(),d=n.parentElement.getBoundingClientRect();return r.left>=d.left+8&&r.right<=d.right-8&&r.top>=d.top&&r.bottom<=d.bottom+1;}));
   check('W04 '+count+' candidates fit safely at '+width,await fits());
   if(count===2&&width===390)await shot('W04-after');
   await page.locator('.candidate-card:not([hidden])').evaluateAll(ns=>ns.forEach(n=>{if(n.getAttribute('aria-pressed')!=='true')n.click();}));
   await page.waitForTimeout(30);
   check('W05 '+count+' selected candidates fit safely at '+width,await fits());
   if(count===2&&width===390)await shot('W05-after');
  }
  if(count===10){await page.locator('[data-action="flip-candidates"]').click();await page.locator('.candidate-card').first().waitFor();check('W05 second-side cards fit safely',await page.locator('.candidate-card').evaluateAll(ns=>ns.every(n=>n.getBoundingClientRect().left>=18&&n.getBoundingClientRect().right<=innerWidth-18)));}
 }
 await page.reload();await page.waitForFunction(()=>window.fixtureReady);await workbench();
}
