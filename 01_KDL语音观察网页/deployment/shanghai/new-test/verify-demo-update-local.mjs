import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startPreview } from './start-preview.mjs';
import { updateDemoDirectory, demoStudentNames } from './update-demo-directory.mjs';

const app = fileURLToPath(new URL('../../../app/', import.meta.url));
const bundle = process.argv.find(arg => arg.startsWith('--bundle='))?.slice(9);
const existingImport = process.argv.includes('--existing-import');
assert.ok(bundle, 'explicit frozen bundle required');
const release = JSON.parse(await readFile(resolve(bundle,'application-release.json'),'utf8'));
const privateRoot = await mkdtemp(resolve(tmpdir(),'kdl-demo-update-private-'));
const state = resolve(tmpdir(),'kdl-shanghai-preview-'+randomUUID());
const certificate = JSON.parse(execFileSync('pwsh.exe',['-NoProfile','-File',resolve(app,'scripts/prepare-m023-certificate.ps1')],{encoding:'utf8',windowsHide:true,timeout:30000}).trim());
const certRoot = dirname(certificate.configPath);
const socket=createServer();await new Promise((done,reject)=>{socket.once('error',reject);socket.listen(0,'127.0.0.1',done);});const port=socket.address().port;await new Promise(done=>socket.close(done));
const origin='https://127.0.0.1:'+port;
const passwords=Object.fromEntries(['admin','android','iphone'].map(role=>[role,randomBytes(18).toString('base64url')]));
const seedPath=resolve(privateRoot,'seed.private.json'),configPath=resolve(privateRoot,'preview.private.json'),credentialsPath=resolve(privateRoot,'credentials.private.json'),journalPath=resolve(privateRoot,'update.private.json');
await writeFile(seedPath,JSON.stringify({schema:'kdl.shanghai-preview.seed.v1',passwords}),{mode:0o600});
await writeFile(credentialsPath,JSON.stringify({schema:'kdl.shanghai-preview.accounts.v1',origin,accounts:Object.fromEntries(Object.entries(passwords).map(([role,password])=>[role,{username:'preview-'+role,password}]))}),{mode:0o600});
await writeFile(configPath,JSON.stringify({schema:'kdl.shanghai-preview.config.v1',apiRoot:resolve(bundle,release.components.api.home,'releases',release.components.api.releaseId),frontendStage:resolve(bundle,release.components.frontend.home,release.components.frontend.directory),stateDirectory:state,certificatePath:resolve(certRoot,'server.crt'),keyPath:resolve(certRoot,'server.key'),seedPath,origin,port,localTest:true}),{mode:0o600});
const updaterConfigPath=resolve(privateRoot,'updater.private.json');
await writeFile(updaterConfigPath,JSON.stringify({schema:'kdl.preview-demo-update.config.v1',origin,expectedAdminId:'shanghai-preview-admin',bootstrapPath:resolve(state,'initialization.private.json'),credentialsPath,journalPath,localTest:true,caPath:resolve(certRoot,'root.crt')}),{mode:0o600});
let runtime,checks=0;const check=callback=>{callback();checks++;};
try{
  runtime=await startPreview(configPath);
  const bootstrap=JSON.parse(await readFile(resolve(state,'initialization.private.json'),'utf8'));
  const originalSessions={};for(const[role,password]of Object.entries(passwords))originalSessions[role]=await runtime.online.accounts.login({username:'preview-'+role,password});
  const originalClass=runtime.online.classDetails(bootstrap.accounts.admin,bootstrap.classId);
  const originalIds=originalClass.classroom.students.map(item=>item.id);
  const extraRoster=runtime.online.execute(bootstrap.accounts.admin,{operationId:randomUUID(),expectedRevision:runtime.online.workspace(bootstrap.accounts.admin).revision,command:'saveRoster',payload:{schoolName:'用户自建学校',className:'不得修改的名单',students:[{name:'保留原学生名',number:1}]}}).result;
  const command=(key,input)=>runtime.online.tgmd.execute(bootstrap.accounts.admin,{operationId:key,expectedRevision:runtime.online.tgmd.workspace(bootstrap.accounts.admin).revision,...input});
  const oldTgmdRosterId='tgmd-roster-'+randomUUID(),oldStudentId='tgmd-student-'+randomUUID();
  command(randomUUID(),{command:'saveRoster',payload:{roster:{id:oldTgmdRosterId,ownerId:bootstrap.accounts.admin,version:0,schoolName:'旧学校',className:'原测评班',students:[{id:oldStudentId,name:'原测评姓名',number:'001',sex:'unknown',birthDate:''}],archived:false}}});
  const oldAssessmentId='tgmd-assessment-'+randomUUID(),date=new Date().toISOString().slice(0,10);
  runtime.online.tgmd.executeCollaboration(bootstrap.accounts.admin,{operationId:randomUUID(),command:'createAssessment',payload:{assessmentId:oldAssessmentId,rosterId:oldTgmdRosterId,studentIds:[oldStudentId],name:'保留原测评',date}});
  const oldTgmdSnapshot=runtime.online.tgmd.collaborationWorkspace(bootstrap.accounts.admin).assessments.find(item=>item.id===oldAssessmentId);
  let importedRosterBefore, importedAssessmentBefore, importedPersonalBefore;
  if(existingImport){
    const sourceRoster=runtime.online.workspace(bootstrap.accounts.admin).rosters.find(item=>item.id===originalClass.classroom.rosterId);
    const importedId='tgmd-roster-'+randomUUID();
    command(randomUUID(),{command:'saveRoster',payload:{roster:{id:importedId,ownerId:bootstrap.accounts.admin,version:0,schoolName:sourceRoster.schoolName,className:sourceRoster.className,
      sourceRosterId:sourceRoster.id,sourceRosterVersion:sourceRoster.version,archived:false,
      students:sourceRoster.students.map((student,index)=>({...student,sex:index%2?'female':'male',birthDate:'2015-01-'+String(index+1).padStart(2,'0'),dominantHand:index%2?'左':'右',dominantFoot:'右'}))}}});
    importedRosterBefore=runtime.online.tgmd.workspace(bootstrap.accounts.admin).rosters.find(item=>item.id===importedId);
    const importedAssessmentId='tgmd-assessment-'+randomUUID(),studentId=sourceRoster.students[0].id;
    const collaborate=(cmd,payload)=>runtime.online.tgmd.executeCollaboration(bootstrap.accounts.admin,{operationId:randomUUID(),command:cmd,payload});
    collaborate('createAssessment',{assessmentId:importedAssessmentId,rosterId:importedId,studentIds:sourceRoster.students.map(item=>item.id),name:'原种子协作评分保留',date});
    collaborate('claimStudent',{assessmentId:importedAssessmentId,studentId,expectedAssignmentEpoch:0});
    collaborate('saveStudent',{assessmentId:importedAssessmentId,studentId,expectedVersion:0,assignmentEpoch:1,student:{scores:[1,0,...Array(98).fill(null)],attendance:'present',note:'原评分保留',cursor:{skill:0,trial:1}}});
    importedAssessmentBefore=runtime.online.tgmd.collaborationWorkspace(bootstrap.accounts.admin).assessments.find(item=>item.id===importedAssessmentId);
    const personalId='tgmd-assessment-'+randomUUID(),now=new Date().toISOString();
    command(randomUUID(),{command:'saveAssessment',payload:{assessment:{id:personalId,ownerId:bootstrap.accounts.admin,version:0,name:'原种子个人评分保留',date,
      rosterId:importedId,rosterVersion:importedRosterBefore.version,students:importedRosterBefore.students.map(student=>({...student,scores:[0,1,...Array(98).fill(null)],attendance:'present',note:'原个人评分保留',cursor:{skill:0,trial:0}})),
      status:'ongoing',archived:false,ruleVersion:'tgmd3-cn-record-20261019',createdAt:now,updatedAt:now}}});
    importedPersonalBefore=runtime.online.tgmd.workspace(bootstrap.accounts.admin).assessments.find(item=>item.id===personalId);
  }
  // The first rename commits but its successful response is deliberately lost.
  await assert.rejects(updateDemoDirectory(updaterConfigPath,{afterMutationResponse:key=>{if(key==='rename-admin')throw Error('SIMULATED_RESPONSE_LOST');}}),/SIMULATED_RESPONSE_LOST/);checks++;
  let journal=JSON.parse(await readFile(journalPath,'utf8'));
  check(()=>assert.equal(journal.steps['rename-admin'].confirmed,false));check(()=>assert.equal(journal.steps['rename-admin'].dispatched,true));
  const originalOperation=journal.steps['rename-admin'].input.operationId;
  const report=await updateDemoDirectory(updaterConfigPath);
  journal=JSON.parse(await readFile(journalPath,'utf8'));
  check(()=>assert.equal(journal.steps['rename-admin'].input.operationId,originalOperation));check(()=>assert.equal(journal.steps['rename-admin'].confirmed,true));
  check(()=>assert.equal(journal.completed,true));check(()=>assert.equal(runtime.online.accounts.list(bootstrap.accounts.admin).accounts.length,5));
  for(const [role,name]of Object.entries({admin:'杨尚吴',android:'李宏俊',iphone:'包于'})){
    check(()=>assert.equal(runtime.online.profile(bootstrap.accounts[role]).displayName,name));
    check(()=>assert.equal(runtime.online.accounts.authenticateSession(originalSessions[role].token),bootstrap.accounts[role]));
    const logged=await runtime.online.accounts.login({username:'preview-'+role,password:passwords[role]});check(()=>assert.equal(logged.memberId,bootstrap.accounts[role]));
  }
  for(const account of Object.values(journal.newAccounts)){
    const logged=await runtime.online.accounts.login({username:account.username,password:account.password});check(()=>assert.equal(runtime.online.profile(logged.memberId).role,'observer'));check(()=>assert.equal(runtime.online.profile(logged.memberId).displayName,account.displayName));
  }
  const newClass=runtime.online.classDetails(bootstrap.accounts.admin,report.newClassId).classroom;
  check(()=>assert.deepEqual(newClass.students.map(item=>item.id),originalIds));check(()=>assert.deepEqual(newClass.students.map(item=>item.name),[...demoStudentNames]));
  check(()=>assert.equal(newClass.assignments.filter(item=>item.memberId===bootstrap.accounts.android).length,5));check(()=>assert.equal(newClass.assignments.filter(item=>item.memberId===bootstrap.accounts.iphone).length,5));
  check(()=>assert.equal(newClass.members.length,3));
  check(()=>assert.deepEqual(runtime.online.classDetails(bootstrap.accounts.admin,bootstrap.classId).classroom,originalClass.classroom));
  check(()=>assert.deepEqual(runtime.online.workspace(bootstrap.accounts.admin).rosters.find(item=>item.id===extraRoster.id),extraRoster));
  check(()=>assert.deepEqual(runtime.online.tgmd.collaborationWorkspace(bootstrap.accounts.admin).assessments.find(item=>item.id===oldAssessmentId),oldTgmdSnapshot));
  const newAssessment=runtime.online.tgmd.collaborationWorkspace(bootstrap.accounts.admin).assessments.find(item=>item.id===report.tgmdAssessmentId);
  check(()=>assert.equal(newAssessment.teacherName,'杨尚吴'));check(()=>assert.equal(newAssessment.members.length,1));check(()=>assert.equal(newAssessment.members[0].displayName,'杨尚吴'));
  check(()=>assert.deepEqual(newAssessment.students.map(item=>item.name),[...demoStudentNames]));check(()=>assert.equal(newAssessment.students.flatMap(item=>item.scores).filter(item=>item!==null).length,0));
  if(existingImport){
    check(()=>assert.equal(report.reusedSeedTgmdRoster,true));
    const importedAfter=runtime.online.tgmd.workspace(bootstrap.accounts.admin).rosters.find(item=>item.id===importedRosterBefore.id);
    check(()=>assert.equal(importedAfter.version,importedRosterBefore.version+1));check(()=>assert.equal(importedAfter.sourceRosterVersion,importedRosterBefore.sourceRosterVersion));
    check(()=>assert.deepEqual(importedAfter.students.map(({name,...rest})=>rest),importedRosterBefore.students.map(({name,...rest})=>rest)));
    check(()=>assert.deepEqual(importedAfter.students.map(item=>item.name),[...demoStudentNames]));
    check(()=>assert.deepEqual(runtime.online.tgmd.collaborationWorkspace(bootstrap.accounts.admin).assessments.find(item=>item.id===importedAssessmentBefore.id),importedAssessmentBefore));
    check(()=>assert.deepEqual(runtime.online.tgmd.workspace(bootstrap.accounts.admin).assessments.find(item=>item.id===importedPersonalBefore.id),importedPersonalBefore));
  }
  const beforeRepeat={accounts:runtime.online.accounts.list(bootstrap.accounts.admin),workspace:runtime.online.workspace(bootstrap.accounts.admin),tgmd:runtime.online.tgmd.workspace(bootstrap.accounts.admin),collaboration:runtime.online.tgmd.collaborationWorkspace(bootstrap.accounts.admin)};
  const second=await updateDemoDirectory(updaterConfigPath);check(()=>assert.deepEqual(second,report));
  check(()=>assert.deepEqual({accounts:runtime.online.accounts.list(bootstrap.accounts.admin),workspace:runtime.online.workspace(bootstrap.accounts.admin),tgmd:runtime.online.tgmd.workspace(bootstrap.accounts.admin),collaboration:runtime.online.tgmd.collaborationWorkspace(bootstrap.accounts.admin)},beforeRepeat));
  check(()=>assert.equal(runtime.status().providerGuardInvocations,0));
  const unknownJournal=structuredClone(journal),uncertainStep=unknownJournal.steps['rename-admin'];
  uncertainStep.confirmed=false;uncertainStep.dispatched=true;uncertainStep.input.operationId=randomUUID();delete uncertainStep.response;
  const canonical=value=>JSON.stringify(value,(_key,item)=>item&&typeof item==='object'&&!Array.isArray(item)?Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])):item);
  uncertainStep.signature=createHash('sha256').update(canonical(uncertainStep.input)).digest('hex');unknownJournal.completed=false;
  const unknownJournalPath=resolve(privateRoot,'unknown-update.private.json'),unknownConfigPath=resolve(privateRoot,'unknown-config.private.json');
  await writeFile(unknownJournalPath,JSON.stringify(unknownJournal),{mode:0o600});
  await writeFile(unknownConfigPath,JSON.stringify({...JSON.parse(await readFile(updaterConfigPath,'utf8')),journalPath:unknownJournalPath}),{mode:0o600});
  await assert.rejects(updateDemoDirectory(unknownConfigPath),/DEMO_OLD_REQUEST_STILL_UNKNOWN/);checks++;
  check(()=>assert.deepEqual({accounts:runtime.online.accounts.list(bootstrap.accounts.admin),workspace:runtime.online.workspace(bootstrap.accounts.admin),tgmd:runtime.online.tgmd.workspace(bootstrap.accounts.admin),collaboration:runtime.online.tgmd.collaborationWorkspace(bootstrap.accounts.admin)},beforeRepeat));
  const oldDomain=resolve(privateRoot,'old-domain.private.json');await writeFile(oldDomain,JSON.stringify({...JSON.parse(await readFile(updaterConfigPath,'utf8')),origin:'https://kdl-observe.cn'}),{mode:0o600});
  await assert.rejects(updateDemoDirectory(oldDomain),/DEMO_PREVIEW_ORIGIN_REQUIRED/);checks++;
  if(existingImport){
    const current=runtime.online.tgmd.workspace(bootstrap.accounts.admin).rosters.find(item=>item.id===importedRosterBefore.id);
    command(randomUUID(),{command:'saveRoster',payload:{roster:{...current,students:current.students.map((student,index)=>index?student:{...student,name:'用户自己修改的姓名'})}}});
    const beforeRejected={workspace:runtime.online.workspace(bootstrap.accounts.admin),accounts:runtime.online.accounts.list(bootstrap.accounts.admin),tgmd:runtime.online.tgmd.workspace(bootstrap.accounts.admin),collaboration:runtime.online.tgmd.collaborationWorkspace(bootstrap.accounts.admin)};
    const badSourceConfig=resolve(privateRoot,'user-edited-source.private.json'),badJournal=resolve(privateRoot,'not-created-journal.private.json');
    await writeFile(badSourceConfig,JSON.stringify({...JSON.parse(await readFile(updaterConfigPath,'utf8')),journalPath:badJournal}),{mode:0o600});
    await assert.rejects(updateDemoDirectory(badSourceConfig),/DEMO_EXISTING_TGMD_ROSTER_CHANGED/);checks++;
    await assert.rejects(readFile(badJournal),{code:'ENOENT'});checks++;
    check(()=>assert.deepEqual({workspace:runtime.online.workspace(bootstrap.accounts.admin),accounts:runtime.online.accounts.list(bootstrap.accounts.admin),tgmd:runtime.online.tgmd.workspace(bootstrap.accounts.admin),collaboration:runtime.online.tgmd.collaborationWorkspace(bootstrap.accounts.admin)},beforeRejected));
  }
  const evidence={schema:'kdl.preview-demo-update.verification.v1',passed:true,checks,realProviderCalls:0,originalAccountIdsPasswordsAndSessionsPreserved:true,oldClassAndAssessmentPreserved:true,userCreatedRosterPreserved:true,studentIdsPreserved:true,duplicateInvocationMadeNoBusinessChanges:true,lostReceiptReconciledUsingOriginalOperation:true,unknownReceiptNotResubmitted:true,oldProductionOriginRejected:true,
    existingSeedImport:existingImport,...(existingImport?{existingTgmdRosterIdsAndDemographicsPreserved:true,originalImportVersionPreserved:true,scoredPersonalAndCollaborationSnapshotsPreserved:true,userEditedTgmdSourceRejectedBeforeJournalOrWrites:true}:{})};
  await writeFile(new URL(existingImport?'./demo-update-existing-source-verification.json':'./demo-update-local-verification.json',import.meta.url),JSON.stringify(evidence,null,2)+'\n');console.log(JSON.stringify(evidence));
}finally{await runtime?.stop();}
