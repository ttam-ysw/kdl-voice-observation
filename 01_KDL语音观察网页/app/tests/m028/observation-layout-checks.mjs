import {resolve} from 'node:path';

export async function verifyObservationLayout({page,output,check}){
 const settled=()=>page.waitForFunction(()=>document.querySelector('.m027-card-portal')?.dataset.playerTransition==='settled');
 const menuReady=()=>page.waitForFunction(()=>document.querySelector('[data-testid="fusion-dialog"]')?.dataset.morph==='open');
 const menuClosed=()=>page.waitForFunction(()=>!document.querySelector('[data-testid="fusion-dialog"]'));
 await page.setViewportSize({width:390,height:844});
 await page.locator('[data-action="continue"]').click();await settled();
 check('marked text is removed only on observation page',await page.locator('.service-notice').isHidden()&&await page.locator('.fusion-meta').count()===0&&await page.locator('.fusion-dock-hint').count()===0);
 check('selected mini cards show both original player identities',JSON.stringify(await page.locator('.observation-player').evaluateAll(ns=>ns.map(n=>n.getAttribute('aria-label'))))===JSON.stringify(['7','12']));
 check('record area uses the complete observation height',await page.locator('.phone-shell').evaluate(n=>Math.abs(n.getBoundingClientRect().height-innerHeight)<2));
 const ids=await page.evaluate(async()=>{
  const records=fixture.control.snapshot().sourceRecords.filter(r=>!r.revoked&&r.canEdit!==false).slice(-2);
  for(const r of records)await fixture.control.revoke(r.id,r.version);
  return records.map(r=>r.id);
 });
 check('revoked records no longer occupy the observation page',await page.locator('.fusion-workspace .fusion-recovery').count()===0);
 await page.getByTestId('demo-settings').click();await menuReady();
 check('global more menu contains the folded revoked records',await page.locator('[data-testid="fusion-dialog"] .fusion-recovery').isVisible()&&!await page.locator('.fusion-recovery').evaluate(n=>n.open));
 await page.locator('.fusion-recovery summary').click();
 check('both original revoked records have restore controls',await page.getByTestId('restore-'+ids[0]).isVisible()&&await page.getByTestId('restore-'+ids[1]).isVisible());
 await page.evaluate(()=>{fixture.realRestore=fixture.control.restore;fixture.control.restore=async()=>{throw Error('隔离测试：恢复暂未完成');};});
 await page.getByTestId('restore-'+ids[0]).click();
 check('restore failures remain visible inside the open menu',(await page.locator('.fusion-recovery [role="status"]').textContent()).includes('恢复暂未完成'));
 await page.evaluate(()=>{fixture.control.restore=fixture.realRestore;});
 await page.getByTestId('restore-'+ids[0]).click();
 await page.waitForFunction(id=>!fixture.control.snapshot().sourceRecords.find(r=>r.id===id).revoked,ids[0]);
 check('successful restore preserves original record identity',await page.getByTestId('restore-'+ids[0]).count()===0&&await page.getByTestId('restore-'+ids[1]).isVisible());
 await page.screenshot({path:resolve(output,'revoked-in-global-menu.png')});
 await page.keyboard.press('Escape');await menuClosed();
 check('closing global menu restores focus',await page.getByTestId('demo-settings').evaluate(n=>document.activeElement===n));
 for(const width of [320,390,430]){
  await page.setViewportSize({width,height:width===320?568:width===390?844:932});
  const layout=await page.evaluate(()=>{const r=document.querySelector('[data-testid="record-button"]').getBoundingClientRect(),p=document.querySelector('.observation-players').getBoundingClientRect(),t=document.querySelector('.fusion-class h1').getBoundingClientRect();return {fits:document.documentElement.scrollWidth<=innerWidth&&r.bottom<=innerHeight+1&&r.top>=0,cards:p.left>=t.right&&p.right<=innerWidth};});
  check('compact layout and original recorder fit '+width,layout.fits&&layout.cards);
  await page.screenshot({path:resolve(output,`observation-layout-${width}.png`)});
 }
 await page.setViewportSize({width:390,height:844});
 await page.getByTestId('back-workbench').click();await page.waitForFunction(()=>document.querySelector('.m027-card-portal').dataset.entry==='settled');
 check('test notice remains available on workbench',await page.locator('.service-notice').isVisible());
 await page.emulateMedia({reducedMotion:'no-preference'});
 await page.locator('[data-action="continue"]').click();
 await page.waitForFunction(()=>document.querySelectorAll('.observation-player-flight').length===2);
 const motion=await page.evaluate(()=>{
  const flights=[...document.querySelectorAll('.observation-player-flight')];
  return flights.map(n=>{const a=n.getAnimations()[0];a.pause();a.currentTime=360;return {id:n.dataset.player,ease:a.effect.getTiming().easing,frames:a.effect.getKeyframes().map(k=>k.transform),number:n.querySelector('strong').textContent};});
 });
 check('continue moves the matching card faces with cubic speed curve',motion.length===2&&motion.every(m=>m.ease.includes('cubic-bezier')&&m.frames[1].includes('scale(')&&!m.frames[1].includes('rotateY')));
 await page.screenshot({path:resolve(output,'player-transition-midpoint.png')});
 await page.evaluate(()=>document.querySelectorAll('.observation-player-flight').forEach(n=>n.getAnimations().forEach(a=>a.play())));await settled();
 check('transition removes overlays and reveals final cards',await page.locator('.observation-player-flight').count()===0&&await page.locator('.observation-player').evaluateAll(ns=>ns.every(n=>getComputedStyle(n).visibility==='visible')));

 // Presentation-only cases reuse the fictional controller. No extra data/model
 // operations are needed to exercise ten selections and the deck's second face.
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.evaluate(async()=>{
  const {createFusionCardPortal}=await import('./fusion-card-portal.js');
  const title='很长的虚构课堂名称用于检查窄屏布局';
  const presentationControl={...fixture.control,snapshot:()=>({...fixture.control.snapshot(),classTitle:title}),
   subscribe:callback=>fixture.control.subscribe(state=>callback({...state,classTitle:title})),destroy(){}};
  fixture.presentation=createFusionCardPortal({account:'fixture',candidateRoster:Array.from({length:10},(_,i)=>String(i+1)),candidateTones:{'1':'red','6':'blue'},
   classes:[{id:'presentation-draft',title,selected:Array.from({length:10},(_,i)=>String(i+1)),observer:'fixture'}],
   noticeText:'虚构测试',persist:async()=>{},createController:async()=>presentationControl,openController:async()=>presentationControl});
 });
 await page.waitForFunction(()=>document.querySelector('.m027-card-portal').dataset.entry==='settled');
 await page.locator('[data-action="flip-candidates"]').click();
 await page.waitForFunction(()=>document.querySelector('.candidate-card').dataset.subject==='subject-5');
 await page.emulateMedia({reducedMotion:'no-preference'});
 await page.locator('[data-action="go"]').click();
 await page.waitForFunction(()=>document.querySelectorAll('.observation-player-flight').length===5);
 const backFaces=await page.locator('.observation-player-flight').evaluateAll(ns=>ns.map(n=>({id:n.dataset.player,number:n.querySelector('strong').textContent})));
 check('GO uses selected second-side faces and never substitutes first-side players',backFaces.length===5&&backFaces.every((n,i)=>n.number===String(i+6)));
 await page.setViewportSize({width:320,height:568});await settled();
 check('resize cancels flights without hiding any selected player',await page.locator('.observation-player-flight').count()===0&&await page.locator('.observation-player').evaluateAll(ns=>ns.length===10&&ns.every(n=>getComputedStyle(n).visibility==='visible')));
 check('all ten mini cards fit in the title area',await page.locator('.observation-player').evaluateAll(ns=>ns.every(n=>{const r=n.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<220;})));
 await page.waitForFunction(()=>document.querySelector('.fusion-layout').getAnimations().length===0);
 await page.screenshot({path:resolve(output,'ten-players-320.png')});
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.getByTestId('back-workbench').click();await page.waitForFunction(()=>document.querySelector('.m027-card-portal').dataset.entry==='settled');
 await page.locator('[data-action="continue"]').click();await settled();
 check('reduced motion enters directly with all ten cards',await page.locator('.observation-player-flight').count()===0&&await page.locator('.observation-player').count()===10);
}
