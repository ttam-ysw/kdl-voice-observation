import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {runTgmdRosterManagementChecks} from './nuxt-tgmd-roster-checks.mjs';

/** Full teacher journey on the existing real Nuxt/Nitro/SQLite fixture. */
export async function runNuxtTgmdChecks({frame,adminFrame,output,check,fixture}) {
  const page=frame.page(),context=page.context(),origin=new URL(frame.url()).origin;
  const requests=[];page.on('request',request=>{if(new URL(request.url()).pathname.startsWith('/api/tgmd/'))requests.push({path:new URL(request.url()).pathname,method:request.method()});});
  const waitMotion=subject=>subject.waitForFunction(()=>!document.querySelector('[data-kdl-page-transition],[data-kdl-page-entry],[data-kdl-page-return]'));
  const waitPage=async kind=>{await frame.locator(`[data-testid="tgmd-page"][data-page="${kind}"]`).waitFor({state:'visible'});await waitMotion(frame);};
  const saved=()=>frame.waitForFunction(()=>document.querySelector('[data-testid="tgmd-save-status"]')?.textContent?.includes('已同步'));
  const local=async()=>{await frame.waitForFunction(()=>!document.querySelector('[data-testid="tgmd-page"] [aria-busy="true"]'));};
  const rosterCard=name=>frame.locator('.tgmd-card').filter({has:frame.getByText(name,{exact:true})});
  async function phoneViewport(width,height=844){await page.setViewportSize({width,height});await frame.evaluate(async()=>{await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);delete document.documentElement.dataset.kdlPreview;document.documentElement.style.setProperty('--kdl-viewport-width',innerWidth+'px');document.documentElement.style.setProperty('--kdl-viewport-height',innerHeight+'px');});}
  async function restorePreview(){await page.setViewportSize({width:390,height:844});await frame.evaluate(()=>dispatchEvent(new Event('resize')));}
  async function snapshot(){return frame.evaluate(async()=>{
    const db=await new Promise((yes,no)=>{const r=indexedDB.open('kdl-tgmd-v1');r.onsuccess=()=>yes(r.result);r.onerror=()=>no(r.error);});
    try {const tx=db.transaction(['workspace','outbox'],'readonly'),get=name=>new Promise((yes,no)=>{const r=tx.objectStore(name).getAll();r.onsuccess=()=>yes(r.result);r.onerror=()=>no(r.error);});return {workspaces:await get('workspace'),pending:await get('outbox')};} finally {db.close();}
  });}
  async function sync(){const menu=frame.getByTestId('tgmd-sync-menu');if(await menu.isVisible().catch(()=>false)){await menu.click();const dialog=frame.getByRole('dialog',{name:'同步与恢复',exact:true});await frame.locator('[role="dialog"][data-motion-state="open"]').waitFor();await dialog.getByRole('button',{name:'核对同步',exact:true}).click();await frame.waitForFunction(()=>!document.querySelector('[data-testid="tgmd-page"] [aria-busy="true"], [role="dialog"] [aria-busy="true"]'));await page.keyboard.press('Escape');await dialog.waitFor({state:'detached'});}const resume=frame.getByTestId('tgmd-resume-sync');if(await resume.isVisible().catch(()=>false))await resume.click();await saved();}
  await frame.getByTestId('pilot-tgmd').click();await waitPage('home');await frame.getByTestId('tgmd-create-assessment').waitFor();await saved();
  check('ordinary observer enters TGMD through a workbench action at the same level as create',new URL(frame.url()).pathname==='/app/tgmd');
  await frame.getByTestId('tgmd-rosters').click();await waitPage('rosters');
  for(const width of [320,390,430]){
    await phoneViewport(width);await frame.getByTestId('tgmd-new-roster').click();const editor=frame.getByTestId('tgmd-roster-editor');await editor.waitFor();
    await frame.getByTestId('tgmd-roster-class').fill('一年级 A 班');await frame.getByTestId('tgmd-roster-school').fill('示例学校');await frame.getByTestId('tgmd-roster-name-0').fill('示例学生');
    await frame.locator('[role="dialog"][data-motion-state="open"]').waitFor();
    const fit=await editor.evaluate(form=>{const dialog=form.closest('[role="dialog"]'),region=form.querySelector('.tgmd-roster-scroll'),header=form.querySelector('.tgmd-roster-heading').getBoundingClientRect(),footer=form.querySelector('.tgmd-roster-footer').getBoundingClientRect(),save=form.querySelector('[data-testid="tgmd-save-roster"]').getBoundingClientRect(),cancel=form.querySelector('.tgmd-roster-footer button').getBoundingClientRect(),name=form.querySelector('[data-testid="tgmd-roster-name-0"]').getBoundingClientRect(),number=form.querySelector('[data-testid="tgmd-roster-number-0"]').getBoundingClientRect(),r=dialog.getBoundingClientRect(),padding=getComputedStyle(region),fields=[...form.querySelectorAll('input')].filter(node=>node.getBoundingClientRect().height>0).map(node=>({height:node.getBoundingClientRect().height,font:parseFloat(getComputedStyle(node).fontSize)}));return{viewportWidth:innerWidth,viewportHeight:innerHeight,left:r.left,right:r.right,top:r.top,bottom:r.bottom,headerTop:header.top,footerBottom:footer.bottom,buttonBottomGap:footer.bottom-save.bottom,buttonLeftGap:cancel.left-footer.left,buttonRightGap:footer.right-save.right,paddingLeft:parseFloat(padding.paddingLeft),paddingRight:parseFloat(padding.paddingRight),scrollWidth:region.scrollWidth,clientWidth:region.clientWidth,nameWidth:name.width,numberWidth:number.width,fields,extraClosed:!form.querySelector('.tgmd-roster-extra').open};});
    check('roster editor has visible heading, generous gutters, wide names and reachable footer at '+width,fit.left>=-1&&fit.right<=fit.viewportWidth+1&&fit.top>=-1&&fit.bottom<=fit.viewportHeight+1&&fit.headerTop>=fit.top&&fit.footerBottom<=fit.bottom+1&&fit.buttonBottomGap>=12&&fit.buttonLeftGap>=12&&fit.buttonRightGap>=12&&fit.paddingLeft>=14&&fit.paddingRight>=14&&fit.nameWidth>fit.numberWidth&&fit.fields.every(row=>row.height>=44&&row.font>=16)&&fit.extraClosed&&fit.scrollWidth<=fit.clientWidth+1);
    await writeFile(resolve(output,`tgmd-roster-layout-${width}.json`),JSON.stringify(fit,null,2));await page.screenshot({path:resolve(output,`tgmd-roster-spacious-${width}.png`)});
    await editor.getByRole('button',{name:'取消编辑',exact:true}).click();await editor.waitFor({state:'detached'});
  }
  await restorePreview();await frame.getByTestId('tgmd-new-roster').click();
  await frame.getByTestId('tgmd-roster-school').fill('虚构学校');await frame.getByTestId('tgmd-roster-class').fill('TGMD虚构班');
  await frame.getByTestId('tgmd-roster-name-0').fill('虚构甲');await frame.getByTestId('tgmd-add-student').click();await frame.getByTestId('tgmd-roster-name-1').fill('虚构乙');
  await frame.getByTestId('tgmd-save-roster').click();await frame.getByTestId('tgmd-roster-class').waitFor({state:'detached'});await saved();
  let data=await snapshot(),roster=data.workspaces[0].workspace.rosters.find(row=>row.className==='TGMD虚构班');
  check('manual class keeps two stable student IDs and zero-prefixed numbers',roster.students.length===2&&roster.students[0].number==='001'&&new Set(roster.students.map(s=>s.id)).size===2);

  // Looking up a class must not put its saved students into an edit form or
  // create a write. The explicit edit action remains available separately.
  const rosterBeforeLookup=JSON.stringify(data.workspaces[0].workspace.rosters);
  await rosterCard('TGMD虚构班').getByRole('button',{name:'查看学生',exact:true}).click();
  const detail=frame.getByTestId('tgmd-roster-detail'),students=frame.getByTestId('tgmd-roster-students');await detail.waitFor();
  check('class details show saved students read-only before any edit action',await students.getByText('虚构甲',{exact:true}).isVisible()&&await students.getByText('虚构乙',{exact:true}).isVisible()&&await students.locator('input,textarea,select').count()===0&&await frame.getByTestId('tgmd-roster-editor').count()===0);
  await frame.getByTestId('tgmd-student-search').fill('虚构乙');
  check('student search filters saved names without hiding the class context',await students.getByText('虚构乙',{exact:true}).isVisible()&&await students.getByText('虚构甲',{exact:true}).count()===0&&await frame.getByText('TGMD虚构班',{exact:true}).isVisible());
  await frame.getByTestId('tgmd-student-search').fill('001');
  check('student search accepts a zero-prefixed number',await students.getByText('虚构甲',{exact:true}).isVisible()&&await students.getByText('虚构乙',{exact:true}).count()===0);
  await frame.getByTestId('tgmd-student-search').fill('不存在的虚构学生');
  check('no-match student search leaves the original roster and outbox untouched',await students.locator('.tgmd-person-row').count()===0&&JSON.stringify((await snapshot()).workspaces[0].workspace.rosters)===rosterBeforeLookup&&(await snapshot()).pending.length===0);
  await frame.getByTestId('tgmd-student-search').fill('');
  for(const width of [320,390,430]){
    await phoneViewport(width);const fit=await detail.evaluate(node=>{const r=node.getBoundingClientRect();return{left:r.left,right:r.right,viewportWidth:innerWidth,pageWidth:document.documentElement.scrollWidth,pageHeight:document.documentElement.scrollHeight,viewportHeight:innerHeight};});
    check('class detail and search remain inside the fixed phone screen at '+width,fit.left>=-1&&fit.right<=fit.viewportWidth+1&&fit.pageWidth<=fit.viewportWidth+1&&fit.pageHeight<=fit.viewportHeight+1);
    await page.screenshot({path:resolve(output,`tgmd-roster-detail-${width}.png`)});
  }
  await restorePreview();await frame.getByRole('button',{name:'用本班测评',exact:true}).click();await waitPage('prepare');
  check('assessment preparation from a class preselects that exact roster and its students',await frame.getByTestId('tgmd-assessment-roster').inputValue()===roster.id&&(await frame.getByTestId('tgmd-selected-count').textContent()).includes('已选 '+roster.students.length+' / '+roster.students.length)&&(await snapshot()).workspaces[0].workspace.assessments.length===0);
  await frame.getByTestId('online-back-list').click();await waitPage('rosters');await detail.waitFor();
  check('returning from class preparation goes back to that class before the class list',await students.getByText('虚构甲',{exact:true}).isVisible()&&await students.getByText('虚构乙',{exact:true}).isVisible());
  await frame.getByTestId('online-back-list').click();await detail.waitFor({state:'detached'});await frame.getByTestId('tgmd-new-roster').waitFor();

  // Keep deletion/append verification in a separate fictional class so the
  // original two-person scoring and history checks retain their exact inputs.
  await frame.getByTestId('tgmd-new-roster').click();await frame.getByTestId('tgmd-roster-class').fill('编号稳定虚构班');await frame.getByTestId('tgmd-roster-name-0').fill('编号甲');
  await frame.getByTestId('tgmd-add-student').click();await frame.getByTestId('tgmd-roster-name-1').fill('编号乙');
  await frame.getByTestId('tgmd-add-student').click();await frame.getByTestId('tgmd-roster-name-2').fill('编号丙');
  check('adding a student opens the new fields while earlier student fields stay collapsed',await frame.getByTestId('tgmd-roster-name-2').isVisible()&&await frame.getByTestId('tgmd-roster-name-0').isVisible()===false&&await frame.getByTestId('tgmd-roster-name-1').isVisible()===false);
  await frame.getByTestId('tgmd-save-roster').click();await frame.getByTestId('tgmd-roster-editor').waitFor({state:'detached'});await saved();
  const originalNumbering=(await snapshot()).workspaces[0].workspace.rosters.find(row=>row.className==='编号稳定虚构班');
  await rosterCard('编号稳定虚构班').getByRole('button',{name:'查看学生',exact:true}).click();await frame.getByTestId('tgmd-roster-detail').getByRole('button',{name:'编辑名单',exact:true}).click();
  check('editing an existing class starts with one student expanded and the others summarized',await frame.getByTestId('tgmd-roster-name-0').isVisible()&&await frame.getByTestId('tgmd-roster-name-1').isVisible()===false&&await frame.getByTestId('tgmd-roster-name-2').isVisible()===false);
  await frame.locator('[role="dialog"][data-motion-state="open"]').waitFor();
  await page.screenshot({path:resolve(output,'tgmd-roster-collapsed-390.png')});
  await frame.getByTestId('tgmd-roster-toggle-1').click();await frame.getByRole('button',{name:'移除学生 编号乙的本班名单项',exact:true}).click();await frame.getByTestId('tgmd-add-student').click();await frame.getByTestId('tgmd-roster-name-2').fill('编号丁');
  await frame.getByTestId('tgmd-save-roster').click();await frame.getByTestId('tgmd-roster-editor').waitFor({state:'detached'});await saved();
  const changedNumbering=(await snapshot()).workspaces[0].workspace.rosters.find(row=>row.id===originalNumbering.id);
  check('removing a middle student and adding one keeps unique numbers without renumbering survivors',changedNumbering.students.length===3&&new Set(changedNumbering.students.map(person=>person.number)).size===3&&originalNumbering.students.filter(person=>person.name!=='编号乙').every(person=>changedNumbering.students.some(after=>after.id===person.id&&after.number===person.number))&&!changedNumbering.students.some(person=>person.id===originalNumbering.students[1].id));
  await frame.getByTestId('online-back-list').click();await frame.getByTestId('tgmd-import').waitFor();

  // Standard zipped XLSX, selected locally and previewed before a write.
  const {tgmdXlsx}=await import('../frontend-pilot/src/tgmd/export.ts');
  const excel=tgmdXlsx([{name:'名单',rows:[['学校','班级','编号','姓名','性别','出生日期'],['虚构学校','导入虚构班','009','虚构丙','女','2018-01-01'],['虚构学校','导入虚构班','010','虚构丁','男','2018-02-01']]}]);
  async function importRoster(){await frame.getByTestId('tgmd-import').click();await frame.getByTestId('tgmd-import-file').setInputFiles({name:'fictional-roster.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from(excel)});await frame.getByTestId('tgmd-import-preview').waitFor();await frame.getByTestId('tgmd-confirm-import').click();await frame.locator('[role="dialog"]:has(.tgmd-import-flow)').waitFor({state:'detached'});await saved();await frame.getByTestId('tgmd-roster-detail').waitFor();check('single-class XLSX import hands off to its saved students',await frame.getByTestId('tgmd-roster-students').getByText('虚构丙',{exact:true}).isVisible());await frame.getByTestId('online-back-list').click();await frame.getByTestId('tgmd-import').waitFor();}
  await importRoster();data=await snapshot();const imported=data.workspaces[0].workspace.rosters.find(row=>row.className==='导入虚构班');
  check('XLSX import saves exact names, sex, birth date and string number',imported?.students.length===2&&imported.students[0].number==='009'&&imported.students[0].birthDate==='2018-01-01');
  const importedIds=imported.students.map(s=>s.id);await importRoster();data=await snapshot();const again=data.workspaces[0].workspace.rosters.find(row=>row.id===imported.id);
  check('same roster file can be reimported without duplicate people or changed identities',again.students.length===2&&JSON.stringify(again.students.map(s=>s.id))===JSON.stringify(importedIds));

  // Exercise the two-step importer without saving its temporary settings.
  // A subsequent import must not inherit an old mapping or implicit update.
  await frame.getByTestId('tgmd-import').click();
  check('import starts with a file choice instead of a dense mapping form',await frame.getByTestId('tgmd-import-file').isVisible()&&await frame.getByTestId('tgmd-import-preview').count()===0&&await frame.getByTestId('tgmd-import-paste').count()===0&&await frame.getByTestId('tgmd-import-class').count()===0);
  await frame.locator('.tgmd-import-flow[data-step="source"]').waitFor();await frame.locator('[role="dialog"][data-motion-state="open"]').waitFor();
  await page.screenshot({path:resolve(output,'tgmd-import-source-390.png')});
  await frame.getByTestId('tgmd-import-file').setInputFiles({name:'fictional-roster.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from(excel)});await frame.getByTestId('tgmd-import-preview').waitFor();
  const importDialog=frame.locator('[role="dialog"]:has(.tgmd-import-flow)'),advanced=frame.getByTestId('tgmd-import-advanced');
  check('import review keeps advanced mapping folded while preserving a visible preview',await advanced.count()===1&&await advanced.evaluate(node=>!node.open)&&await frame.getByTestId('tgmd-import-preview').isVisible()&&await frame.getByTestId('tgmd-confirm-import').isVisible());
  await frame.locator('.tgmd-import-flow[data-step="review"]').waitFor();await frame.locator('[role="dialog"][data-motion-state="open"]').waitFor();await frame.evaluate(async()=>{await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);});
  await page.screenshot({path:resolve(output,'tgmd-import-review-390.png')});
  await advanced.locator('summary').click();await importDialog.getByLabel('缺少班级时使用',{exact:true}).fill('不应带到下次的班级');await importDialog.getByLabel(/^名单从哪一行开始/).selectOption('0');await frame.getByTestId('tgmd-import-column-name').selectOption('0');await frame.getByTestId('tgmd-import-sex-codes').selectOption('1-female');await frame.getByTestId('tgmd-import-date-numbers').selectOption('excel-1904');await frame.getByTestId('tgmd-import-update-ids').check();
  await importDialog.getByRole('button',{name:'取消导入',exact:true}).click();await importDialog.waitFor({state:'detached'});
  await frame.getByTestId('tgmd-import').click();
  check('reopening the importer clears previous preview and returns to file mode',await frame.getByTestId('tgmd-import-file').isVisible()&&await frame.getByTestId('tgmd-import-preview').count()===0&&await frame.getByTestId('tgmd-import-paste').count()===0);
  await frame.getByTestId('tgmd-import-file').setInputFiles({name:'fictional-roster.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from(excel)});await frame.getByTestId('tgmd-import-preview').waitFor();await advanced.locator('summary').click();
  check('a new import resets class fallback, row start, gender/date conversion and stable-ID update',await importDialog.getByLabel('缺少班级时使用',{exact:true}).inputValue()===''&&await importDialog.getByLabel(/^名单从哪一行开始/).inputValue()==='1'&&await frame.getByTestId('tgmd-import-sex-codes').inputValue()==='labels'&&await frame.getByTestId('tgmd-import-date-numbers').inputValue()==='reject'&&await frame.getByTestId('tgmd-import-update-ids').isChecked()===false&&await frame.getByTestId('tgmd-import-column-name').inputValue()==='3');
  await importDialog.getByRole('button',{name:'取消导入',exact:true}).click();await importDialog.waitFor({state:'detached'});
  await frame.getByTestId('tgmd-import').click();await frame.getByTestId('tgmd-import-mode-paste').click();
  await frame.getByTestId('tgmd-import-paste').fill('姓名,编号,班级\n粘贴虚构甲,021,粘贴虚构班\n粘贴虚构乙,022,粘贴虚构班');await frame.getByTestId('tgmd-parse-paste').click();await frame.getByTestId('tgmd-import-preview').waitFor();
  check('paste source enters the same review step before writing any students',await frame.getByTestId('tgmd-confirm-import').isEnabled()&&!(await snapshot()).workspaces[0].workspace.rosters.some(row=>row.className==='粘贴虚构班'));
  await frame.getByTestId('tgmd-confirm-import').click();await importDialog.waitFor({state:'detached'});await saved();
  const pasted=(await snapshot()).workspaces[0].workspace.rosters.find(row=>row.className==='粘贴虚构班');
  check('paste review saves only the explicitly confirmed new class and preserves imported numbers',pasted?.students.length===2&&pasted.students[0].name==='粘贴虚构甲'&&pasted.students[0].number==='021'&&pasted.students[1].number==='022'&&(await snapshot()).workspaces[0].workspace.rosters.find(row=>row.id===imported.id).students.every((person,index)=>person.id===importedIds[index]));
  await runTgmdRosterManagementChecks({frame,output,check,snapshot,saved,phoneViewport,restorePreview,roster:pasted});
  await frame.getByTestId('online-back-list').click();await frame.getByTestId('tgmd-roster-search').waitFor();
  const beforeClassSearch=JSON.stringify((await snapshot()).workspaces[0].workspace.rosters);
  await frame.getByTestId('tgmd-roster-search').fill('导入虚构班');
  check('class search narrows the class list without changing saved lists or identities',await frame.locator('.tgmd-class-card').count()===1&&await frame.getByTestId('tgmd-roster-'+imported.id).isVisible()&&JSON.stringify((await snapshot()).workspaces[0].workspace.rosters)===beforeClassSearch&&(await snapshot()).pending.length===0);
  await frame.getByTestId('tgmd-roster-search').fill('');await page.screenshot({path:resolve(output,'tgmd-roster-list-390.png')});
  await frame.getByTestId('online-back-list').click();await waitPage('home');
  await frame.getByTestId('tgmd-create-assessment').click();await frame.getByTestId('tgmd-assessment-name').fill('无收费完整旅程');
  await frame.getByTestId('tgmd-assessment-roster').selectOption(imported.id);await frame.getByTestId('tgmd-assessment-date').fill('2010-01-01');await frame.getByTestId('tgmd-start-assessment').click();
  await frame.getByText('测评日期不能早于已选学生的出生日期',{exact:false}).waitFor();
  check('invalid assessment date is rejected before creating a durable request',(await snapshot()).pending.length===0);
  await frame.getByTestId('tgmd-assessment-date').fill('2026-10-19');await frame.getByTestId('tgmd-assessment-roster').selectOption(roster.id);await frame.getByTestId('tgmd-start-assessment').click();await waitPage('progress');await saved();
  data=await snapshot();let assessment=data.workspaces[0].workspace.assessments.find(row=>row.name==='无收费完整旅程');const assessmentId=assessment.id,studentId=assessment.students[0].id;
  check('assessment snapshots its selected roster and starts with genuinely unscored cells',assessment.rosterVersion===roster.version&&assessment.students.every(row=>row.scores.length===100&&row.scores.every(score=>score===null)));
  await frame.getByTestId('tgmd-score-001').click();await waitPage('score');
  const scoreButton=(skill,trial,criterion,value)=>frame.getByTestId(`tgmd-score-${skill}-${trial}-${criterion}-${value}`);
  check('all thirteen actions and both skill groups share one continuous scoring page',await frame.locator('[data-testid^="tgmd-skill-"]').count()===13&&await frame.getByTestId('tgmd-group-locomotor').count()===1&&await frame.getByTestId('tgmd-group-ball').count()===1);
  check('action pages, trial tabs, order selection and extra action navigation are absent',await frame.getByTestId('tgmd-skill-select').count()===0&&await frame.getByTestId('tgmd-trial-1').count()===0&&await frame.getByTestId('tgmd-trial-2').count()===0&&await frame.getByRole('combobox').count()===0&&await frame.getByRole('button',{name:'上一动作',exact:true}).count()===0&&await frame.getByRole('button',{name:'下一动作',exact:true}).count()===0&&await frame.getByTestId('online-refresh').count()===0);
  // Exercise explicit cell identity: the second trial may be marked first and
  // no view-cursor change may redirect it into trial one or another action.
  await scoreButton(0,1,0,1).click();await local();await saved();data=await snapshot();
  let scored=data.workspaces[0].workspace.assessments.find(row=>row.id===assessmentId).students[0];
  check('second formal trial can be scored directly while the first remains missing',scored.scores[0]===null&&scored.scores[1]===1&&scored.scores.filter(value=>value!==null).length===1);
  const beforeLocating=JSON.stringify(scored);await frame.getByTestId('tgmd-locate-missing').click();
  check('missing-item locator replaces duplicate return and focuses the exact first trial',await frame.getByRole('button',{name:'返回名单',exact:true}).count()===0&&await frame.getByTestId('online-back-list').isVisible()&&await frame.locator('[data-score-slot="0"][data-located-missing="true"]').count()===1&&await frame.evaluate(()=>document.activeElement?.getAttribute('data-score-slot'))==='0');
  await frame.getByTestId('tgmd-locate-missing').click();
  check('repeated location skips scored cells and never changes scores or recovery cursor',await frame.locator('[data-score-slot="2"][data-located-missing="true"]').count()===1&&JSON.stringify((await snapshot()).workspaces[0].workspace.assessments.find(row=>row.id===assessmentId).students[0])===beforeLocating);
  await scoreButton(0,0,0,0).click();await local();await saved();data=await snapshot();scored=data.workspaces[0].workspace.assessments.find(row=>row.id===assessmentId).students[0];
  check('side-by-side trials keep an explicit zero separate from a one',scored.scores[0]===0&&scored.scores[1]===1);
  await scoreButton(0,0,0,0).click();await local();await saved();data=await snapshot();scored=data.workspaces[0].workspace.assessments.find(row=>row.id===assessmentId).students[0];
  check('repeating a selected value clears only that cell without turning missing into zero',scored.scores[0]===null&&scored.scores[1]===1&&await scoreButton(0,0,0,0).getAttribute('aria-pressed')==='false');
  await scoreButton(0,0,0,1).click();await local();await saved();
  await scoreButton(0,0,0,1).click();await local();await saved();data=await snapshot();
  check('an explicit one can also be cleared without changing the other formal trial',data.workspaces[0].workspace.assessments.find(row=>row.id===assessmentId).students[0].scores[0]===null&&data.workspaces[0].workspace.assessments.find(row=>row.id===assessmentId).students[0].scores[1]===1);
  await scoreButton(0,0,0,1).click();await local();await saved();
  await scoreButton(5,1,3,0).click();await local();await saved();await scoreButton(6,0,0,1).click();await local();await saved();data=await snapshot();scored=data.workspaces[0].workspace.assessments.find(row=>row.id===assessmentId).students[0];
  check('locomotor and ball-skill boundary cells retain their original separate positions',scored.scores[44]===null&&scored.scores[45]===0&&scored.scores[46]===1&&scored.scores[47]===null);
  for(const width of [320,390,430]){
    // The desktop frame scales a fixed 390px canvas. Disable that preview-only
    // wrapper for actual phone CSS widths and physical touch-target dimensions.
    await phoneViewport(width);await frame.getByTestId('tgmd-scoring').evaluate(node=>{node.scrollTop=0;});
    const fit=await frame.evaluate(()=>{const region=document.querySelector('[data-testid="tgmd-scoring"]'),first=document.querySelector('[data-testid="tgmd-score-0-0-0-0"]').getBoundingClientRect(),second=document.querySelector('[data-testid="tgmd-score-0-1-0-0"]').getBoundingClientRect(),controls=[...region.querySelectorAll('[aria-pressed]')].map(node=>{const r=node.getBoundingClientRect();return{width:r.width,height:r.height};}),sections=[...region.querySelectorAll('[data-testid^="tgmd-skill-"]')],footer=document.querySelector('[data-testid="tgmd-locate-missing"]').getBoundingClientRect();return{height:document.documentElement.scrollHeight,viewportHeight:innerHeight,width:document.documentElement.scrollWidth,viewportWidth:innerWidth,firstY:first.y,secondY:second.y,firstRight:first.right,secondLeft:second.left,controls,sections:sections.length,footerBottom:footer.bottom,footerTop:footer.top,scrollable:region.scrollHeight>region.clientHeight,regionHeight:region.getBoundingClientRect().height,appHeight:document.querySelector('#app').getBoundingClientRect().height};});
    check('one-page dual-trial scoring has large targets and at least 70 percent screen area at '+width,fit.height<=fit.viewportHeight+1&&fit.width<=fit.viewportWidth+1&&Math.abs(fit.firstY-fit.secondY)<2&&fit.firstRight<=fit.secondLeft&&fit.controls.length===200&&fit.controls.every(r=>r.width>=52&&r.height>=56)&&fit.sections===13&&fit.scrollable&&fit.footerTop>=0&&fit.footerBottom<=fit.viewportHeight&&fit.regionHeight>=fit.appHeight*.7);
    await writeFile(resolve(output,`tgmd-scoring-layout-${width}.json`),JSON.stringify(fit,null,2));
    await page.screenshot({path:resolve(output,`tgmd-scoring-simple-${width}.png`)});
  }
  await restorePreview();
  await scoreButton(12,1,3,0).click();await local();await saved();data=await snapshot();scored=data.workspaces[0].workspace.assessments.find(row=>row.id===assessmentId).students[0];
  check('a distant action uses its original score slot and atomically saves the recovery anchor',scored.scores[0]===1&&scored.scores[1]===1&&scored.scores[99]===0&&scored.cursor.skill===12&&scored.cursor.trial===1);
  await frame.getByTestId('online-back-list').click();await waitPage('progress');await page.reload();await waitPage('progress');await saved();await frame.getByTestId('tgmd-score-001').click();await waitPage('score');
  await frame.waitForFunction(()=>{const region=document.querySelector('[data-testid="tgmd-scoring"]'),section=document.querySelector('[data-testid="tgmd-skill-12"]');if(!region||!section)return false;const r=region.getBoundingClientRect(),s=section.getBoundingClientRect();return s.top<r.bottom&&s.bottom>r.top;});
  check('pause and refresh restore both trials and scroll back to the last action',await scoreButton(0,0,0,1).getAttribute('aria-pressed')==='true'&&await scoreButton(0,1,0,1).getAttribute('aria-pressed')==='true'&&await scoreButton(12,1,3,0).getAttribute('aria-pressed')==='true');
  await frame.getByTestId('tgmd-next-student').click();await waitPage('score');
  await frame.waitForFunction(()=>document.querySelector('[data-testid="tgmd-current-student"]')?.textContent?.includes('002'));
  data=await snapshot();const unchangedFirst=data.workspaces[0].workspace.assessments.find(row=>row.id===assessmentId).students[0],blankNext=data.workspaces[0].workspace.assessments.find(row=>row.id===assessmentId).students[1];
  check('the next student has an independent blank sheet and keeps their own recovery position',blankNext.scores.every(value=>value===null)&&blankNext.cursor.skill===0&&unchangedFirst.scores[99]===0&&await scoreButton(0,0,0,1).getAttribute('aria-pressed')==='false');
  await frame.getByTestId('tgmd-locate-missing').click();check('changing student restarts missing-item location on that student only',await frame.locator('[data-score-slot="0"][data-located-missing="true"]').count()===1);
  await frame.getByTestId('online-back-list').click();await waitPage('progress');await frame.getByTestId('tgmd-score-001').click();await waitPage('score');

  await context.setOffline(true);
  const counts=[4,4,4,3,4,4,5,4,3,3,4,4,4];
  for(let skill=0;skill<13;skill++){
    for(let trial=0;trial<2;trial++){
      for(let criterion=0;criterion<counts[skill];criterion++){const button=scoreButton(skill,trial,criterion,1);if(await button.getAttribute('aria-pressed')!=='true'){await button.click();await local();}}
    }
  }
  data=await snapshot();assessment=data.workspaces[0].workspace.assessments.find(row=>row.id===assessmentId);
  check('all 100 mobile score controls persist while offline without zero-filling another student',assessment.students[0].scores.every(v=>v===1)&&assessment.students[1].scores.every(v=>v===null));
  check('a complete sheet disables location with no false missing target',await frame.getByTestId('tgmd-locate-missing').isDisabled()&&await frame.getByTestId('tgmd-locate-missing').textContent()==='无空缺项'&&await frame.locator('[data-located-missing="true"]').count()===0);
  check('unsent offline scoring coalesces without a long duplicate queue',data.pending.length<=2&&data.pending.every(row=>row.body.operationId&&row.body.payload.assessment));
  // Explicit missed observation is derived from the other trial, while the original remains null.
  await scoreButton(12,1,3,1).click();await local();await frame.getByTestId('tgmd-locate-missing').click();
  const located=await frame.locator('[data-score-slot="99"]').evaluate(node=>{const target=node.getBoundingClientRect(),region=node.closest('[data-testid="tgmd-scoring"]').getBoundingClientRect();return{highlighted:node.dataset.locatedMissing==='true',visible:target.top>=region.top&&target.bottom<=region.bottom};});
  check('a distant blank scrolls its exact trial fully into the scoring region',located.highlighted&&located.visible);
  await page.screenshot({path:resolve(output,'tgmd-locate-last-missing.png')});
  await scoreButton(0,1,0,1).click();await local();
  await frame.getByTestId('tgmd-locate-missing').click();check('location wraps from the last action to the next remaining blank',await frame.locator('[data-score-slot="1"][data-located-missing="true"]').count()===1);
  await frame.getByTestId('tgmd-locate-missing').click();await scoreButton(12,1,3,1).click();await local();check('scoring the located blank clears its highlight',await frame.locator('[data-located-missing="true"]').count()===0);
  await frame.getByTestId('tgmd-locate-missing').click();
  await frame.getByTestId('tgmd-missing').locator('summary').click();
  await frame.getByTestId('tgmd-missing-1').selectOption('missed-observation');await frame.waitForFunction(()=>document.querySelector('[data-testid="tgmd-missing"] summary')?.textContent?.includes('已填补1格'));await local();
  data=await snapshot();const missingStudent=data.workspaces[0].workspace.assessments.find(row=>row.id===assessmentId).students[0];
  check('paper missing-reason handling saves independently of original scores while offline',missingStudent.scores[0]===1&&missingStudent.scores[1]===null&&missingStudent.missing['1']==='missed-observation');
  await frame.getByTestId('tgmd-locate-missing').click();check('an imputed result still permits reviewing its preserved original blank',await frame.locator('[data-score-slot="1"][data-located-missing="true"]').count()===1&&await frame.getByTestId('tgmd-locate-missing').isEnabled());
  await page.screenshot({path:resolve(output,'tgmd-mobile-scoring.png')});
  await context.setOffline(false);await frame.getByTestId('online-back-list').click();await waitPage('progress');await sync();
  await frame.getByTestId('tgmd-attendance-002').locator('xpath=ancestor::details').locator('summary').click();await frame.getByTestId('tgmd-attendance-002').selectOption('absent');await saved();
  await frame.getByTestId('tgmd-report').click();await waitPage('report');await frame.getByTestId('tgmd-report-select').selectOption(studentId);
  await frame.getByTestId('tgmd-primary-charts').waitFor();
  check('filled result is disclosed in the individual report',await frame.getByText('测评完成 · 填补 1 格',{exact:true}).isVisible());
  const totals=await frame.locator('.tgmd-report-table tfoot').textContent();check('raw totals appear once in details while standard/DQ charts lead the report without repeated indicator cards',totals.includes('46')&&totals.includes('54')&&totals.includes('100')&&(await frame.getByTestId('tgmd-primary-charts').textContent()).includes('发展商数')&&(await frame.locator('.tgmd-report-totals').count())===0&&(await frame.locator('.tgmd-report-comparison').count())===0&&(await frame.getByTestId('tgmd-norm-results').count())===1);
  const downloadPromise=page.waitForEvent('download');await frame.getByTestId('tgmd-export-excel').click();const download=await downloadPromise;await download.saveAs(resolve(output,'tgmd-fictional-results.xlsx'));
  check('numerical Excel report downloads as a complete file',download.suggestedFilename().endsWith('.xlsx'));
  await frame.getByTestId('tgmd-export-png').click();const preview=frame.getByTestId('tgmd-report-png-preview');await preview.waitFor();
  const image=await preview.evaluate(async node=>{await node.decode();const canvas=document.createElement('canvas');canvas.width=node.naturalWidth;canvas.height=node.naturalHeight;canvas.getContext('2d').drawImage(node,0,0);return{width:node.naturalWidth,height:node.naturalHeight,bytes:Array.from(atob(canvas.toDataURL('image/png').split(',')[1]),character=>character.charCodeAt(0))};});
  await writeFile(resolve(output,'tgmd-fictional-report.png'),Buffer.from(image.bytes));check('PNG contains a full-resolution report beyond the phone viewport',image.width===1600&&image.height>1200&&image.bytes.length>20000);
  for(const width of [320,390,430]){await page.setViewportSize({width,height:844});const fit=await frame.evaluate(()=>{const app=document.querySelector('#app').getBoundingClientRect();return{pageHeight:document.documentElement.scrollHeight,height:innerHeight,width:document.documentElement.scrollWidth,viewport:innerWidth,appLeft:app.left,appRight:app.right};});check('TGMD report keeps phone frame and page bounds at '+width,fit.pageHeight<=fit.height+1&&fit.width<=fit.viewport+1&&fit.appLeft>=-1&&fit.appRight<=fit.viewport+1);await page.screenshot({path:resolve(output,`tgmd-report-${width}.png`)});}
  await page.setViewportSize({width:390,height:844});
  // A second page must be read-only while the original editor retains its lock.
  const second=await context.newPage();try{await second.goto(origin+'/app/tgmd');await second.getByTestId('tgmd-page').waitFor();await second.getByText('另一个页面正在编辑 TGMD',{exact:false}).waitFor();check('same-account second tab clearly reports its read-only editor state',await second.getByText('另一个页面正在编辑 TGMD',{exact:false}).isVisible());}finally{await second.close();}
  const server=fixture.online.tgmd.workspace(fixture.peer),serverAssessment=server.assessments.find(row=>row.id===assessmentId);check('real SQLite contains the original roster, 100 scores and attendance',serverAssessment.students[0].scores.every((v,i)=>v===(i===1?null:1))&&serverAssessment.students[0].missing['1']==='missed-observation'&&serverAssessment.students[1].attendance==='absent');
  check('another account cannot see the observer TGMD assessment',fixture.online.tgmd.workspace(fixture.account).assessments.every(row=>row.id!==assessmentId));
  await adminFrame.goto(origin+'/app/');await adminFrame.getByTestId('pilot-tgmd').click();await adminFrame.getByTestId('tgmd-create-assessment').waitFor();await waitMotion(adminFrame);check('administrator has the same functional TGMD entrance',await adminFrame.getByTestId('tgmd-create-assessment').isVisible());
  await adminFrame.getByTestId('tgmd-rosters').click();await adminFrame.getByTestId('tgmd-from-classroom').click();
  const originalRoster=fixture.online.workspace(fixture.account).rosters[0];
  await adminFrame.getByTestId('tgmd-classroom-roster').selectOption(originalRoster.id);await adminFrame.getByTestId('tgmd-copy-classroom-roster').click();
  await adminFrame.getByTestId('tgmd-classroom-roster').waitFor({state:'detached'});
  await adminFrame.waitForFunction(()=>document.querySelector('[data-testid="tgmd-save-status"]')?.textContent?.includes('已同步'));
  const linked=fixture.online.tgmd.workspace(fixture.account).rosters.find(row=>row.sourceRosterId===originalRoster.id);
  check('authorized classroom roster import preserves the original student identities and source version',linked?.sourceRosterVersion===originalRoster.version&&linked.students.every((row,index)=>row.id===originalRoster.students[index].id));
  await adminFrame.getByTestId('tgmd-roster-'+linked.id).getByRole('button',{name:'查看学生',exact:true}).click();await adminFrame.getByTestId('tgmd-roster-detail').getByRole('button',{name:'编辑名单',exact:true}).click();await adminFrame.getByTestId('tgmd-roster-name-0').fill('虚构名单副本补充');await adminFrame.getByTestId('tgmd-save-roster').click();await adminFrame.getByTestId('tgmd-roster-class').waitFor({state:'detached'});await adminFrame.getByTestId('online-back-list').click();await adminFrame.getByTestId('tgmd-import').waitFor();
  await adminFrame.waitForFunction(()=>document.querySelector('[data-testid="tgmd-save-status"]')?.textContent?.includes('已同步'));
  const edited=fixture.online.tgmd.workspace(fixture.account).rosters.find(row=>row.id===linked.id);
  check('editing a linked TGMD roster keeps its source reference and leaves original classroom data intact',edited.sourceRosterId===originalRoster.id&&edited.students[0].name==='虚构名单副本补充'&&fixture.online.workspace(fixture.account).rosters[0].students[0].name===originalRoster.students[0].name);
  await adminFrame.getByTestId('online-back-list').click();
  await adminFrame.getByTestId('online-back-list').click();await adminFrame.getByTestId('online-card-'+fixture.classroom.id).waitFor();
  await frame.getByTestId('online-back-list').click();await waitPage('progress');
  await frame.getByTestId('tgmd-finish').click();const finishDialog=frame.getByRole('dialog',{name:'完成本次测评'});await finishDialog.getByRole('button',{name:'确认',exact:true}).click();await finishDialog.waitFor({state:'detached'});await waitPage('report');await saved();
  check('completing the assessment preserves absence and returns directly to its report',fixture.online.tgmd.workspace(fixture.peer).assessments.find(row=>row.id===assessmentId).status==='completed');
  await page.reload();await waitPage('report');await saved();check('a completed assessment report survives a full refresh',await frame.getByTestId('tgmd-report-select').isVisible());
  const {checkPersonalProfiles}=await import('./nuxt-tgmd-profile-checks.mjs');
  await checkPersonalProfiles({frame,output,check,fixture,assessmentId,studentId,saved,phoneViewport,restorePreview});
  await frame.getByTestId('online-back-list').click();await waitPage('progress');await frame.getByTestId('online-back-list').click();await waitPage('home');await frame.getByTestId('online-back-list').click();await frame.getByTestId('online-card-'+fixture.classroom.id).waitFor();
  check('original classroom and local creation remain usable for both roles',await frame.getByTestId('pilot-create-local').isEnabled()&&await adminFrame.getByTestId('pilot-create-local').isEnabled());
  // A draft intentionally follows the selected current roster; an assessment
  // that has started keeps its original snapshot. Exercise the real controls.
  await frame.getByTestId('pilot-tgmd').click();await waitPage('home');await saved();
  await frame.getByTestId('tgmd-create-assessment').click();await frame.getByTestId('tgmd-assessment-name').fill('草稿名单修订回归');await frame.getByTestId('tgmd-assessment-roster').selectOption(roster.id);await frame.getByTestId('tgmd-assessment-date').fill('2026-10-19');
  await frame.getByRole('button',{name:'保存准备',exact:true}).click();await waitPage('progress');await saved();
  const draft=fixture.online.tgmd.workspace(fixture.peer).assessments.find(row=>row.name==='草稿名单修订回归');
  check('new assessment can be saved as a genuinely unscored draft',draft?.status==='draft'&&draft.students.every(row=>row.scores.every(score=>score===null)));
  check('a new personal assessment inherits the profile synchronized by the previous assessment',draft.students.find(row=>row.id===studentId).sex==='female'&&draft.students.find(row=>row.id===studentId).birthDate==='2018-01-01');
  await frame.getByTestId('online-back-list').click();await waitPage('home');await frame.getByTestId('tgmd-rosters').click();await waitPage('rosters');
  await frame.locator('.tgmd-card').filter({has:frame.getByText('TGMD虚构班',{exact:true})}).getByRole('button',{name:'查看学生',exact:true}).click();await frame.getByTestId('tgmd-roster-detail').getByRole('button',{name:'编辑名单',exact:true}).click();
  await frame.getByTestId('tgmd-roster-name-0').fill('虚构甲名单修订');await frame.getByTestId('tgmd-save-roster').click();await frame.getByTestId('tgmd-roster-class').waitFor({state:'detached'});await saved();await frame.getByTestId('online-back-list').click();await frame.getByTestId('tgmd-import').waitFor();
  await frame.getByTestId('online-back-list').click();await waitPage('home');await frame.getByTestId('tgmd-open-'+draft.id).click();await waitPage('progress');
  await frame.getByRole('button',{name:'调整准备',exact:true}).click();await frame.getByTestId('tgmd-start-assessment').click();await waitPage('progress');await saved();
  const currentWorkspace=fixture.online.tgmd.workspace(fixture.peer),updatedDraft=currentWorkspace.assessments.find(row=>row.id===draft.id),updatedRoster=currentWorkspace.rosters.find(row=>row.id===roster.id);
  check('draft adjusted after a roster edit starts with the current identity snapshot and no blocked original request',updatedDraft.status==='ongoing'&&updatedDraft.rosterVersion===updatedRoster.version&&updatedDraft.students[0].id===draft.students[0].id&&updatedDraft.students[0].name==='虚构甲名单修订'&&updatedDraft.students.every(row=>row.scores.every(score=>score===null))&&(await snapshot()).pending.length===0);
  check('roster changes do not rewrite a completed assessment historical snapshot',currentWorkspace.assessments.find(row=>row.id===assessmentId).status==='completed'&&currentWorkspace.assessments.find(row=>row.id===assessmentId).students[0].name==='虚构甲');
  await frame.getByTestId('online-back-list').click();await waitPage('home');await frame.getByTestId('online-back-list').click();await frame.getByTestId('pilot-create-local').waitFor();
  await writeFile(resolve(output,'tgmd-journey.json'),JSON.stringify({assessmentId,studentId,requests,serverRevision:server.revision,phoneWidths:[320,390,430],boundary:'Fictional desktop Chromium with actual Nuxt/Nitro/SQLite/IndexedDB. Not physical Android/iPhone or user acceptance.'},null,2));
  assert.ok(requests.some(row=>row.path==='/api/tgmd/commands'));
}
