import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {analyzeStudent} from '../frontend-pilot/src/tgmd/analysis.ts';

/** Seed isolated fictional scores through the real store, then edit the roster
 * through Nuxt and observe both users' reports without reloading the recipient. */
export async function runTgmdRosterSyncChecks({frame,adminFrame,output,check,fixture}){
  const actor=fixture.peer,peer=fixture.account,api=fixture.online.tgmd,clone=value=>structuredClone(value);
  const run=(command,payload)=>api.execute(actor,{operationId:randomUUID(),expectedRevision:api.workspace(actor).revision,command,payload}).workspace;
  const shared=(by,command,payload)=>api.executeCollaboration(by,{operationId:randomUUID(),command,payload}).workspace;
  const roster=run('saveRoster',{roster:{id:'tgmd-roster-'+randomUUID(),ownerId:actor,version:0,schoolName:'同步验证虚构学校',className:'资料同步虚构班',archived:false,
    students:[1,2].map(i=>({id:'tgmd-student-'+randomUUID(),name:'同步虚构学生'+i,number:String(i),sex:'male',birthDate:'2020-01-01'}))}}).rosters.at(-1);
  const students=roster.students.map((p,i)=>({...p,scores:Array.from({length:100},(_,j)=>j===1?null:j%3===0?0:1),missing:{'1':'missed-observation'},attendance:i?'absent':'present',note:'保留的虚构备注',cursor:{skill:4,trial:1}}));
  const person=students[0],date='2026-05-06';
  const personal=run('saveAssessment',{assessment:{id:'tgmd-assessment-'+randomUUID(),ownerId:actor,version:0,name:'进行中资料同步验证',date,rosterId:roster.id,rosterVersion:1,students,status:'ongoing',archived:false,ruleVersion:'tgmd3-cn-record-20261019',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()}}).assessments.at(-1);
  const completed=run('saveAssessment',{assessment:{...clone(personal),id:'tgmd-assessment-'+randomUUID(),version:0,name:'已完成资料同步验证',status:'completed'}}).assessments.at(-1);
  const collaboration=shared(actor,'createAssessment',{assessmentId:'tgmd-assessment-'+randomUUID(),rosterId:roster.id,studentIds:students.map(p=>p.id),name:'协作资料同步验证',date}).assessments.at(-1);
  shared(actor,'invite',{assessmentId:collaboration.id,toMemberId:peer});const invite=api.collaborationWorkspace(peer).invitations.find(row=>row.assessmentId===collaboration.id);shared(peer,'respondInvitation',{invitationId:invite.id,action:'accept'});
  for(const p of students){shared(peer,'claimStudent',{assessmentId:collaboration.id,studentId:p.id,expectedAssignmentEpoch:0});shared(peer,'saveStudent',{assessmentId:collaboration.id,studentId:p.id,expectedVersion:0,assignmentEpoch:1,student:{scores:p.scores,missing:p.missing,attendance:p.attendance,note:p.note,cursor:p.cursor}});}
  const beforeShared=clone(api.collaborationWorkspace(actor).assessments.find(a=>a.id===collaboration.id));
  async function home(subject){for(let i=0;i<7;i++){
    await subject.locator('[data-testid="tgmd-page"], [data-testid="pilot-tgmd"]').first().waitFor({state:'visible'});
    const root=subject.getByTestId('tgmd-page');
    if(!await root.isVisible().catch(()=>false)){await subject.getByTestId('pilot-tgmd').click();await root.waitFor();}
    const kind=await root.getAttribute('data-page');if(kind==='home')return;
    const detail=subject.getByTestId('tgmd-roster-detail'),inDetail=kind==='rosters'&&await detail.isVisible();
    await subject.getByTestId('online-back-list').click();
    // Wait for the current return transition before issuing another back action.
    if(inDetail)await detail.waitFor({state:'detached'});
    else await subject.waitForFunction(previous=>{const page=document.querySelector('[data-testid="tgmd-page"]');return !!page&&page.getAttribute('data-page')!==previous;},kind);
  }throw Error('TGMD home unavailable');}
  await frame.page().reload();await frame.getByTestId('tgmd-page').waitFor();await home(frame);
  await adminFrame.page().reload();await adminFrame.getByTestId('tgmd-page').waitFor();await home(adminFrame);await adminFrame.getByTestId('tgmd-collaboration-tab').click();await adminFrame.getByTestId('tgmd-collab-open-'+collaboration.id).click();await adminFrame.getByTestId('tgmd-collab-report').click();await adminFrame.getByTestId('tgmd-report-select').selectOption(person.id);
  await adminFrame.getByTestId('tgmd-export-png').click();await adminFrame.getByTestId('tgmd-report-png-preview').waitFor();
  const before=analyzeStudent(person,date);
  await frame.getByTestId('tgmd-rosters').click();await frame.locator('.tgmd-card').filter({has:frame.getByText(roster.className,{exact:true})}).getByRole('button',{name:'查看学生',exact:true}).click();
  await frame.getByTestId('tgmd-roster-students').locator('[data-student-id="'+person.id+'"]').getByRole('button').click();await frame.getByTestId('tgmd-person-editor').waitFor();
  await frame.getByTestId('tgmd-person-name').fill('资料已同步的虚构学生');await frame.getByTestId('tgmd-person-number').fill('011');await frame.getByTestId('tgmd-person-sex').selectOption('female');await frame.getByTestId('tgmd-person-birth-date').fill('2018-05-07');await frame.getByTestId('tgmd-person-save').click();await frame.getByTestId('tgmd-person-editor').waitFor({state:'detached'});
  // Existing collaboration polling refreshes the other teacher's live report.
  await adminFrame.waitForFunction(()=>document.querySelector('[data-testid="tgmd-report-select"] option:checked')?.textContent.includes('资料已同步的虚构学生'),null,{timeout:20000});
  const current=api.workspace(actor),after=current.assessments.find(a=>a.id===personal.id),afterShared=api.collaborationWorkspace(actor).assessments.find(a=>a.id===collaboration.id),result=analyzeStudent(after.students[0],date);
  check('single-student roster edit reaches ongoing personal and another teacher collaborative assessment',after.students[0].number==='011'&&afterShared.students[0].name==='资料已同步的虚构学生'&&afterShared.students[0].birthDate==='2018-05-07');
  check('ongoing sync preserves every score, absence, note, missing reason, cursor and participant',JSON.stringify(after.students.map(p=>({id:p.id,scores:p.scores,missing:p.missing,attendance:p.attendance,note:p.note,cursor:p.cursor})))===JSON.stringify(personal.students.map(p=>({id:p.id,scores:p.scores,missing:p.missing,attendance:p.attendance,note:p.note,cursor:p.cursor})))&&JSON.stringify(afterShared.assignments)===JSON.stringify(beforeShared.assignments)&&JSON.stringify(afterShared.studentAuthors)===JSON.stringify(beforeShared.studentAuthors));
  check('completed personal results remain byte-for-byte unchanged by roster editing',JSON.stringify(current.assessments.find(a=>a.id===completed.id))===JSON.stringify(completed));
  const metrics=await adminFrame.getByTestId('tgmd-norm-results').evaluate(node=>Object.fromEntries([...node.children].map(row=>[row.querySelector('dt').textContent,row.querySelector('dd').textContent])));
  check('live standard scores and development quotient recalculate using original test date',result.age===7&&result.rawTotal.value===before.rawTotal.value&&result.dq.value!==before.dq.value&&metrics['移动标准分']===String(result.locomotor.standard.value)&&metrics['操控标准分']===String(result.ball.standard.value)&&metrics['发展商数']===String(result.dq.value));
  check('the other teacher A4 preview marks its previous profile snapshot stale',await adminFrame.getByText('测评资料或评分已更新，请重新生成报告。',{exact:true}).isVisible());
  await adminFrame.getByTestId('tgmd-export-png').click();await adminFrame.getByTestId('tgmd-report-png-preview').waitFor();
  check('regenerated collaborative A4 report contains the new version',await adminFrame.getByTestId('tgmd-a4-preview').getByRole('heading').textContent().then(s=>s.includes('v'+afterShared.version)));
  await adminFrame.page().screenshot({path:resolve(output,'tgmd-roster-sync-collaborative-report.png')});
  await home(frame);await frame.getByTestId('tgmd-personal-tab').click();await frame.getByTestId('tgmd-assessment-'+personal.id).getByRole('button',{name:'报告',exact:true}).click();await frame.getByTestId('tgmd-report-select').selectOption(person.id);
  check('personal report immediately displays the corrected participant',await frame.getByTestId('tgmd-report-select').locator('option:checked').textContent().then(s=>s.includes('011 · 资料已同步的虚构学生')));
  await frame.page().reload();await frame.getByTestId('tgmd-report-select').waitFor();
  check('reloading the personal report preserves synchronized demographics and scoring',await frame.getByTestId('tgmd-report-select').locator('option:checked').textContent().then(s=>s.includes('资料已同步的虚构学生'))&&JSON.stringify(api.workspace(actor).assessments.find(a=>a.id===personal.id).students)===JSON.stringify(after.students));
  await frame.page().screenshot({path:resolve(output,'tgmd-roster-sync-personal-report.png')});
  await writeFile(resolve(output,'tgmd-roster-sync.json'),JSON.stringify({personal:after.id,collaboration:afterShared.id,beforeDQ:before.dq.value,afterDQ:result.dq.value,age:result.age,date,completedUnchanged:true,originalRaw:before.rawTotal.value,raw:result.rawTotal.value,boundary:'Isolated fictional Nuxt/Nitro/SQLite/IndexedDB; not deployment, physical phones or user acceptance.'},null,2));
}
