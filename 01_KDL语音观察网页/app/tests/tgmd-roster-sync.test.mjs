import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {openMembers,changeMember} from '../backend/m025-members.mjs';
import {openOnlineClassroomStore} from '../backend/core/online-classroom-store.mjs';
import {decodeTgmdStoredJson} from '../backend/core/tgmd-store.mjs';
import {analyzeStudent} from '../frontend-pilot/src/tgmd/analysis.ts';
import {standardScore,composite} from '../frontend-pilot/src/tgmd/norms.ts';
import {tgmdReportData} from '../frontend-pilot/src/tgmd/export.ts';

const clone=value=>structuredClone(value);
function fixture(t){
  const directory=mkdtempSync(join(tmpdir(),'kdl-tgmd-roster-sync-fictional-'));
  for(const id of ['alice','bob'])changeMember(directory,'create',id);
  const members=openMembers(directory),stores=[];
  const open=()=>{const store=openOnlineClassroomStore({directory,members,now:()=>Date.parse('2026-10-24T02:00:00Z')});stores.push(store);return store;},store=open();
  t.after(()=>{for(const s of stores)s.close();});
  const personal=()=>store.tgmd.workspace('alice');
  const envelope=(command,payload)=>({operationId:randomUUID(),expectedRevision:personal().revision,command,payload});
  const run=(command,payload)=>store.tgmd.execute('alice',envelope(command,payload)).workspace;
  const collab=(actor,command,payload)=>store.tgmd.executeCollaboration(actor,{operationId:randomUUID(),command,payload}).workspace;
  const shared=id=>store.tgmd.collaborationWorkspace('alice').assessments.find(a=>a.id===id);
  const roster=run('saveRoster',{roster:{id:'tgmd-roster-'+randomUUID(),ownerId:'alice',version:0,schoolName:'虚构学校',className:'虚构班',archived:false,
    students:[1,2].map(n=>({id:'tgmd-student-'+randomUUID(),name:'同名虚构学生',number:String(n),sex:'male',birthDate:'2020-01-01',dominantHand:'右'}))}}).rosters[0];
  function assessment(status='ongoing',date='2026-05-06'){
    return run('saveAssessment',{assessment:{id:'tgmd-assessment-'+randomUUID(),ownerId:'alice',version:0,name:'虚构资料同步',date,rosterId:roster.id,rosterVersion:1,
      students:roster.students.map((p,n)=>({...p,scores:status==='draft'?Array(100).fill(null):Array.from({length:100},(_,i)=>i===1?null:i%3===0?0:1),
        ...(status==='draft'?{}:{missing:{'1':'missed-observation'}}),attendance:n?'absent':'present',note:'原测评备注',cursor:{skill:5,trial:1}})),status,archived:false,
      ruleVersion:'tgmd3-cn-record-20261019',createdAt:'2026-05-06T00:00:00.000Z',updatedAt:'2026-05-06T00:00:00.000Z'}}).assessments.at(-1);
  }
  const createShared=(date='2026-05-06')=>collab('alice','createAssessment',{assessmentId:'tgmd-assessment-'+randomUUID(),rosterId:roster.id,studentIds:roster.students.map(p=>p.id),name:'虚构协作',date}).assessments.at(-1);
  const update=change=>{const next=clone(personal().rosters[0]);change(next);return run('saveRoster',{roster:next,syncOngoing:true});};
  return {store,open,personal,envelope,run,collab,shared,roster,assessment,createShared,update};
}

