import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID, randomBytes } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { appRoot } from '../scripts/files.mjs';
import { nuxtAssets, frontendRelease } from '../scripts/nuxt-frontend.mjs';
import { localAssets } from '../scripts/m014-local.mjs';
import { installNuxtPhonePreview } from '../scripts/phone-preview-frame.mjs';
import { loadClassroomNitro } from '../backend/nitro/load-classroom-nitro.mjs';
import { guidanceCatalog } from '../fusion/guidance-catalog.mjs';
import { createOnlineBrowserFixture, browserDependencies, fictionalMembers } from './m028/online-browser-fixture.mjs';

test('three independent Chrome identities keep the real Nuxt selection dialog open through claims, recovery and readonly fallback', {timeout:150000}, async t=>{
  const evidence=resolve(appRoot,'evidence/ui-components-20261018/selection-browser-'+new Date().toISOString().replace(/[:.]/g,'-'));await mkdir(evidence,{recursive:true});
  const report={scope:'ACTUAL_NUXT_HTTPS_NITRO_SQLITE_THREE_CHROME_IDENTITIES',passed:false,checks:[],requests:[],errors:[],external:[],latencyMs:[],screenshots:[]};
  const diagnostic=process.env.KDL_SELECTION_DIAGNOSTIC_BUILT==='1';
  report.sourceAlignment=diagnostic?'EXISTING_ARTIFACT_DIAGNOSTIC_ONLY':'CURRENT_SOURCE_REQUIRED';
  const bundle=await (diagnostic?localAssets:nuxtAssets)({outputDirectory:resolve(appRoot,'dist-current-observation-nuxt')}),nitro=await loadClassroomNitro();
  report.frontendSha256=bundle.manifest.sha256;report.nitroSha256=nitro.manifest.sha256;
  console.log('SELECTION_BROWSER_ARTIFACTS_VERIFIED', report.frontendSha256, report.nitroSha256);
  const fixture=await createOnlineBrowserFixture({...bundle,teamOptions:{frontendRelease,classroomNitro:nitro,fusionBackend:{host:'127.0.0.1',port:9,key:randomBytes(32)}}});t.after(()=>fixture.close());
  const command=(actor,name,payload)=>fixture.store.execute(actor,{operationId:randomUUID(),expectedRevision:fixture.store.workspace(actor).revision,command:name,payload}).result;
  for(const [name,label]of [['first','虚构甲观察员'],['second','虚构乙观察员'],['late','虚构丙观察员']])command(fictionalMembers.admin,'setRole',{memberId:fictionalMembers[name],role:'observer',displayName:label});
  const roster=command(fictionalMembers.admin,'saveRoster',{schoolName:'虚构同步学校',className:'虚构实时选卡班',students:Array.from({length:8},(_,i)=>({name:'虚构学生'+(i+1),number:i+1}))});
  const classroom=command(fictionalMembers.admin,'createClass',{title:'三人实时选卡验证',rosterId:roster.id,studentIds:roster.students.map(row=>row.id),plannedStartAt:new Date(Date.now()-1000).toISOString(),plannedEndAt:new Date(Date.now()+3600000).toISOString(),indicatorIds:['U001'],visibility:'public'});
  for(const name of ['first','second','late'])command(fictionalMembers[name],'joinClass',{classId:classroom.id});
  const {chromium,executablePath}=browserDependencies(),browser=await chromium.launch({executablePath,headless:true,args:['--no-proxy-server']});t.after(()=>browser.close());
  const contexts=[],pages=[],streamBlocked=new Set();let holdFirstHandoff;
  const check=(name,condition,detail)=>{report.checks.push({name,passed:!!condition,...(detail===undefined?{}:{detail})});assert.ok(condition,name);};
  const settled=page=>page.waitForFunction(()=>document.getAnimations().filter(a=>a.effect?.getTiming().iterations!==Infinity).every(a=>a.playState!=='running'));
  const deck=page=>page.getByTestId('online-claim-deck'),card=(page,index)=>deck(page).locator('[data-student-id="'+classroom.students[index].id+'"]');
  async function choose(page,index){await deck(page).waitFor();await page.waitForFunction(()=>document.querySelector('[data-testid="online-claim-deck"]')?.dataset.motionState==='idle');const point=await card(page,index).evaluate(node=>{const box=node.getBoundingClientRect();for(let row=0;row<20;row++)for(let col=0;col<12;col++){const p={x:box.left+box.width*(col+.5)/12,y:box.top+box.height*(row+.5)/20};if(document.elementFromPoint(p.x,p.y)?.closest('button')===node)return p;}return null;});assert.ok(point,'a visible real pointer target exists');await page.mouse.click(point.x,point.y);}
  async function open(page){await page.getByTestId('online-claim').click();await deck(page).waitFor();await settled(page);await page.waitForFunction(()=>document.querySelector('[data-testid="online-selection-sync"]')?.textContent.includes('已同步'));}
  async function screenshot(page,label){const file=label+'.png';await page.screenshot({path:resolve(evidence,file)});report.screenshots.push(file);}
  try{
    for(const [index,name]of ['first','second','late'].entries()){
      const context=await browser.newContext({viewport:{width:650,height:1000},ignoreHTTPSErrors:true,serviceWorkers:'block'});contexts.push(context);await context.addInitScript(installNuxtPhonePreview,'observer');
      await context.route('**/*',route=>{const request=route.request(),url=new URL(request.url());if(url.origin!==fixture.origin){report.external.push(url.origin+url.pathname);return route.abort();}
        if(streamBlocked.has(index)&&url.pathname.endsWith('/selection-sync/events'))return route.abort();
        if(index===1&&url.pathname==='/api/online/commands'&&request.method()==='POST'&&request.postDataJSON().command==='respondHandoff'&&holdFirstHandoff)return holdFirstHandoff().then(()=>route.continue());
        if(url.pathname==='/api/fusion/config')return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({protocol:'kdl.fusion.v1',ruleHash:'f'.repeat(64),dataClass:'fictional',supportedIndicators:guidanceCatalog.indicators.map(row=>row.id),modelRoute:'disabled',features:{recordSplit:false,autoPreparation:false}})});
        if(url.pathname.startsWith('/api/v1/asr/')||url.pathname.includes('/audio')){report.external.push('UNEXPECTED_CAPTURE'+url.pathname);return route.abort();}return route.continue();});
      const page=await context.newPage();pages.push(page);page.on('pageerror',error=>report.errors.push(error.message));page.on('request',request=>{const url=new URL(request.url());if(url.origin!==fixture.origin||!url.pathname.startsWith('/api/'))return;const row={actor:name,method:request.method(),path:url.pathname};if(url.pathname==='/api/online/commands'){const input=request.postDataJSON();row.command=input.command;row.operationId=input.operationId;row.studentIds=input.payload?.studentIds;row.handoffId=input.payload?.handoffId;row.action=input.payload?.action;}report.requests.push(row);});
      await page.goto(fixture.origin+'/m027-connect.html#member='+fixture.credentials[name].token);await page.getByTestId('online-card-'+classroom.id).waitFor();await page.getByTestId('online-card-'+classroom.id).click();await page.getByTestId('online-claim').waitFor();await settled(page);await open(page);
    }
    const [alice,bob,cara]=pages;
    check('three identities use distinct original accounts',new Set(Object.values(fictionalMembers).slice(1)).size===3);
    check('one application stream per active identity',report.requests.filter(row=>row.path.endsWith('/selection-sync/events')).length===3);
    await choose(alice,0);await choose(bob,0);await choose(bob,1);await choose(cara,2);
    await bob.evaluate(()=>{const deck=document.querySelector('[data-testid="online-claim-deck"]');window.__selectionAudit={dialog:document.querySelector('[role="dialog"]'),deck,dealRuns:deck.dataset.dealRuns,page:deck.dataset.page,cards:[...deck.querySelectorAll('[data-student-id]')].map(node=>({node,id:node.dataset.studentId,render:node.dataset.cardRenderId,tone:node.querySelector('.card-face:not([aria-hidden="true"])')?.className}))};});
    const started=performance.now();await alice.getByTestId('online-dialog-save').click();await deck(alice).waitFor({state:'detached'});
    await bob.waitForFunction(id=>{const node=document.querySelector('[data-testid="online-claim-deck"] [data-student-id="'+id+'"]');return node?.disabled&&node.getAttribute('aria-checked')==='false'&&node.textContent.includes('虚构甲观察员');},classroom.students[0].id);
    report.latencyMs.push(performance.now()-started);
    check('other valid local selection survives a competing claim',await card(bob,1).getAttribute('aria-checked')==='true');
    check('third observer selection survives while window stays open',await card(cara,2).getAttribute('aria-checked')==='true');
    check('same modal, group, card nodes and deal count survive the delta',await bob.evaluate(()=>{const a=window.__selectionAudit;return a.dialog.isConnected&&a.deck===document.querySelector('[data-testid="online-claim-deck"]')&&a.dealRuns===a.deck.dataset.dealRuns&&a.page===a.deck.dataset.page&&a.cards.every(row=>row.node.isConnected&&row.node.dataset.studentId===row.id&&row.node.dataset.cardRenderId===row.render);}));
    await screenshot(bob,'observer-b-conflict-preserves-selection');await screenshot(cara,'observer-c-live-selection');
    await bob.getByTestId('online-dialog-save').click();await deck(bob).waitFor({state:'detached'});
    const assignments=fixture.store.classDetails(fictionalMembers.first,classroom.id).classroom.assignments;
    check('only explicitly confirmed remaining student was submitted',assignments.length===2&&assignments.some(row=>row.studentId===classroom.students[1].id&&row.memberId===fictionalMembers.second));
    check('a rejected local candidate was not silently included in a changed original request',report.requests.filter(row=>row.actor==='second'&&row.command==='claimStudents').length===1&&JSON.stringify(report.requests.find(row=>row.actor==='second'&&row.command==='claimStudents').studentIds)===JSON.stringify([classroom.students[1].id]));
    await contexts[2].setOffline(true);await cara.waitForFunction(()=>document.querySelector('[data-testid="online-selection-sync"]')?.textContent.includes('离线'));
    check('offline preserves local selection and blocks confirmation',await card(cara,2).getAttribute('aria-checked')==='true'&&await cara.getByTestId('online-dialog-save').isDisabled());
    await open(alice);await choose(alice,3);await alice.getByTestId('online-dialog-save').click();await deck(alice).waitFor({state:'detached'});
    await contexts[2].setOffline(false);await cara.waitForFunction(id=>document.querySelector('[data-testid="online-claim-deck"] [data-student-id="'+id+'"]')?.disabled,classroom.students[3].id);
    check('reconnected open dialog keeps untouched selection after a fresh snapshot',await card(cara,2).getAttribute('aria-checked')==='true');
    streamBlocked.add(2);await cara.evaluate(()=>window.dispatchEvent(new Event('online')));
    await cara.waitForFunction(()=>document.querySelector('[data-testid="online-selection-sync"]')?.textContent.includes('定时核对'));
    command(fictionalMembers.admin,'claimStudents',{classId:classroom.id,studentIds:[classroom.students[4].id],memberId:fictionalMembers.first});
    await cara.waitForFunction(id=>document.querySelector('[data-testid="online-claim-deck"] [data-student-id="'+id+'"]')?.disabled,classroom.students[4].id,{timeout:18000});
    check('SSE-only failure falls back to successful readonly snapshots without closing the dialog',await card(cara,2).getAttribute('aria-checked')==='true'&&await cara.getByTestId('online-dialog-save').isEnabled());
    streamBlocked.delete(2);await cara.evaluate(()=>window.dispatchEvent(new Event('online')));await cara.waitForFunction(()=>document.querySelector('[data-testid="online-selection-sync"]')?.textContent.includes('已同步'));
    report.resizeGeometry=[];
    for(const width of [320,390,430]){
      await cara.setViewportSize({width,height:844});
      // A resize can return before its event/rAF creates any animation. Wait for
      // the actual phone scale and stable geometry, never for the tested fits value.
      const geometry=await cara.evaluate(async expected=>{
        const rect=node=>{const r=node.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};};
        const sample=()=>{
          const button=document.querySelector('[data-testid="online-dialog-save"]'),host=document.querySelector('[data-kdl-dialog-host]'),dialog=button.closest('[role="dialog"]');
          const b=rect(button),h=rect(host),d=rect(dialog),scale=Number(document.documentElement.style.getPropertyValue('--kdl-preview-scale'));
          const expectedScale=Math.min(1,(innerWidth-32)/406,(innerHeight-32)/944),hit=document.elementFromPoint((b.left+b.right)/2,(b.top+b.bottom)/2);
          const animations=document.getAnimations().filter(a=>a.effect?.getTiming().iterations!==Infinity&&(a.playState==='running'||a.pending));
          return {at:performance.now(),viewport:{width:innerWidth,height:innerHeight},scale,expectedScale,documentHeight:document.documentElement.scrollHeight,
            button:b,host:h,dialog:d,dialogPhase:dialog.dataset.dialogPhase,motionState:dialog.dataset.motionState,
            frameTransform:getComputedStyle(document.querySelector('.nuxt-preview-device')).transform,
            animations:animations.map(a=>({state:a.playState,pending:a.pending,currentTime:a.currentTime,target:a.effect?.target?.className})),
            fits:document.documentElement.scrollHeight<=innerHeight+1&&b.left>=-1&&b.right<=innerWidth+1&&b.top>=0&&b.bottom<=innerHeight+1,
            insidePhone:b.left>=h.left-1&&b.right<=h.right+1&&b.top>=h.top-1&&b.bottom<=h.bottom+1,hit:hit===button||button.contains(hit)};
        };
        const immediate=sample(),deadline=performance.now()+6000;let previous='',stableFrames=0,final=immediate;const samples=[immediate];
        while(performance.now()<deadline){
          await new Promise(resolve=>requestAnimationFrame(resolve));final=sample();samples.push(final);
          const ready=final.viewport.width===expected.width&&final.viewport.height===expected.height&&Math.abs(final.scale-final.expectedScale)<1e-6
            &&Math.abs(final.host.width-390*final.expectedScale)<.5&&Math.abs(final.host.height-844*final.expectedScale)<.5
            &&final.dialogPhase==='open'&&final.motionState==='open'&&final.animations.length===0;
          const key=JSON.stringify([final.viewport,final.scale,final.button,final.host,final.dialog,final.frameTransform]);
          stableFrames=ready&&key===previous?stableFrames+1:0;previous=key;
          if(stableFrames>=3)return {stable:true,immediate,final,samples};
        }
        return {stable:false,immediate,final,samples};
      },{width,height:844});
      report.resizeGeometry.push({width,...geometry});await screenshot(cara,'observer-c-width-'+width);
      assert.ok(geometry.stable,'preview resize applies its scale and reaches stable geometry without finite animations at '+width);
      check('selection remains single-screen and confirm reachable at '+width,geometry.final.fits,geometry.final);
      check('selection confirm stays inside the phone and receives a real pointer at '+width,geometry.final.insidePhone&&geometry.final.hit,geometry.final);
    }
    await cara.getByTestId('online-dialog-save').click();await deck(cara).waitFor({state:'detached'});
    check('third observer explicitly commits its preserved original selection',fixture.store.classDetails(fictionalMembers.first,classroom.id).classroom.assignments.some(row=>row.studentId===classroom.students[2].id&&row.memberId===fictionalMembers.late));
    for(const index of [0,3])command(fictionalMembers.first,'sendHandoff',{classId:classroom.id,studentIds:[classroom.students[index].id],toMemberId:fictionalMembers.second});
    const handoffs=fixture.store.classDetails(fictionalMembers.first,classroom.id).classroom.handoffs.filter(row=>row.status==='pending');
    check('two original pending handoffs exist for the receiver',handoffs.length===2);
    await bob.getByTestId('online-section-handoff').click();await bob.getByTestId('online-handoff-accept-'+handoffs[1].id).waitFor();await settled(bob);
    let releaseFirst;const firstHeld=new Promise(done=>{releaseFirst=done;});holdFirstHandoff=()=>firstHeld;
    try{
      await bob.getByTestId('online-handoff-accept-'+handoffs[0].id).click();
      await bob.waitForFunction(id=>document.querySelector('[data-testid="online-handoff-card-'+id+'"]')?.dataset.state==='saving',handoffs[0].id);
      check('another incoming row stays actionable while the first command is waiting',await bob.getByTestId('online-handoff-accept-'+handoffs[1].id).isEnabled());
      await bob.getByTestId('online-handoff-accept-'+handoffs[1].id).click();
      await bob.waitForFunction(id=>document.querySelector('[data-testid="online-handoff-card-'+id+'"]')?.dataset.state==='queued',handoffs[1].id);
      check('rapid second intent waits before it creates a request',report.requests.filter(row=>row.actor==='second'&&row.command==='respondHandoff').length===1);
      await screenshot(bob,'observer-b-continuous-handoff-queue');
    }finally{holdFirstHandoff=undefined;releaseFirst();}
    for(const row of handoffs)await bob.getByTestId('online-handoff-card-'+row.id).waitFor({state:'detached'});
    const handoffRequests=report.requests.filter(row=>row.actor==='second'&&row.command==='respondHandoff');
    check('two rapid handoff intents produce exactly two distinct original operations without retransmission',handoffRequests.length===2&&new Set(handoffRequests.map(row=>row.operationId)).size===2&&new Set(handoffRequests.map(row=>row.handoffId)).size===2);
    check('both accepted cards belong to their intended receiver',fixture.store.classDetails(fictionalMembers.first,classroom.id).classroom.assignments.filter(row=>[classroom.students[0].id,classroom.students[3].id].includes(row.studentId)).every(row=>row.memberId===fictionalMembers.second));
    await settled(bob);
    report.handoffCards=await bob.evaluate(()=>[...document.querySelectorAll('.online-handoff-stage [data-card-render-id]')].map(node=>{
      const style=getComputedStyle(node),rect=node.getBoundingClientRect(),turn=node.querySelector('.card-turn');
      return {id:node.dataset.studentId,render:node.dataset.cardRenderId,hidden:node.hidden,visible:rect.width>0&&rect.height>0,
        parent:node.parentElement?.className,dock:node.dataset.cardDock,rect:{x:rect.x,y:rect.y,width:rect.width,height:rect.height},
        transform:style.transform,scale:style.scale,opacity:style.opacity,transformStyle:style.transformStyle,
        turn:turn?{transform:getComputedStyle(turn).transform,transformStyle:getComputedStyle(turn).transformStyle}:null,
        faces:[...node.querySelectorAll('.card-face')].map(face=>{const s=getComputedStyle(face);return {class:face.className,subject:face.dataset.faceSubject,hidden:face.getAttribute('aria-hidden'),
          transform:s.transform,backface:s.backfaceVisibility,visibility:s.visibility,display:s.display,opacity:s.opacity,text:face.textContent};})};
    }));
    await screenshot(bob,'observer-b-continuous-handoff-finished');
    if(process.env.KDL_CARD_DIAGNOSTIC==='1'){
      await bob.evaluate(()=>{for(const face of document.querySelectorAll('.online-handoff-stage .card-face[aria-hidden="true"]'))face.style.visibility='hidden';});
      await screenshot(bob,'diagnostic-hidden-back-faces');
      await bob.evaluate(()=>{for(const face of document.querySelectorAll('.online-handoff-stage .card-face[aria-hidden="true"]'))face.style.visibility='';const seen=new Set();for(const node of document.querySelectorAll('.online-handoff-stage [data-card-render-id]')){if(node.hidden)continue;const id=node.dataset.studentId;if(seen.has(id))node.style.visibility='hidden';seen.add(id);}});
      await screenshot(bob,'diagnostic-hidden-duplicate-nodes');
      await bob.evaluate(()=>{for(const node of document.querySelectorAll('.online-handoff-stage [data-card-render-id]')){node.style.transformStyle='flat';const turn=node.querySelector('.card-turn');turn.style.transform='none';turn.style.transformStyle='flat';for(const face of node.querySelectorAll('.card-face')){face.style.transform='none';face.style.backfaceVisibility='visible';face.style.visibility=face.getAttribute('aria-hidden')==='true'?'hidden':'visible';}}});
      await screenshot(bob,'diagnostic-flat-reading-plane');
    }
    check('no supplier work or external resources',fixture.forbiddenAsrCalls===0&&report.external.length===0);
    check('no uncaught page errors',report.errors.length===0);report.passed=true;
  }finally{await writeFile(resolve(evidence,'report.json'),JSON.stringify(report,null,2)+'\n');for(const context of contexts)await context.close();t.diagnostic(evidence);}
});
