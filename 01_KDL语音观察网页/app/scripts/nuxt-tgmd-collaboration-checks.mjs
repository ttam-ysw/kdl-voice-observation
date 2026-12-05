import assert from 'node:assert/strict';
import {writeFile,readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {readTgmdZip} from '../frontend-pilot/src/tgmd/archive.ts';

/** Real two-context UI journey. All writes are explicit fictional UI actions;
 * the fixture store is used solely to inspect confirmed SQLite state. */
export async function runNuxtTgmdCollaborationChecks({frame,adminFrame,output,check,fixture}) {
  const page=frame.page(),adminPage=adminFrame.page(),context=page.context();
  async function reportSheets(name){
    const downloading=page.waitForEvent('download');await frame.getByTestId('tgmd-export-excel').click();const download=await downloading,path=resolve(output,name+'.xlsx');await download.saveAs(path);
    const zip=await readTgmdZip(await readFile(path));return [2,3].map(index=>new TextDecoder().decode(zip.get(`xl/worksheets/sheet${index}.xml`)));
  }
  const requests=[];
  for(const [role,subject] of [['observer',page],['administrator',adminPage]])subject.on('request',request=>{
    const path=new URL(request.url()).pathname;if(path.startsWith('/api/tgmd/collaboration'))requests.push({role,path,method:request.method(),body:request.method()==='POST'?request.postDataJSON():undefined});
  });
  const collaboration=actor=>fixture.online.tgmd.collaborationWorkspace(actor);
  const roster=fixture.online.tgmd.workspace(fixture.peer).rosters.find(row=>row.className==='TGMD虚构班');
  assert.equal(roster?.students.length,2,'the existing fictional personal journey must prepare a two-student roster');
  const personalBefore=JSON.stringify(fixture.online.tgmd.workspace(fixture.peer));
  const allClassroomBefore=JSON.stringify(fixture.online.workspace(fixture.peer).classes);
  const waitPage=(subject,kind)=>subject.locator(`[data-testid="tgmd-page"][data-page="${kind}"]`).waitFor({state:'visible'});
  const visible=async locator=>locator.isVisible().catch(()=>false);
  async function until(read,predicate,label){for(let attempt=0;attempt<160;attempt++){const value=await read();if(predicate(value))return value;await page.waitForTimeout(100);}throw Error('Timed out: '+label);}
  async function snapshot(subject,actor){return subject.evaluate(async memberId=>{
    const db=await new Promise((yes,no)=>{const request=indexedDB.open('kdl-tgmd-v1');request.onsuccess=()=>yes(request.result);request.onerror=()=>no(request.error);});
    try{const tx=db.transaction(['workspace','outbox'],'readonly'),stateRequest=tx.objectStore('workspace').get(memberId+':collaboration'),pendingRequest=tx.objectStore('outbox').index('accountId').getAll(memberId+':collaboration');
      const [state,pending]=await Promise.all([new Promise((yes,no)=>{stateRequest.onsuccess=()=>yes(stateRequest.result);stateRequest.onerror=()=>no(stateRequest.error);}),new Promise((yes,no)=>{pendingRequest.onsuccess=()=>yes(pendingRequest.result);pendingRequest.onerror=()=>no(pendingRequest.error);})]);return{state,pending};
    }finally{db.close();}
  },actor);}
  async function settled(subject,actor){await until(()=>snapshot(subject,actor),value=>value.state&&value.pending.length===0,'confirmed collaborative outbox for '+actor);await subject.waitForFunction(()=>!document.querySelector('[data-testid="tgmd-page"] [aria-busy="true"]'));}
  async function refresh(subject,actor){
    const menu=subject.getByTestId('tgmd-sync-menu');if(await visible(menu)){await menu.click();const dialog=subject.getByRole('dialog',{name:'同步与恢复',exact:true});await openedDialog(subject);await dialog.getByRole('button',{name:'核对同步',exact:true}).click();await subject.waitForFunction(()=>!document.querySelector('[role="dialog"] [aria-busy="true"]'));await subject.page().keyboard.press('Escape');await dialog.waitFor({state:'detached'});}
    const resume=subject.getByTestId('tgmd-resume-sync');if(await visible(resume))await resume.click();
    await settled(subject,actor);
  }
  async function openHome(subject){for(let attempt=0;attempt<8;attempt++){if(await visible(subject.getByTestId('tgmd-personal-tab'))){await waitPage(subject,'home');return;}const workbench=subject.getByTestId('pilot-tgmd');if(await visible(workbench)){await workbench.click();await waitPage(subject,'home');return;}await subject.getByTestId('online-back-list').click();}throw Error('Could not reach the existing TGMD home through its UI.');}
  async function openedDialog(subject){const dialog=subject.locator('[role="dialog"][data-motion-state="open"]');await dialog.waitFor();return dialog;}
  const scoreButton=(subject,skill,trial,criterion,value)=>subject.getByTestId(`tgmd-score-${skill}-${trial}-${criterion}-${value}`);
  async function switchTo(subject,tab){await subject.getByTestId('tgmd-collab-'+tab+'-tab').click();}
  async function phoneFit(subject,width){const subjectPage=subject.page();await subjectPage.setViewportSize({width,height:844});await subject.evaluate(async()=>{delete document.documentElement.dataset.kdlPreview;document.documentElement.style.setProperty('--kdl-viewport-width',innerWidth+'px');document.documentElement.style.setProperty('--kdl-viewport-height',innerHeight+'px');await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);});}
  async function rememberViewport(subject){return{viewport:subject.page().viewportSize(),document:await subject.evaluate(()=>({preview:document.documentElement.dataset.kdlPreview,width:document.documentElement.style.getPropertyValue('--kdl-viewport-width'),height:document.documentElement.style.getPropertyValue('--kdl-viewport-height')}))};}
  async function restoreViewport(subject,saved){if(saved.viewport)await subject.page().setViewportSize(saved.viewport);await subject.evaluate(value=>{const root=document.documentElement;if(value.preview===undefined)delete root.dataset.kdlPreview;else root.dataset.kdlPreview=value.preview;for(const [key,content] of [['--kdl-viewport-width',value.width],['--kdl-viewport-height',value.height]]){if(content)root.style.setProperty(key,content);else root.style.removeProperty(key);}dispatchEvent(new Event('resize'));},saved.document);}

  // The creator remains the ordinary observer; no global-admin restriction is
  // introduced into assessment organization.
  await openHome(frame);await frame.getByTestId('tgmd-collaboration-tab').click();await frame.getByTestId('tgmd-create-collaboration').waitFor();await refresh(frame,fixture.peer);
  await frame.getByTestId('tgmd-create-collaboration').click();await waitPage(frame,'prepare');
  await frame.getByTestId('tgmd-assessment-roster').selectOption(roster.id);await frame.getByTestId('tgmd-assessment-name').fill('无收费双老师协作测评');await frame.getByTestId('tgmd-assessment-date').fill('2026-10-20');
  await frame.getByTestId('tgmd-choose-students').click();await frame.getByTestId('tgmd-student-selector').waitFor();
  check('collaboration preparation reuses the saved two-student class without creating a personal assessment',await frame.locator('.tgmd-student-choice [role="checkbox"][aria-checked="true"],.tgmd-student-choice input[type="checkbox"]:checked').count()===2&&JSON.stringify(fixture.online.tgmd.workspace(fixture.peer))===personalBefore);
  await frame.getByTestId('tgmd-select-confirm').click();await frame.getByTestId('tgmd-student-selector').waitFor({state:'detached'});
  await frame.getByTestId('tgmd-start-assessment').click();await waitPage(frame,'progress');await frame.getByTestId('tgmd-collaboration-panel').waitFor();await settled(frame,fixture.peer);
  let assessment=collaboration(fixture.peer).assessments.find(row=>row.name==='无收费双老师协作测评');assert.ok(assessment,'UI create must be server confirmed');
  const assessmentId=assessment.id,[firstStudent,secondStudent]=assessment.students,firstId=firstStudent.id,secondId=secondStudent.id;
  const getAssessment=()=>collaboration(fixture.peer).assessments.find(row=>row.id===assessmentId);
  check('ordinary creator is organizer and the roster snapshot keeps stable IDs with 100 missing scores',assessment.ownerId===fixture.peer&&assessment.members.length===1&&assessment.members[0].role==='organizer'&&assessment.students.every((row,index)=>row.id===roster.students[index].id&&row.scores.length===100&&row.scores.every(value=>value===null)));
  check('shared creation does not duplicate or mutate existing personal assessments',JSON.stringify(fixture.online.tgmd.workspace(fixture.peer))===personalBefore);

  await switchTo(frame,'teachers');await frame.getByTestId('tgmd-invite-teacher').click();await openedDialog(frame);await frame.getByTestId('tgmd-invite-send-'+fixture.account).click();await settled(frame,fixture.peer);await frame.getByTestId('tgmd-invite-done').click();await frame.getByTestId('tgmd-invite-done').waitFor({state:'detached'});
  const invitation=collaboration(fixture.account).invitations.find(row=>row.assessmentId===assessmentId&&row.toMemberId===fixture.account&&row.status==='pending');assert.ok(invitation,'UI invite must reach target account');
  check('invitation alone grants no assessment membership or scoring access',collaboration(fixture.account).assessments.every(row=>row.id!==assessmentId)&&getAssessment().members.length===1);
  const adminMessage=adminFrame.getByTestId('online-tab-notifications');
  await until(()=>snapshot(adminFrame,fixture.account),value=>value.state?.workspace.invitations.some(row=>row.id===invitation.id),'invitation reaches recipient notification state');
  await until(async()=>Number(await adminMessage.getAttribute('data-pending-count')),value=>value>=1,'TGMD notification count');
  const invitationBadgeVisible=await adminMessage.locator('[data-kdl-ui="badge"]').isVisible();
  await adminMessage.click();await openedDialog(adminFrame);await adminFrame.getByTestId('tgmd-message-invitation-'+invitation.id).waitFor();
  check('existing message entry counts a distinct TGMD invitation and displays a red badge before opening',invitationBadgeVisible&&await adminFrame.getByTestId('tgmd-message-invitation-'+invitation.id).getByRole('heading',{name:'TGMD · 无收费双老师协作测评'}).isVisible());
  await adminPage.screenshot({path:resolve(output,'tgmd-collaboration-message-invitation.png')});
  await adminFrame.getByTestId('tgmd-message-accept-'+invitation.id).click();await adminFrame.getByTestId('pilot-messages').waitFor({state:'detached'});await waitPage(adminFrame,'progress');await adminFrame.getByTestId('tgmd-collaboration-panel').waitFor();await settled(adminFrame,fixture.account);
  check('accepting a TGMD message enters the authorized assessment instead of a classroom',new URL(adminFrame.url()).pathname==='/app/tgmd'&&await adminFrame.getByText('无收费双老师协作测评',{exact:true}).isVisible()&&collaboration(fixture.account).assessments.some(row=>row.id===assessmentId)&&getAssessment().members.length===2);
  await refresh(frame,fixture.peer);await switchTo(frame,'all');await switchTo(adminFrame,'all');
  check('compact all-progress summary distinguishes unassigned from scoring and completed',await frame.getByTestId('tgmd-stat-unassigned').textContent().then(text=>text==='2')&&await frame.getByTestId('tgmd-stat-scoring').textContent().then(text=>text==='0')&&await frame.getByTestId('tgmd-stat-completed').textContent().then(text=>text==='0'));
  await frame.getByTestId('tgmd-collab-more-'+firstId).click();await Promise.all([frame.getByTestId('tgmd-claim-'+firstId).click(),adminFrame.getByTestId('tgmd-claim-'+secondId).click()]);await until(()=>getAssessment(),value=>value.assignments[firstId]?.memberId===fixture.peer&&value.assignments[secondId]?.memberId===fixture.account,'both UI claims confirmed');await Promise.all([settled(frame,fixture.peer),settled(adminFrame,fixture.account)]);
  assessment=getAssessment();
  check('two teachers can claim different students with one authoritative owner per student',assessment.assignments[firstId].memberId===fixture.peer&&assessment.assignments[secondId].memberId===fixture.account&&assessment.assignments[firstId].epoch>0&&assessment.assignments[secondId].epoch>0);
  await Promise.all([refresh(frame,fixture.peer),refresh(adminFrame,fixture.account)]);await Promise.all([switchTo(frame,'mine'),switchTo(adminFrame,'mine')]);
  check('my students lists contain only the current teacher assignment',await frame.getByTestId('tgmd-collab-student-'+firstId).count()===1&&await frame.getByTestId('tgmd-collab-student-'+secondId).count()===0&&await adminFrame.getByTestId('tgmd-collab-student-'+secondId).count()===1&&await adminFrame.getByTestId('tgmd-collab-student-'+firstId).count()===0);
  check('routine copy no longer takes a visible status row or repeats teacher and student counts',await frame.locator('.tgmd-save-row').count()===0&&await frame.getByTestId('online-refresh').count()===0&&!/\d+\s*(位老师|名学生|人完成)/.test(await frame.getByTestId('tgmd-collaboration-panel').innerText()));

  const viewport=await rememberViewport(frame);
  try{for(const width of [320,390,430]){
    await phoneFit(frame,width);await switchTo(frame,'mine');
    const ownCard=frame.getByTestId('tgmd-collab-student-'+firstId),ownLayout=await ownCard.evaluate(node=>({height:node.getBoundingClientRect().height,bar:!!node.querySelector('progress'),selects:[...node.querySelectorAll('select')].filter(item=>item.getBoundingClientRect().height>0).length}));
    check('my students matches compact card, progress and hidden secondary operations at '+width,ownLayout.height<=190&&ownLayout.bar&&ownLayout.selects===0&&await ownCard.getByTestId('tgmd-collab-more-'+firstId).isVisible()&&await ownCard.getByTestId('tgmd-collab-score-'+firstId).isVisible()&&await ownCard.getByTestId('tgmd-collab-report-'+firstId).isVisible());
    await page.screenshot({path:resolve(output,`tgmd-collaboration-mine-${width}.png`)});await switchTo(frame,'all');
    const fit=await frame.getByTestId('tgmd-collaboration-panel').evaluate(node=>{const panel=node.getBoundingClientRect(),region=node.querySelector('.collab-scroll'),footer=node.querySelector('.collab-footer').getBoundingClientRect();return{left:panel.left,right:panel.right,pageWidth:document.documentElement.scrollWidth,pageHeight:document.documentElement.scrollHeight,width:innerWidth,height:innerHeight,scrollWidth:region.scrollWidth,clientWidth:region.clientWidth,footerTop:footer.top,footerBottom:footer.bottom,cards:region.querySelectorAll('[data-testid^="tgmd-collab-student-"]').length};});
    check('whole-assessment list keeps both students, scrolling region and fixed footer inside phone at '+width,fit.cards===2&&fit.left>=-1&&fit.right<=fit.width+1&&fit.pageWidth<=fit.width+1&&fit.pageHeight<=fit.height+1&&fit.scrollWidth<=fit.clientWidth+1&&fit.footerTop>=0&&fit.footerBottom<=fit.height+1);
    await writeFile(resolve(output,`tgmd-collaboration-list-layout-${width}.json`),JSON.stringify(fit,null,2));await page.screenshot({path:resolve(output,`tgmd-collaboration-list-${width}.png`)});
    const rows=await frame.locator('.collab-student-row').evaluateAll(items=>items.map(item=>item.getBoundingClientRect().height));check('whole-assessment students use compact rows instead of repeated action cards at '+width,rows.length===2&&rows.every(height=>height<=108));
  }}finally{await restoreViewport(frame,viewport);}
  await frame.getByTestId('tgmd-filter-unassigned').click();check('unassigned filter cannot claim either teacher existing student',await frame.locator('[data-testid^="tgmd-collab-student-"]').count()===0);
  await frame.getByTestId('tgmd-filter-scoring').click();check('scoring filter returns both assigned students without changing their scores',await frame.locator('[data-testid^="tgmd-collab-student-"]').count()===2&&getAssessment().students.every(row=>row.scores.every(value=>value===null)));
  await frame.getByTestId('tgmd-filter-completed').click();check('completed filter does not mislabel missing scores as finished',await frame.locator('[data-testid^="tgmd-collab-student-"]').count()===0);await frame.getByTestId('tgmd-filter-all').click();
  await Promise.all([switchTo(frame,'mine'),switchTo(adminFrame,'mine')]);await Promise.all([frame.getByTestId('tgmd-collab-score-'+firstId).click(),adminFrame.getByTestId('tgmd-collab-score-'+secondId).click()]);await Promise.all([waitPage(frame,'score'),waitPage(adminFrame,'score')]);
  await Promise.all([scoreButton(frame,0,0,0,1).click(),scoreButton(adminFrame,0,1,0,0).click()]);await until(()=>getAssessment(),value=>value.students.find(row=>row.id===firstId).scores[0]===1&&value.students.find(row=>row.id===secondId).scores[1]===0,'both simultaneous student scores confirmed');await Promise.all([settled(frame,fixture.peer),settled(adminFrame,fixture.account)]);
  assessment=getAssessment();
  check('concurrent scores for different students survive in the same SQLite assessment',assessment.students.find(row=>row.id===firstId).scores[0]===1&&assessment.students.find(row=>row.id===firstId).scores[1]===null&&assessment.students.find(row=>row.id===secondId).scores[0]===null&&assessment.students.find(row=>row.id===secondId).scores[1]===0&&assessment.studentVersions[firstId]===1&&assessment.studentVersions[secondId]===1);
  check('shared scoring preserves 13 actions, both formal trials and compact owner sync status',await frame.locator('[data-testid^="tgmd-skill-"]').count()===13&&await frame.getByTestId('tgmd-save-status').textContent().then(text=>text.includes('我负责'))&&await frame.getByRole('combobox').count()===0);
  const beforeLocate=JSON.stringify(getAssessment().students);await frame.getByTestId('tgmd-locate-missing').click();
  check('collaborative missing-item location is local and preserves the shared score and ownership',await frame.locator('[data-score-slot="1"][data-located-missing="true"]').count()===1&&JSON.stringify(getAssessment().students)===beforeLocate&&(await snapshot(frame,fixture.peer)).pending.length===0);

  const scoreViewport=await rememberViewport(frame);
  try{for(const width of [320,390,430]){
    await phoneFit(frame,width);await frame.getByTestId('tgmd-scoring').evaluate(node=>{node.scrollTop=0;});
    const fit=await frame.evaluate(()=>{const region=document.querySelector('[data-testid="tgmd-scoring"]'),first=document.querySelector('[data-testid="tgmd-score-0-0-0-0"]').getBoundingClientRect(),second=document.querySelector('[data-testid="tgmd-score-0-1-0-0"]').getBoundingClientRect(),controls=[...region.querySelectorAll('[aria-pressed]')].map(node=>{const r=node.getBoundingClientRect();return{width:r.width,height:r.height};}),footer=document.querySelector('.tgmd-score-footer').getBoundingClientRect();return{width:innerWidth,height:innerHeight,pageWidth:document.documentElement.scrollWidth,pageHeight:document.documentElement.scrollHeight,regionHeight:region.getBoundingClientRect().height,appHeight:document.querySelector('#app').getBoundingClientRect().height,firstY:first.y,secondY:second.y,firstRight:first.right,secondLeft:second.left,controls,footerTop:footer.top,footerBottom:footer.bottom};});
    check('collaborative scoring retains large parallel targets and 70 percent area at '+width,fit.pageWidth<=fit.width+1&&fit.pageHeight<=fit.height+1&&fit.controls.length===200&&fit.controls.every(row=>row.width>=52&&row.height>=56)&&Math.abs(fit.firstY-fit.secondY)<2&&fit.firstRight<=fit.secondLeft&&fit.regionHeight>=fit.appHeight*.7&&fit.footerTop>=0&&fit.footerBottom<=fit.height+1);
    await writeFile(resolve(output,`tgmd-collaboration-scoring-layout-${width}.json`),JSON.stringify(fit,null,2));await page.screenshot({path:resolve(output,`tgmd-collaboration-scoring-${width}.png`)});
  }}finally{await restoreViewport(frame,scoreViewport);}
  await frame.getByTestId('tgmd-next-student').click();await waitPage(frame,'progress');
  check('next student returns to the list when no other unfinished student belongs to this teacher',await frame.getByTestId('tgmd-collaboration-panel').isVisible()&&await frame.getByTestId('tgmd-collab-score-'+secondId).count()===0);
  await frame.getByTestId('tgmd-collab-score-'+firstId).click();await waitPage(frame,'score');

  // Offline scores are durable local authoring, not yet shared report data.
  let offlineOperationIds=[];
  try{
    await context.setOffline(true);await scoreButton(frame,0,1,0,1).click();
    const offline=await until(()=>snapshot(frame,fixture.peer),value=>value.pending.length>0&&value.state.workspace.assessments.find(row=>row.id===assessmentId)?.students.find(row=>row.id===firstId)?.scores[1]===1,'offline student score persisted');
    offlineOperationIds=offline.pending.map(row=>row.body.operationId);
    check('offline score is persisted under the original author with an independent student version',offline.state.accountId===fixture.peer+':collaboration'&&offline.pending.every(row=>row.body.command==='saveStudent'&&row.body.payload.studentId===firstId)&&getAssessment().students.find(row=>row.id===firstId).scores[1]===null);
    await frame.getByTestId('online-back-list').click();await waitPage(frame,'progress');await frame.getByTestId('tgmd-collab-report-'+firstId).click();await waitPage(frame,'report');
    await frame.getByText('报告只包含服务器已确认成绩',{exact:false}).waitFor();
    const [confirmedRaw]=await reportSheets('tgmd-offline-confirmed-results');
    check('offline pending score is excluded from the displayed shared report',confirmedRaw.includes('<c r="F2"><v>1</v></c>')&&!confirmedRaw.includes('<c r="G2"')&&await frame.getByText('两个子测验均不完整，不纳入分析',{exact:true}).isVisible()&&await frame.getByText('服务器已确认成绩',{exact:true}).isVisible());
    await page.screenshot({path:resolve(output,'tgmd-collaboration-offline-confirmed-report.png')});
  }finally{await context.setOffline(false);}
  await refresh(frame,fixture.peer);await until(()=>getAssessment(),value=>value.students.find(row=>row.id===firstId).scores[1]===1,'offline original request confirmed');
  const afterReconnect=await snapshot(frame,fixture.peer);
  check('reconnection drains the original durable operations without creating a second score author',afterReconnect.pending.length===0&&offlineOperationIds.length>0&&offlineOperationIds.every(id=>requests.some(row=>row.body?.operationId===id))&&getAssessment().studentAuthors[firstId].every(id=>id===fixture.peer));
  await frame.getByTestId('online-back-list').click();await waitPage(frame,'progress');
  await adminFrame.getByTestId('online-back-list').click();await waitPage(adminFrame,'progress');

  // Handoff must remain a pending offer until the recipient explicitly accepts.
  const scoresBeforeHandoff=[...getAssessment().students.find(row=>row.id===firstId).scores],epochBefore=getAssessment().assignments[firstId].epoch;
  await frame.getByTestId('tgmd-collab-more-'+firstId).click();await frame.getByTestId('tgmd-send-handoff-'+firstId).click();await openedDialog(frame);await frame.getByTestId('tgmd-teacher-action-'+fixture.account).click();await settled(frame,fixture.peer);await frame.getByTestId('tgmd-teacher-action-done').click();await frame.getByTestId('tgmd-teacher-action-done').waitFor({state:'detached'});
  const handoff=getAssessment().handoffs.find(row=>row.studentId===firstId&&row.status==='pending');assert.ok(handoff,'UI handoff must be pending');
  check('sending handoff keeps original ownership and advances its freeze epoch until acceptance',getAssessment().assignments[firstId].memberId===fixture.peer&&getAssessment().assignments[firstId].epoch===epochBefore+1&&await frame.getByTestId('tgmd-collab-score-'+firstId).isDisabled()&&await frame.getByTestId('tgmd-cancel-handoff-'+firstId).isVisible());
  await refresh(adminFrame,fixture.account);await adminFrame.getByTestId('tgmd-incoming-handoff-'+handoff.id).waitFor();
  check('pending student handoff contributes a TGMD notification badge',Number(await adminFrame.getByTestId('online-tab-notifications').getAttribute('data-pending-count'))>=1&&await adminFrame.getByTestId('online-tab-notifications').locator('[data-kdl-ui="badge"]').isVisible());
  await adminPage.screenshot({path:resolve(output,'tgmd-collaboration-incoming-handoff.png')});
  await adminFrame.getByTestId('tgmd-accept-handoff-'+handoff.id).click();await until(()=>getAssessment(),value=>value.handoffs.find(row=>row.id===handoff.id)?.status==='accepted','handoff accepted');await settled(adminFrame,fixture.account);await refresh(frame,fixture.peer);
  assessment=getAssessment();
  check('accepting handoff changes owner once, advances assignment epoch and preserves every score',assessment.assignments[firstId].memberId===fixture.account&&assessment.assignments[firstId].epoch===epochBefore+2&&assessment.handoffs.find(row=>row.id===handoff.id).status==='accepted'&&JSON.stringify(assessment.students.find(row=>row.id===firstId).scores)===JSON.stringify(scoresBeforeHandoff));
  await switchTo(frame,'all');
  check('previous owner retains a read-only report without score or claim controls',await frame.getByTestId('tgmd-collab-report-'+firstId).isVisible()&&await frame.getByTestId('tgmd-collab-score-'+firstId).count()===0&&await frame.getByTestId('tgmd-claim-'+firstId).count()===0);
  await adminFrame.getByTestId('tgmd-collab-score-'+firstId).click();await waitPage(adminFrame,'score');
  check('receiving teacher opens the original score sheet instead of a blank copy',await scoreButton(adminFrame,0,0,0,1).getAttribute('aria-pressed')==='true'&&await scoreButton(adminFrame,0,1,0,1).getAttribute('aria-pressed')==='true');
  await scoreButton(adminFrame,0,0,1,0).click();await until(()=>getAssessment(),value=>value.students.find(row=>row.id===firstId).scores[2]===0,'new owner continuation confirmed');await settled(adminFrame,fixture.account);
  check('post-handoff scoring keeps both real teacher authors and the original results',getAssessment().studentAuthors[firstId].includes(fixture.peer)&&getAssessment().studentAuthors[firstId].includes(fixture.account)&&getAssessment().students.find(row=>row.id===firstId).scores[2]===0&&getAssessment().students.find(row=>row.id===secondId).scores[1]===0);
  await adminFrame.getByTestId('tgmd-missing').locator('summary').click();await adminFrame.getByTestId('tgmd-missing-3').selectOption('missed-observation');await until(()=>getAssessment(),value=>value.students.find(row=>row.id===firstId).missing?.['3']==='missed-observation','shared missing reason confirmed');await settled(adminFrame,fixture.account);check('shared missing reason preserves original null and actual zero source',getAssessment().students.find(row=>row.id===firstId).scores[3]===null&&getAssessment().students.find(row=>row.id===firstId).scores[2]===0);
  await adminFrame.getByTestId('online-back-list').click();await waitPage(adminFrame,'progress');

  // One shared source feeds class/student radar reports and both existing exports.
  await frame.getByTestId('tgmd-collab-report').click();await waitPage(frame,'report');await frame.getByTestId('tgmd-report-select').selectOption(firstId);
  await frame.getByText('两个子测验均不完整，不纳入分析 · 填补 1 格',{exact:true}).waitFor();
  const [handoffRaw,handoffEffective]=await reportSheets('tgmd-handoff-confirmed-results');
  check('the shared student report includes the confirmed handoff continuation with missing cells explicit',handoffRaw.includes('<c r="F2"><v>1</v></c>')&&handoffRaw.includes('<c r="G2"><v>1</v></c>')&&handoffRaw.includes('<c r="H2"><v>0</v></c>')&&!handoffRaw.includes('<c r="I2"')&&handoffEffective.includes('<c r="I2"><v>0</v></c>')&&await frame.getByTestId('tgmd-unavailable-results').isVisible()&&await frame.locator('.tgmd-report-radar svg').count()===1&&await frame.getByTestId('tgmd-norm-results').count()===1);
  await frame.getByTestId('tgmd-report-select').selectOption('');
  check('class report aggregates the single shared assessment without replacing missing scores by zero',await frame.getByText('应测2人 · 两项完整0人 · 缺席0人 · 无法完成0人',{exact:true}).isVisible()&&await frame.getByText('移动有效 0 人 · 操控有效 0 人',{exact:true}).isVisible()&&await frame.locator('.tgmd-report-table tfoot tr td:first-of-type').allTextContents().then(values=>values.length===3&&values.every(value=>value==='—')));
  const downloading=page.waitForEvent('download');await frame.getByTestId('tgmd-export-excel').click();const download=await downloading;await download.saveAs(resolve(output,'tgmd-collaboration-shared-results.xlsx'));
  check('shared class data exports through the existing Excel report path',download.suggestedFilename().endsWith('.xlsx'));
  await frame.getByTestId('tgmd-export-png').click();const preview=frame.getByTestId('tgmd-report-png-preview');await preview.waitFor();const image=await preview.evaluate(async node=>{await node.decode();const canvas=document.createElement('canvas');canvas.width=node.naturalWidth;canvas.height=node.naturalHeight;canvas.getContext('2d').drawImage(node,0,0);return{width:node.naturalWidth,height:node.naturalHeight,bytes:Array.from(atob(canvas.toDataURL('image/png').split(',')[1]),character=>character.charCodeAt(0))};});await writeFile(resolve(output,'tgmd-collaboration-shared-report.png'),Buffer.from(image.bytes));
  check('shared PNG preserves the full report and radar beyond the phone viewport',image.width===1600&&image.height>1200&&image.bytes.length>20000);
  await frame.getByTestId('online-back-list').click();await waitPage(frame,'progress');await switchTo(frame,'teachers');
  const beforeFinish=JSON.stringify(getAssessment().students);
  await frame.getByTestId('tgmd-collab-management').locator('summary').click();
  await frame.getByTestId('tgmd-collab-status').click();await openedDialog(frame);await frame.getByTestId('tgmd-collab-confirm').click();await frame.getByTestId('tgmd-collab-confirm').waitFor({state:'detached'});await settled(frame,fixture.peer);await refresh(adminFrame,fixture.account);
  check('only organizer completion stops all scoring while preserving partial and missing grades',getAssessment().status==='completed'&&JSON.stringify(getAssessment().students)===beforeFinish&&await adminFrame.getByTestId('tgmd-collab-score-'+firstId).isDisabled()&&await adminFrame.getByTestId('tgmd-collab-score-'+secondId).isDisabled());
  await switchTo(adminFrame,'all');check('completed assessment labels partial rows unfinished rather than still scoring',await adminFrame.getByTestId('tgmd-filter-scoring').textContent().then(text=>text==='未完成')&&await adminFrame.getByTestId('tgmd-collab-report-'+firstId).textContent().then(text=>text==='未完成')&&await adminFrame.getByTestId('tgmd-collab-score-'+firstId).count()===0);await switchTo(adminFrame,'mine');
  await frame.getByTestId('tgmd-collab-status').click();await openedDialog(frame);await frame.getByTestId('tgmd-collab-confirm').click();await frame.getByTestId('tgmd-collab-confirm').waitFor({state:'detached'});await settled(frame,fixture.peer);await refresh(adminFrame,fixture.account);
  check('reopening the assessment restores current owners and all existing scores',getAssessment().status==='ongoing'&&JSON.stringify(getAssessment().students)===beforeFinish&&await adminFrame.getByTestId('tgmd-collab-score-'+firstId).isVisible()&&await adminFrame.getByTestId('tgmd-collab-score-'+secondId).isVisible());
  await adminFrame.getByTestId('tgmd-collab-more-'+secondId).click();await adminFrame.getByTestId('tgmd-collab-attendance-'+secondId).selectOption('absent');await until(()=>getAssessment(),value=>value.students.find(row=>row.id===secondId).attendance==='absent','attendance in secondary menu confirmed');await settled(adminFrame,fixture.account);await refresh(frame,fixture.peer);await switchTo(frame,'all');
  check('absent student remains in all rows and is excluded from scoring and completed counts',await frame.getByTestId('tgmd-collab-student-'+secondId).innerText().then(text=>text.includes('缺席'))&&await frame.getByTestId('tgmd-stat-scoring').textContent().then(text=>text==='1')&&await frame.getByTestId('tgmd-stat-completed').textContent().then(text=>text==='0'));
  await adminFrame.getByTestId('tgmd-collab-attendance-'+secondId).selectOption('present');await until(()=>getAssessment(),value=>value.students.find(row=>row.id===secondId).attendance==='present','attendance restored');await settled(adminFrame,fixture.account);check('secondary attendance changes preserve both students original scores',JSON.stringify(getAssessment().students)===beforeFinish&&await adminFrame.getByTestId('tgmd-collab-score-'+secondId).isEnabled());
  check('collaboration leaves personal rosters, personal results and original classrooms intact',JSON.stringify(fixture.online.tgmd.workspace(fixture.peer))===personalBefore&&JSON.stringify(fixture.online.workspace(fixture.peer).classes)===allClassroomBefore);
  const {checkCollaborativeProfiles}=await import('./nuxt-tgmd-profile-checks.mjs');
  await checkCollaborativeProfiles({frame,adminFrame,output,check,fixture,assessmentId,firstId,secondId,refresh,settled,switchTo,getAssessment});
  await writeFile(resolve(output,'tgmd-collaboration-journey.json'),JSON.stringify({assessmentId,students:[firstId,secondId],invitationId:invitation.id,handoffId:handoff.id,offlineOperationIds,requests,final:getAssessment(),phoneWidths:[320,390,430],boundary:'Fictional two-context desktop Chromium using actual Nuxt/Nitro/SQLite/IndexedDB. No real recipients, fees, production cutover, physical-phone proof or user acceptance.'},null,2));
  assert.ok(requests.some(row=>row.body?.command==='createAssessment')&&requests.some(row=>row.body?.command==='sendHandoff')&&requests.some(row=>row.body?.command==='saveStudent'));
  const {runTgmdRosterSyncChecks}=await import('./nuxt-tgmd-roster-sync-checks.mjs');
  await runTgmdRosterSyncChecks({frame,adminFrame,output,check,fixture});
}