test('roster corrections update only ongoing participants by ID and recalculate norms at the original test date',t=>{
  const f=fixture(t),active=f.assessment(),completed=f.assessment('completed'),draft=f.assessment('draft'),before=analyzeStudent(active.students[0],active.date);
  const oldReceipt=f.envelope('saveRoster',{roster:clone(f.personal().rosters[0]),syncOngoing:true});
  Object.assign(oldReceipt.payload.roster.students[0],{name:'更正后的虚构姓名',number:'010',sex:'female',birthDate:'2020-06-01'});
  oldReceipt.payload.roster.students.splice(1,1,{id:'tgmd-student-'+randomUUID(),name:'新加入',number:'003',sex:'unknown',birthDate:''});
  const response=f.store.tgmd.execute('alice',oldReceipt),after=response.workspace.assessments.find(a=>a.id===active.id);
  assert.deepEqual(after.students[0],{...active.students[0],name:'更正后的虚构姓名',number:'010',sex:'female',birthDate:'2020-06-01'});
  assert.deepEqual(after.students[1],active.students[1]);assert.deepEqual(after.students.map(p=>p.id),active.students.map(p=>p.id));
  assert.equal(after.version,active.version+1);assert.equal(after.rosterVersion,active.rosterVersion);assert.equal(after.date,active.date);
  assert.deepEqual(response.workspace.assessments.find(a=>a.id===completed.id),completed);assert.deepEqual(response.workspace.assessments.find(a=>a.id===draft.id),draft);
  const result=analyzeStudent(after.students[0],after.date);
  assert.equal(result.rawTotal.value,before.rawTotal.value);assert.equal(result.age,5);
  assert.equal(result.locomotor.standard.value,standardScore(result.locomotor.raw.value,'female',5,'locomotor').value);
  assert.equal(result.ball.standard.value,standardScore(result.ball.raw.value,'female',5,'ball').value);
  assert.equal(result.dq.value,composite(result.locomotor.standard.value+result.ball.standard.value).dq.value);
  assert.notEqual(result.dq.value,before.dq.value);assert.notDeepEqual(tgmdReportData(after,after.students[0].id),tgmdReportData(active,active.students[0].id));
  assert.deepEqual(f.store.tgmd.execute('alice',oldReceipt),response);assert.deepEqual(f.store.tgmd.reconcile('alice',oldReceipt).workspace,response.workspace);
  assert.deepEqual(f.open().tgmd.workspace('alice'),response.workspace);
  const db=new DatabaseSync(f.store.path,{readOnly:true});try{const row=db.prepare("SELECT snapshot FROM tgmd_history WHERE entity_type='assessment' AND entity_id=? AND version=?").get(active.id,active.version);assert.deepEqual(decodeTgmdStoredJson(row.snapshot),active);}finally{db.close();}
  const noChange=f.update(()=>{});assert.deepEqual(noChange.assessments,response.workspace.assessments);
  const rescored=clone(after);rescored.students[0].scores[0]=1;assert.equal(f.run('saveAssessment',{assessment:rescored}).assessments[0].students[0].scores[0],1);
});

test('collaborative roster sync preserves handoffs and accepts original offline score commands without overwriting profiles',t=>{
  const f=fixture(t),a=f.createShared(),completed=f.createShared(),one=a.students[0].id,two=a.students[1].id;
  f.collab('alice','setStatus',{assessmentId:completed.id,status:'completed',expectedVersion:completed.version});const frozen=f.shared(completed.id);
  f.collab('alice','invite',{assessmentId:a.id,toMemberId:'bob'});const inv=f.store.tgmd.collaborationWorkspace('bob').invitations[0];f.collab('bob','respondInvitation',{invitationId:inv.id,action:'accept'});
  for(const studentId of [one,two])f.collab('bob','claimStudent',{assessmentId:a.id,studentId,expectedAssignmentEpoch:0});
  f.collab('bob','sendHandoff',{assessmentId:a.id,studentId:two,toMemberId:'alice',expectedVersion:0,assignmentEpoch:1});
  const before=f.shared(a.id),patch={scores:Array.from({length:100},(_,i)=>i===1?null:i%2),attendance:'unable',note:'断网时的备注',cursor:{skill:7,trial:1},missing:{'1':'missed-observation'}};
  const body={operationId:randomUUID(),command:'saveStudent',payload:{assessmentId:a.id,studentId:one,expectedVersion:0,assignmentEpoch:1,student:patch}};
  const second=clone(body);second.operationId=randomUUID();second.payload.expectedVersion=1;second.payload.student.note='第二次离线修改';second.payload.student.scores[0]=1;
  f.update(r=>{Object.assign(r.students[0],{sex:'female',birthDate:'2018-10-01',number:'011',name:'同步后的同名学生'});r.students[1].name='待交接学生更名';});
  const after=f.shared(a.id);
  assert.deepEqual(after.assignments,before.assignments);assert.deepEqual(after.handoffs,before.handoffs);assert.deepEqual(after.studentAuthors,before.studentAuthors);assert.deepEqual(after.studentVersions,before.studentVersions);
  assert.deepEqual(after.students[0],{...before.students[0],sex:'female',birthDate:'2018-10-01',number:'011',name:'同步后的同名学生'});
  assert.deepEqual(after.rosterProfileVersions,{[one]:1,[two]:1});assert.deepEqual(f.shared(completed.id),frozen);
  const stale={assessmentId:a.id,studentId:one,expectedVersion:0,assignmentEpoch:1,profile:{sex:'male',birthDate:'2020-01-01'},syncRoster:true};
  assert.throws(()=>f.collab('bob','saveStudentProfile',stale),e=>e.code==='TGMD_CONFLICT');
  f.store.tgmd.executeCollaboration('bob',body);f.store.tgmd.executeCollaboration('bob',second);const saved=f.shared(a.id);
  assert.deepEqual(saved.students[0],{...after.students[0],...second.payload.student});assert.equal(saved.studentVersions[one],2);assert.deepEqual(saved.studentAuthors[one],['bob']);
  f.store.tgmd.executeCollaboration('bob',body);assert.deepEqual(f.shared(a.id),saved);assert.equal(f.store.tgmd.reconcileCollaboration('bob',body).status,'confirmed');
  f.collab('bob','saveStudentProfile',{...stale,expectedVersion:2,expectedRosterProfileVersion:1,profile:{sex:'female',birthDate:'2018-09-01'}});
  assert.deepEqual(f.shared(a.id).students[0].scores,saved.students[0].scores);
  f.collab('alice','respondHandoff',{assessmentId:a.id,handoffId:before.handoffs[0].id,action:'accept'});assert.equal(f.shared(a.id).assignments[two].memberId,'alice');
  assert.deepEqual(f.open().tgmd.collaborationWorkspace('bob'),f.store.tgmd.collaborationWorkspace('bob'));
});

