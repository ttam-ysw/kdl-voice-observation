import {writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {unzipSync,strFromU8} from 'fflate';
import {tgmdReportData} from '../frontend-pilot/src/tgmd/export.ts';

const copy=value=>structuredClone(value);
const withoutProfile=person=>{const {sex,birthDate,...rest}=person;return rest;};
async function opened(frame){await frame.getByTestId('tgmd-profile-editor').waitFor();await frame.locator('[role="dialog"][data-motion-state="open"]:has([data-testid="tgmd-profile-editor"])').waitFor();}
async function fill(frame,sex,birthDate){await frame.getByTestId('tgmd-profile-sex').selectOption(sex);await frame.getByTestId('tgmd-profile-birth-date').fill(birthDate);}

export async function checkPersonalProfiles({frame,output,check,fixture,assessmentId,studentId,saved,phoneViewport,restorePreview}){
  const page=frame.page(),get=()=>fixture.online.tgmd.workspace(fixture.peer).assessments.find(row=>row.id===assessmentId);
  const before=copy(get()),rosters=JSON.stringify(fixture.online.tgmd.workspace(fixture.peer).rosters);
  await frame.getByTestId('tgmd-report-select').selectOption('');
  const missing=frame.getByTestId('tgmd-report-missing-profiles');await missing.waitFor();await missing.locator('summary').click();
  check('class report offers a collapsed list for missing student profiles',await frame.getByTestId('tgmd-report-profile-'+studentId).isVisible());
  await frame.getByTestId('tgmd-report-select').selectOption(studentId);
  for(const width of [320,390,430]){
    await phoneViewport(width);await frame.getByTestId('tgmd-report-profile-'+studentId).click();await opened(frame);
    const fit=await frame.getByTestId('tgmd-profile-editor').evaluate(form=>{const dialog=form.closest('[role="dialog"]').getBoundingClientRect(),save=form.querySelector('[data-testid="tgmd-profile-save"]').getBoundingClientRect(),fields=form.querySelector('.tgmd-profile-fields'),style=getComputedStyle(fields);return {left:dialog.left,right:dialog.right,top:dialog.top,bottom:dialog.bottom,width:innerWidth,height:innerHeight,saveBottom:save.bottom,saveHeight:save.height,actionLeft:save.left-dialog.left,actionRight:dialog.right-save.right,actionBottom:dialog.bottom-save.bottom,padding:parseFloat(style.paddingLeft),overflow:fields.scrollWidth-fields.clientWidth,inputHeight:form.querySelector('input').getBoundingClientRect().height};});
    check('profile dialog keeps readable fields and reachable actions at '+width,fit.left>=-1&&fit.right<=fit.width+1&&fit.top>=-1&&fit.bottom<=fit.height+1&&fit.saveBottom<=fit.bottom&&fit.saveHeight<=48&&fit.actionLeft>=16&&fit.actionRight>=16&&fit.actionBottom>=16&&fit.padding>=16&&fit.overflow<=1&&fit.inputHeight>=44);
    await writeFile(resolve(output,`tgmd-profile-layout-${width}.json`),JSON.stringify(fit,null,2));await page.screenshot({path:resolve(output,`tgmd-profile-${width}.png`)});
    if(width===390){await fill(frame,'female','2018-01-01');await page.keyboard.press('Escape');check('dismissal cannot silently discard profile input',await frame.getByTestId('tgmd-profile-error').isVisible()&&await frame.getByTestId('tgmd-profile-sex').inputValue()==='female');}
    await frame.getByTestId('tgmd-profile-cancel').click();await frame.getByTestId('tgmd-profile-editor').waitFor({state:'detached'});
  }
  await restorePreview();check('opening and cancelling profile forms does not mutate the completed assessment',JSON.stringify(get())===JSON.stringify(before));
  await frame.getByTestId('tgmd-export-png').click();await frame.getByTestId('tgmd-report-png-preview').waitFor();
  await frame.getByTestId('tgmd-report-profile-'+studentId).click();await opened(frame);await fill(frame,'female','2030-01-01');await frame.getByTestId('tgmd-profile-save').click();
  check('birth dates after the assessment are refused before saving',await frame.getByTestId('tgmd-profile-editor').isVisible()&&JSON.stringify(get())===JSON.stringify(before));
  await fill(frame,'female','2018-01-01');await frame.getByTestId('tgmd-profile-save').click();await frame.getByTestId('tgmd-profile-editor').waitFor({state:'detached'});await saved();
  const after=copy(get()),person=after.students.find(row=>row.id===studentId),old=before.students.find(row=>row.id===studentId);
  check('completed personal assessment accepts demographics while preserving every other student field',after.status==='completed'&&person.sex==='female'&&person.birthDate==='2018-01-01'&&JSON.stringify(withoutProfile(person))===JSON.stringify(withoutProfile(old))&&JSON.stringify(after.students.filter(row=>row.id!==studentId))===JSON.stringify(before.students.filter(row=>row.id!==studentId)));
  const expectedRosters=JSON.parse(rosters),expectedRoster=expectedRosters.find(row=>row.id===before.rosterId);Object.assign(expectedRoster.students.find(row=>row.id===studentId),{sex:'female',birthDate:'2018-01-01'});expectedRoster.version++;
  check('profile correction synchronizes only the matching class student and preserves other roster fields',JSON.stringify(fixture.online.tgmd.workspace(fixture.peer).rosters)===JSON.stringify(expectedRosters));
  check('corrected demographics immediately enable personal norm results',await frame.getByTestId('tgmd-unavailable-results').count()===0&&tgmdReportData(after,studentId).metricRows.some(row=>row.label==='移动标准分'&&typeof row.value==='number'));
  check('an already generated A4 preview is marked stale after profile correction',await frame.getByText('测评资料或评分已更新，请重新生成报告。',{exact:true}).isVisible());
  await frame.getByTestId('tgmd-export-png').click();await frame.getByTestId('tgmd-report-png-preview').waitFor();
  check('regenerating the A4 report uses the new assessment version',await frame.getByTestId('tgmd-a4-preview').getByRole('heading').textContent().then(text=>text.includes('v'+after.version))&&await frame.getByText('测评资料或评分已更新，请重新生成报告。',{exact:true}).count()===0);
  const downloadPromise=page.waitForEvent('download');await frame.getByTestId('tgmd-export-excel').click();const file=await downloadPromise,path=resolve(output,'tgmd-profile-corrected.xlsx');await file.saveAs(path);
  const {readFile}=await import('node:fs/promises'),files=unzipSync(new Uint8Array(await readFile(path))),xml=Object.entries(files).filter(([name])=>name.endsWith('.xml')).map(([,bytes])=>strFromU8(bytes)).join('');
  check('new Excel export includes the corrected date and sex',xml.includes('2018-01-01')&&xml.includes('女'));
  const pdfPromise=page.waitForEvent('download');await frame.getByTestId('tgmd-export-pdf').click();const pdf=await pdfPromise;await pdf.saveAs(resolve(output,'tgmd-profile-corrected.pdf'));check('corrected A4 report exports a complete PDF',(await readFile(resolve(output,'tgmd-profile-corrected.pdf'))).subarray(0,5).toString()==='%PDF-');
  await page.reload();await frame.getByTestId('tgmd-report-select').waitFor();await saved();
  await frame.getByTestId('tgmd-report-profile-'+studentId).click();await opened(frame);
  check('corrected profile survives a full reload and is shown in its editor',await frame.getByTestId('tgmd-profile-sex').inputValue()==='female'&&await frame.getByTestId('tgmd-profile-birth-date').inputValue()==='2018-01-01');
  await frame.getByTestId('tgmd-profile-cancel').click();await frame.getByTestId('tgmd-profile-editor').waitFor({state:'detached'});
  await writeFile(resolve(output,'tgmd-profile-personal.json'),JSON.stringify({assessmentId,studentId,beforeVersion:before.version,afterVersion:after.version,status:after.status},null,2));
}

export async function checkCollaborativeProfiles({frame,adminFrame,output,check,fixture,assessmentId,firstId,secondId,refresh,settled,switchTo,getAssessment}){
  // Existing fictional journey ends with both students assigned to the peer.
  const before=copy(getAssessment()),rosters=JSON.stringify(fixture.online.tgmd.workspace(fixture.peer).rosters),personalAssessments=JSON.stringify(fixture.online.tgmd.workspace(fixture.peer).assessments);
  await frame.getByTestId('tgmd-collab-report').click();await frame.getByTestId('tgmd-report-select').waitFor();await frame.getByTestId('tgmd-report-select').selectOption(firstId);
  await frame.getByTestId('tgmd-report-profile-'+firstId).click();await opened(frame);await fill(frame,'female','2018-02-01');await frame.getByTestId('tgmd-profile-save').click();await frame.getByTestId('tgmd-profile-editor').waitFor({state:'detached'});await settled(frame,fixture.peer);await refresh(adminFrame,fixture.account);
  check('organizer can correct an assigned student profile without claiming scoring ownership',getAssessment().students.find(row=>row.id===firstId).birthDate==='2018-02-01'&&JSON.stringify(getAssessment().assignments)===JSON.stringify(before.assignments));
  await adminFrame.getByTestId('tgmd-collab-more-'+firstId).click();await adminFrame.getByTestId('tgmd-profile-'+firstId).click();await opened(adminFrame);
  check('assigned teacher sees the profile saved by the organizer',await adminFrame.getByTestId('tgmd-profile-sex').inputValue()==='female');
  await fill(adminFrame,'male','2018-02-02');await adminFrame.getByTestId('tgmd-profile-save').click();await adminFrame.getByTestId('tgmd-profile-editor').waitFor({state:'detached'});await settled(adminFrame,fixture.account);await refresh(frame,fixture.peer);
  const expectedRosters=JSON.parse(rosters),expectedRoster=expectedRosters.find(row=>row.id===before.rosterId);Object.assign(expectedRoster.students.find(row=>row.id===firstId),{sex:'male',birthDate:'2018-02-02'});expectedRoster.version+=2;
  check('collaborative profile changes synchronize organizer roster while preserving scores and authors',JSON.stringify(getAssessment().students.map(withoutProfile))===JSON.stringify(before.students.map(withoutProfile))&&JSON.stringify(getAssessment().studentAuthors)===JSON.stringify(before.studentAuthors)&&JSON.stringify(fixture.online.tgmd.workspace(fixture.peer).rosters)===JSON.stringify(expectedRosters));
  check('collaborative profile sync leaves existing personal assessments unchanged',JSON.stringify(fixture.online.tgmd.workspace(fixture.peer).assessments)===personalAssessments);
  // Completion changes epochs, but profile-only correction remains available.
  await frame.getByTestId('online-back-list').click();await frame.getByTestId('tgmd-collaboration-panel').waitFor();await switchTo(frame,'teachers');await frame.getByTestId('tgmd-collab-management').locator('summary').click();await frame.getByTestId('tgmd-collab-status').click();await frame.locator('[role="dialog"][data-motion-state="open"]').waitFor();await frame.getByTestId('tgmd-collab-confirm').click();await frame.getByTestId('tgmd-collab-confirm').waitFor({state:'detached'});await settled(frame,fixture.peer);await refresh(adminFrame,fixture.account);
  if(await adminFrame.getByTestId('tgmd-profile-'+firstId).count()===0)await adminFrame.getByTestId('tgmd-collab-more-'+firstId).click();
  await adminFrame.getByTestId('tgmd-profile-'+firstId).click();await opened(adminFrame);await fill(adminFrame,'male','2018-02-03');await adminFrame.getByTestId('tgmd-profile-save').click();await adminFrame.getByTestId('tgmd-profile-editor').waitFor({state:'detached'});await settled(adminFrame,fixture.account);await refresh(frame,fixture.peer);
  check('assigned teacher can fill completed collaborative profiles without reopening scoring',getAssessment().status==='completed'&&getAssessment().students.find(row=>row.id===firstId).birthDate==='2018-02-03'&&await adminFrame.getByTestId('tgmd-collab-score-'+firstId).isDisabled());
  await adminFrame.getByTestId('tgmd-collab-report-'+firstId).click();await adminFrame.getByTestId('tgmd-report-select').waitFor();await adminFrame.page().screenshot({path:resolve(output,'tgmd-profile-collaborative-report.png')});
  await frame.getByTestId('online-back-list').click();await frame.getByTestId('tgmd-create-collaboration').click();await frame.getByTestId('tgmd-assessment-name').fill('补填后新建协作测评');await frame.getByTestId('tgmd-assessment-roster').selectOption(before.rosterId);await frame.getByTestId('tgmd-assessment-date').fill(before.date);await frame.getByTestId('tgmd-start-assessment').click();await frame.getByTestId('tgmd-collaboration-panel').waitFor();await settled(frame,fixture.peer);
  const fresh=fixture.online.tgmd.collaborationWorkspace(fixture.peer).assessments.find(row=>row.name==='补填后新建协作测评');
  check('organizer creating a later assessment picks up the assigned teacher profile without a page reload',fresh.students.find(row=>row.id===firstId).sex==='male'&&fresh.students.find(row=>row.id===firstId).birthDate==='2018-02-03'&&fresh.students.every(row=>row.scores.every(score=>score===null)));
  await writeFile(resolve(output,'tgmd-profile-collaborative.json'),JSON.stringify({assessmentId,students:[firstId,secondId],beforeVersion:before.version,afterVersion:getAssessment().version,status:getAssessment().status},null,2));
}
