import {writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';

/** Post-import editing and participant selection on the actual Nuxt fixture. */
export async function runTgmdRosterManagementChecks({frame,output,check,snapshot,saved,phoneViewport,restorePreview,roster}){
  const page=frame.page(),detail=frame.getByTestId('tgmd-roster-detail'),list=frame.getByTestId('tgmd-roster-students');
  const current=async()=>(await snapshot()).workspaces[0].workspace.rosters.find(row=>row.id===roster.id);
  const row=id=>list.locator('[data-student-id="'+id+'"]');
  await detail.waitFor();
  check('paste import immediately opens the saved class for correction',await row(roster.students[1].id).isVisible());
  await frame.getByTestId('tgmd-roster-incomplete').click();
  check('missing-profile filter identifies both incomplete imported students',await list.locator('.tgmd-person-row').count()===2&&await list.getByText('缺性别 · 缺生日',{exact:true}).count()===2);
  await frame.getByTestId('tgmd-student-search').fill('022');await row(roster.students[1].id).getByRole('button').click();
  const editor=frame.getByTestId('tgmd-person-editor');await editor.waitFor();
  check('editing the filtered row opens that student directly',await frame.getByTestId('tgmd-person-number').inputValue()==='022'&&await frame.getByTestId('tgmd-person-name').inputValue()===roster.students[1].name&&await frame.getByTestId('tgmd-roster-editor').count()===0);
  for(const width of [320,390,430]){
    await phoneViewport(width);await frame.locator('[role="dialog"][data-motion-state="open"]').waitFor();
    const fit=await editor.evaluate(node=>{const dialog=node.closest('[role="dialog"]'),r=dialog.getBoundingClientRect(),footer=node.querySelector('.tgmd-person-actions').getBoundingClientRect(),fields=[...node.querySelectorAll('input,select')].map(n=>({height:n.getBoundingClientRect().height,font:parseFloat(getComputedStyle(n).fontSize)})),scroll=node.querySelector('.tgmd-person-fields');return{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:innerWidth,height:innerHeight,footerBottom:footer.bottom,fields,overflow:scroll.scrollWidth-scroll.clientWidth};});
    check('single-student form has readable fields and reachable save at '+width,fit.left>=-1&&fit.right<=fit.width+1&&fit.top>=-1&&fit.bottom<=fit.height+1&&fit.footerBottom<=fit.bottom+1&&fit.overflow<=1&&fit.fields.every(f=>f.height>=44&&f.font>=16));
    await writeFile(resolve(output,`tgmd-person-layout-${width}.json`),JSON.stringify(fit,null,2));await page.screenshot({path:resolve(output,`tgmd-person-editor-${width}.png`)});
  }
  await restorePreview();await frame.getByTestId('tgmd-person-name').fill('未保存的修改');await page.keyboard.press('Escape');
  check('dirty student edit is retained when dismissed accidentally',await editor.isVisible()&&await frame.getByTestId('tgmd-person-error').isVisible()&&(await current()).students[1].name===roster.students[1].name);
  await frame.getByTestId('tgmd-person-cancel').click();await editor.waitFor({state:'detached'});
  check('explicit cancellation leaves the saved roster unchanged',JSON.stringify(await current())===JSON.stringify(roster)&&await frame.getByTestId('tgmd-student-search').inputValue()==='022');
  await row(roster.students[1].id).getByRole('button').click();await editor.waitFor();
  await frame.getByTestId('tgmd-person-number').fill('021');await frame.getByTestId('tgmd-person-save').click();
  await frame.getByTestId('tgmd-person-error').getByText(/已被使用/).waitFor();
  check('duplicate number is rejected before writing the class',JSON.stringify(await current())===JSON.stringify(roster)&&(await snapshot()).pending.length===0);
  await frame.getByTestId('tgmd-person-number').fill('022');await frame.getByTestId('tgmd-person-name').fill(roster.students[0].name);await frame.getByTestId('tgmd-person-sex').selectOption('female');await frame.getByTestId('tgmd-person-birth-date').fill('2018-05-06');await frame.getByTestId('tgmd-person-save').click();await editor.waitFor({state:'detached'});await saved();
  const changed=await current();
  check('single-person save preserves same-name classmates and stable identities',changed.students.length===2&&JSON.stringify(changed.students[0])===JSON.stringify(roster.students[0])&&changed.students[1].id===roster.students[1].id&&changed.students[1].number==='022'&&changed.students[1].name===roster.students[0].name&&changed.students[1].sex==='female'&&changed.students[1].birthDate==='2018-05-06');
  check('save returns to the original query and missing-profile filter',await frame.getByTestId('tgmd-student-search').inputValue()==='022'&&await frame.getByTestId('tgmd-roster-incomplete').getAttribute('aria-pressed')==='true'&&await list.locator('.tgmd-person-row').count()===0);
  await frame.getByTestId('tgmd-student-search').fill('');
  check('completed student leaves missing-profile list while unfinished peer remains',await list.locator('.tgmd-person-row').count()===1&&await row(roster.students[0].id).isVisible());
  await frame.getByTestId('tgmd-roster-add-person').click();await frame.getByTestId('tgmd-person-name').fill('补录虚构同学');await frame.getByTestId('tgmd-person-save').click();await editor.waitFor({state:'detached'});await saved();
  const added=(await current()).students.find(person=>person.name==='补录虚构同学');
  check('add student from class details preserves prior records and assigns a free string number',added?.number==='001'&&added.sex==='unknown'&&added.birthDate===''&&(await current()).students.slice(0,2).every((person,i)=>JSON.stringify(person)===JSON.stringify(changed.students[i])));
  await frame.getByTestId('tgmd-roster-all').click();await page.screenshot({path:resolve(output,'tgmd-post-import-class-390.png')});
  await frame.getByRole('button',{name:'用本班测评',exact:true}).click();await frame.getByTestId('tgmd-choose-students').click();
  const selector=frame.getByTestId('tgmd-student-selector'),checked=()=>selector.locator('.tgmd-student-choice input[type="checkbox"]:checked,.tgmd-student-choice [role="checkbox"][aria-checked="true"]');
  await selector.waitFor();check('participant selector starts with all three stable identities selected',await checked().count()===3);
  await frame.getByTestId('tgmd-select-search').fill('022');await frame.getByTestId('tgmd-select-visible').click();await frame.getByTestId('tgmd-select-search').fill('');
  check('clearing a filtered result preserves selections hidden by the search',await checked().count()===2&&await selector.locator('[data-student-id="'+roster.students[0].id+'"] input').isChecked()&&!await selector.locator('[data-student-id="'+roster.students[1].id+'"] input').isChecked());
  await frame.getByTestId('tgmd-select-picked').click();
  check('selected-only review shows exactly the remaining chosen students',await selector.locator('.tgmd-student-choice').count()===2&&await selector.locator('[data-student-id="'+roster.students[1].id+'"]').count()===0);
  await frame.getByTestId('tgmd-select-cancel').click();await selector.waitFor({state:'detached'});
  check('canceling selection retains the previous three-person preparation',await frame.getByTestId('tgmd-selected-count').textContent()==='已选 3 / 3 人');
  await frame.getByTestId('tgmd-choose-students').click();await selector.waitFor();await frame.getByTestId('tgmd-select-search').fill('不存在的学生');
  check('no-match search disables bulk selection without losing choices',await frame.getByTestId('tgmd-select-visible').isDisabled()&&(await frame.getByTestId('tgmd-select-confirm').textContent()).includes('3 人'));
  await frame.getByTestId('tgmd-select-search').fill('022');await frame.getByTestId('tgmd-select-visible').click();await frame.getByTestId('tgmd-select-search').fill('');
  for(const width of [320,390,430]){
    await phoneViewport(width);await frame.locator('[role="dialog"][data-motion-state="open"]').waitFor();
    const fit=await selector.evaluate(node=>{const r=node.closest('[role="dialog"]').getBoundingClientRect(),footer=node.querySelector('.tgmd-selector-actions').getBoundingClientRect(),list=node.querySelector('.tgmd-selector-list');return{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:innerWidth,height:innerHeight,footerBottom:footer.bottom,overflow:list.scrollWidth-list.clientWidth};});
    check('participant search and confirmation remain within the phone at '+width,fit.left>=-1&&fit.right<=fit.width+1&&fit.top>=-1&&fit.bottom<=fit.height+1&&fit.footerBottom<=fit.bottom+1&&fit.overflow<=1);
    await page.screenshot({path:resolve(output,`tgmd-student-selector-${width}.png`)});
  }
  await restorePreview();await frame.getByTestId('tgmd-select-confirm').click();await selector.waitFor({state:'detached'});
  check('confirm applies only the chosen participant set without editing the class',await frame.getByTestId('tgmd-selected-count').textContent()==='已选 2 / 3 人'&&(await current()).students.length===3);
  await frame.getByTestId('tgmd-assessment-name').fill('名单选人虚构核对');await frame.getByTestId('tgmd-assessment-date').fill('2026-10-24');await frame.getByRole('button',{name:'保存准备',exact:true}).click();await frame.locator('[data-testid="tgmd-page"][data-page="progress"]').waitFor();await saved();
  const assessment=(await snapshot()).workspaces[0].workspace.assessments.find(row=>row.name==='名单选人虚构核对');
  check('saved assessment contains exactly the confirmed identities',assessment?.students.length===2&&assessment.students.some(person=>person.id===roster.students[0].id)&&assessment.students.some(person=>person.id===added.id)&&!assessment.students.some(person=>person.id===roster.students[1].id));
  await page.reload();await frame.getByTestId('tgmd-page').waitFor();await saved();
  check('roster correction and participant snapshot survive reload',JSON.stringify((await current()).students)===JSON.stringify([...changed.students,added])&&(await snapshot()).workspaces[0].workspace.assessments.find(row=>row.id===assessment.id).students.length===2);
  await frame.getByTestId('online-back-list').click();await frame.getByTestId('tgmd-rosters').click();await frame.getByTestId('tgmd-roster-'+roster.id).getByRole('button',{name:'查看学生',exact:true}).click();await detail.waitFor();
}