test('a conflicting collaborative birthday rolls back roster, personal propagation, histories and receipts together',t=>{
  const f=fixture(t);f.assessment('ongoing','2026-06-01');f.createShared('2026-04-01');
  const before=f.personal(),sharedBefore=f.store.tgmd.collaborationWorkspace('alice'),body=f.envelope('saveRoster',{roster:clone(f.personal().rosters[0]),syncOngoing:true});body.payload.roster.students[0].birthDate='2026-05-01';
  assert.throws(()=>f.store.tgmd.execute('alice',body),e=>e.code==='TGMD_ROSTER_BIRTH_DATE');
  assert.deepEqual(f.personal(),before);assert.deepEqual(f.store.tgmd.collaborationWorkspace('alice'),sharedBefore);assert.equal(f.store.tgmd.reconcile('alice',body).status,'unknown');
  body.payload.roster.students[0].birthDate='2020-05-01';f.store.tgmd.execute('alice',body);
  assert.equal(f.personal().assessments[0].students[0].birthDate,'2020-05-01');
});

test('removed roster participants retain scores and prevent number collisions in ongoing assessments',t=>{
  const f=fixture(t),a=f.assessment();f.createShared();f.update(r=>r.students.pop());const before=f.personal(),sharedBefore=f.store.tgmd.collaborationWorkspace('alice');
  assert.deepEqual(before.assessments[0],a);
  assert.throws(()=>f.update(r=>r.students[0].number='2'),e=>e.code==='TGMD_ROSTER_NUMBER');assert.deepEqual(f.personal(),before);assert.deepEqual(f.store.tgmd.collaborationWorkspace('alice'),sharedBefore);
});

test('legacy queued roster envelopes retain snapshot semantics and cannot opt into sync with an invalid flag',t=>{
  const f=fixture(t),a=f.assessment();const r=clone(f.personal().rosters[0]);r.students[0].name='旧请求';
  f.run('saveRoster',{roster:r});assert.deepEqual(f.personal().assessments[0],a);
  assert.throws(()=>f.run('saveRoster',{roster:f.personal().rosters[0],syncOngoing:false}),e=>e.code==='TGMD_INVALID');
  const body=f.envelope('saveRoster',{roster:clone(f.personal().rosters[0]),syncOngoing:true});body.payload.roster.students[0].name='新请求';
  assert.throws(()=>f.store.tgmd.execute('bob',body),e=>['TGMD_FORBIDDEN','TGMD_CONFLICT'].includes(e.code));assert.deepEqual(f.personal().assessments[0],a);
});
