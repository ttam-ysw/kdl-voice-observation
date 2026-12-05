import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openMembers,changeMember } from '../backend/m025-members.mjs';
import { openOnlineClassroomStore } from '../backend/core/online-classroom-store.mjs';
import { dispatchTgmdRequest,tgmdRoute } from '../backend/core/tgmd-api.mjs';
import { decodeTgmdStoredJson } from '../backend/core/tgmd-store.mjs';
import { openWriterMaintenance,joinCollectionWriters } from '../backend/core/writer-maintenance.mjs';

const copy=value=>structuredClone(value);
const reject=(fn,code)=>assert.throws(fn,error=>error.code===code);
function fixture(t) {
  const directory=mkdtempSync(join(tmpdir(),'kdl-tgmd-collab-fictional-'));
  for(const actor of ['alice','bob','carol','outsider'])changeMember(directory,'create',actor);
  const members=openMembers(directory),stores=[],clock={value:Date.parse('2026-10-20T02:00:00Z')};
  const open=()=>{const store=openOnlineClassroomStore({directory,members,now:()=>clock.value});stores.push(store);return store;},store=open();
  t.after(()=>{for(const item of stores)try{item.close();}catch{}});
  const workspace=(actor='alice',from=store)=>from.tgmd.collaborationWorkspace(actor);
  const command=(command,payload)=>({operationId:randomUUID(),command,payload});
  const execute=(actor,kind,payload,from=store)=>from.tgmd.executeCollaboration(actor,command(kind,payload));
  const roster={id:'tgmd-roster-'+randomUUID(),ownerId:'alice',version:0,schoolName:'虚构学校',className:'虚构班级',students:[1,2,3].map(n=>({id:'tgmd-student-'+randomUUID(),name:'虚构学生'+n,number:String(n).padStart(3,'0'),sex:'unknown',birthDate:''})),archived:false};
  const saved=store.tgmd.execute('alice',{operationId:randomUUID(),expectedRevision:0,command:'saveRoster',payload:{roster}}).workspace.rosters[0];
  const create=()=>execute('alice','createAssessment',{assessmentId:'tgmd-assessment-'+randomUUID(),rosterId:saved.id,studentIds:saved.students.map(s=>s.id),name:'虚构多人测评',date:'2026-10-20'}).workspace.assessments.at(-1);
  const get=(id,actor='alice',from=store)=>workspace(actor,from).assessments.find(item=>item.id===id);
  const joinTeacher=(a,actor)=>{execute('alice','invite',{assessmentId:a.id,toMemberId:actor});const inv=workspace(actor).invitations.find(item=>item.assessmentId===a.id&&item.status==='pending');return execute(actor,'respondInvitation',{invitationId:inv.id,action:'accept'});};
  const claim=(a,studentId,actor)=>execute(actor,'claimStudent',{assessmentId:a.id,studentId,expectedAssignmentEpoch:get(a.id,actor).assignments[studentId].epoch});
  const saveEnvelope=(a,studentId,actor,score)=>{const latest=get(a.id,actor),student=latest.students.find(item=>item.id===studentId);return command('saveStudent',{assessmentId:a.id,studentId,expectedVersion:latest.studentVersions[studentId],assignmentEpoch:latest.assignments[studentId].epoch,student:{scores:student.scores.map((v,i)=>i===0?score:v),attendance:student.attendance,note:student.note,cursor:student.cursor}});};
  const sql=fn=>{const db=new DatabaseSync(store.path,{readOnly:true});try{return fn(db);}finally{db.close();}};
  return {directory,store,open,workspace,execute,command,roster:saved,create,get,joinTeacher,claim,saveEnvelope,sql,clock};
}

test('organizer and assigned teacher correct profiles after completion without changing scores, assignment or authors',t=>{
 const f=fixture(t),a=f.create(),one=a.students[0].id;f.joinTeacher(a,'bob');f.claim(a,one,'bob');
 const scored=f.saveEnvelope(a,one,'bob',1);scored.payload.student.missing={'1':'missed-observation'};scored.payload.student.note='原备注';f.store.tgmd.executeCollaboration('bob',scored);
 f.execute('alice','setStatus',{assessmentId:a.id,status:'completed',expectedVersion:f.get(a.id).version});const before=f.get(a.id);
 const body=f.command('saveStudentProfile',{assessmentId:a.id,studentId:one,expectedVersion:before.studentVersions[one],assignmentEpoch:before.assignments[one].epoch,profile:{sex:'female',birthDate:'2018-06-01'}});
 f.store.tgmd.executeCollaboration('bob',body);const after=f.get(a.id);
 assert.equal(after.status,'completed');assert.deepEqual(after.students[0],{...before.students[0],sex:'female',birthDate:'2018-06-01'});
 assert.deepEqual(after.assignments,before.assignments);assert.deepEqual(after.studentAuthors,before.studentAuthors);assert.deepEqual(after.students.slice(1),before.students.slice(1));assert.equal(after.studentVersions[one],before.studentVersions[one]+1);
 assert.deepEqual(f.get(a.id,'bob',f.open()),after);assert.equal(f.store.tgmd.reconcileCollaboration('bob',body).status,'confirmed');
 f.store.tgmd.executeCollaboration('bob',body);assert.equal(f.get(a.id).version,after.version);
 f.execute('alice','saveStudentProfile',{...body.payload,expectedVersion:after.studentVersions[one],profile:{sex:'male',birthDate:'2018-06-02'}});
 assert.deepEqual(f.get(a.id).studentAuthors,before.studentAuthors);assert.equal(f.store.tgmd.workspace('alice').rosters[0].students[0].sex,'unknown');
 const original=f.sql(db=>decodeTgmdStoredJson(db.prepare('SELECT snapshot FROM tgmd_collab_history WHERE assessment_id=? AND version=?').get(a.id,before.version).snapshot));assert.deepEqual(original,before);
});

test('assigned teacher synchronizes the organizer roster without altering other assessments or obtaining general roster access',t=>{
 const f=fixture(t),a=f.create(),other=f.create(),one=a.students[0].id;f.joinTeacher(a,'bob');f.joinTeacher(a,'carol');f.claim(a,one,'bob');f.store.tgmd.executeCollaboration('bob',f.saveEnvelope(a,one,'bob',1));
 f.execute('alice','setStatus',{assessmentId:a.id,status:'completed',expectedVersion:f.get(a.id).version});const before=f.get(a.id),bob=f.store.tgmd.workspace('bob');
 const body=f.command('saveStudentProfile',{assessmentId:a.id,studentId:one,expectedVersion:before.studentVersions[one],assignmentEpoch:before.assignments[one].epoch,profile:{sex:'female',birthDate:'2018-06-01'},syncRoster:true});
 reject(()=>f.store.tgmd.executeCollaboration('carol',body),'TGMD_FORBIDDEN');reject(()=>f.store.tgmd.executeCollaboration('outsider',body),'TGMD_FORBIDDEN');
 f.store.tgmd.executeCollaboration('bob',body);const updated=f.get(a.id),roster=f.store.tgmd.workspace('alice').rosters[0];
 assert.equal(roster.version,f.roster.version+1);assert.deepEqual(roster.students[0],{...f.roster.students[0],sex:'female',birthDate:'2018-06-01'});assert.deepEqual(roster.students.slice(1),f.roster.students.slice(1));
 assert.deepEqual(updated.students[0],{...before.students[0],sex:'female',birthDate:'2018-06-01'});assert.deepEqual(updated.studentAuthors,before.studentAuthors);assert.deepEqual(updated.assignments,before.assignments);assert.equal(updated.status,'completed');
 assert.deepEqual(f.get(other.id),other);assert.deepEqual(f.store.tgmd.workspace('bob'),bob);assert.equal(f.create().students[0].birthDate,'2018-06-01');
 f.store.tgmd.executeCollaboration('bob',body);assert.equal(f.store.tgmd.workspace('alice').rosters[0].version,roster.version);assert.equal(f.store.tgmd.reconcileCollaboration('bob',body).status,'confirmed');
 assert.deepEqual(f.open().tgmd.workspace('alice').rosters[0],roster);
 reject(()=>f.store.tgmd.execute('bob',{operationId:randomUUID(),expectedRevision:bob.revision,command:'saveRoster',payload:{roster}}),'TGMD_INVALID');
});

test('collaborative roster sync rolls back both records on failure and guards newer roster values',t=>{
 const f=fixture(t),a=f.create(),one=a.students[0].id;f.joinTeacher(a,'bob');f.claim(a,one,'bob');const before=f.get(a.id),workspace=f.store.tgmd.workspace('alice');
 const body=f.command('saveStudentProfile',{assessmentId:a.id,studentId:one,expectedVersion:before.studentVersions[one],assignmentEpoch:before.assignments[one].epoch,profile:{sex:'female',birthDate:'2018-06-01'},syncRoster:true});
 const db=new DatabaseSync(f.store.path);t.after(()=>db.close());db.exec("CREATE TRIGGER fictional_profile_fail BEFORE INSERT ON tgmd_collab_history BEGIN SELECT RAISE(ABORT,'fictional atomic failure'); END");
 assert.throws(()=>f.store.tgmd.executeCollaboration('bob',body),/fictional atomic failure/);assert.deepEqual(f.store.tgmd.workspace('alice'),workspace);assert.deepEqual(f.get(a.id),before);assert.equal(f.store.tgmd.reconcileCollaboration('bob',body).status,'unknown');
 db.exec('DROP TRIGGER fictional_profile_fail');
 const changed=copy(workspace.rosters[0]);changed.students[0].birthDate='2017-01-01';f.store.tgmd.execute('alice',{operationId:randomUUID(),expectedRevision:workspace.revision,command:'saveRoster',payload:{roster:changed}});
 const conflict=f.store.tgmd.workspace('alice');reject(()=>f.store.tgmd.executeCollaboration('bob',body),'TGMD_ROSTER_CONFLICT');assert.deepEqual(f.store.tgmd.workspace('alice'),conflict);assert.deepEqual(f.get(a.id),before);
 f.store.tgmd.executeCollaboration('bob',{...body,payload:{...body.payload,profile:{sex:'female',birthDate:'2017-01-01'}}});assert.equal(f.store.tgmd.workspace('alice').rosters[0].students[0].sex,'female');
});

test('profile commands keep per-student concurrency, membership and handoff fences',t=>{
 const f=fixture(t),a=f.create(),[one,two]=a.students.map(row=>row.id);f.joinTeacher(a,'bob');f.joinTeacher(a,'carol');f.claim(a,one,'bob');f.claim(a,two,'carol');
 const profile=()=>{const current=f.get(a.id);return {assessmentId:a.id,studentId:one,expectedVersion:current.studentVersions[one],assignmentEpoch:current.assignments[one].epoch,profile:{sex:'male',birthDate:'2018-01-01'}};};
 for(const actor of ['carol','outsider'])reject(()=>f.execute(actor,'saveStudentProfile',profile()),'TGMD_FORBIDDEN');
 for(const patch of [{...profile().profile,birthDate:'2030-01-01'},{...profile().profile,birthDate:'2019-02-29'},{...profile().profile,note:'injected'}])reject(()=>f.execute('bob','saveStudentProfile',{...profile(),profile:patch}),'TGMD_INVALID');
 const stale=profile();f.store.tgmd.executeCollaboration('bob',f.saveEnvelope(a,one,'bob',1));reject(()=>f.execute('bob','saveStudentProfile',stale),'TGMD_CONFLICT');
 const concurrentProfile=profile(),otherScore=f.saveEnvelope(a,two,'carol',0);f.store.tgmd.executeCollaboration('carol',otherScore);f.execute('bob','saveStudentProfile',concurrentProfile);assert.equal(f.get(a.id).students[1].scores[0],0);
 const oldScore=f.saveEnvelope(a,one,'bob',0);f.execute('alice','saveStudentProfile',{...profile(),profile:{sex:'female',birthDate:'2018-01-02'}});reject(()=>f.store.tgmd.executeCollaboration('bob',oldScore),'TGMD_CONFLICT');assert.equal(f.get(a.id).students[0].scores[0],1);
 const current=f.get(a.id);f.execute('bob','sendHandoff',{assessmentId:a.id,studentId:one,toMemberId:'carol',expectedVersion:current.studentVersions[one],assignmentEpoch:current.assignments[one].epoch});
 const pendingProfile=profile();reject(()=>f.execute('alice','saveStudentProfile',pendingProfile),'TGMD_CONFLICT');
 f.execute('carol','respondHandoff',{assessmentId:a.id,handoffId:f.get(a.id).handoffs.at(-1).id,action:'accept'});
 reject(()=>f.execute('bob','saveStudentProfile',profile()),'TGMD_FORBIDDEN');reject(()=>f.execute('carol','saveStudentProfile',pendingProfile),'TGMD_CONFLICT');
 f.execute('carol','saveStudentProfile',profile());assert.equal(f.get(a.id).students[0].scores[0],1);
});

test('collaborative missing-reason changes use student CAS, survive handoff, and preserve confirmed originals',t=>{
 const f=fixture(t),a=f.create(),one=a.students[0].id;f.joinTeacher(a,'bob');f.claim(a,one,'alice');
 const body=f.saveEnvelope(a,one,'alice',1);body.payload.student.missing={'1':'missed-observation'};
 f.store.tgmd.executeCollaboration('alice',body);let saved=f.get(a.id);assert.equal(saved.students[0].scores[1],null);assert.deepEqual(saved.students[0].missing,{'1':'missed-observation'});
 assert.deepEqual(f.store.tgmd.reconcileCollaboration('alice',body).workspace.assessments[0].students[0].missing,{'1':'missed-observation'});
 f.execute('alice','sendHandoff',{assessmentId:a.id,studentId:one,toMemberId:'bob',expectedVersion:saved.studentVersions[one],assignmentEpoch:saved.assignments[one].epoch});
 const handoff=f.get(a.id,'bob').handoffs.at(-1);f.execute('bob','respondHandoff',{assessmentId:a.id,handoffId:handoff.id,action:'accept'});
 const incoming=f.saveEnvelope(a,one,'bob',1);incoming.payload.student.missing={'1':'not-performed'};f.store.tgmd.executeCollaboration('bob',incoming);saved=f.get(a.id,'bob');assert.deepEqual(saved.studentAuthors[one],['alice','bob']);assert.deepEqual(saved.students[0].missing,{'1':'not-performed'});
 const legacy=f.saveEnvelope(a,one,'bob',1);f.store.tgmd.executeCollaboration('bob',legacy);assert.deepEqual(f.get(a.id,'bob').students[0].missing,{'1':'not-performed'});
 const bad=f.saveEnvelope(a,one,'bob',1);bad.payload.student.missing={'100':'missed-observation'};reject(()=>f.store.tgmd.executeCollaboration('bob',bad),'TGMD_INVALID');
});

test('shared workspace is current-actor scoped; pending invitations expose no student or roster data',t=>{
  const f=fixture(t),a=f.create();
  assert.equal(f.workspace('bob').memberId,'bob');assert.deepEqual(f.workspace('bob').assessments,[]);
  f.execute('alice','invite',{assessmentId:a.id,toMemberId:'bob'});
  const invited=f.workspace('bob');assert.equal(invited.invitations.length,1);assert.deepEqual(invited.assessments,[]);
  assert.equal(JSON.stringify(invited).includes('虚构学生'),false);
  assert.deepEqual(f.workspace('outsider').invitations,[]);
  assert.ok(invited.directory.every(item=>Object.keys(item).sort().join(',')==='displayName,id'));
  reject(()=>f.execute('bob','claimStudent',{assessmentId:a.id,studentId:a.students[0].id,expectedAssignmentEpoch:0}),'TGMD_FORBIDDEN');
  f.joinTeacher(a,'carol');assert.ok(f.workspace('carol').assessments.every(item=>item.members.some(member=>member.id==='carol')));
});

test('each student has independent CAS; concurrent teachers do not overwrite each other',t=>{
  const f=fixture(t),a=f.create();f.joinTeacher(a,'bob');const [one,two]=a.students.map(item=>item.id);
  f.claim(a,one,'alice');f.claim(a,two,'bob');const beforeAlice=f.saveEnvelope(a,one,'alice',1),beforeBob=f.saveEnvelope(a,two,'bob',0),second=f.open();
  f.store.tgmd.executeCollaboration('alice',beforeAlice);second.tgmd.executeCollaboration('bob',beforeBob);
  const latest=f.get(a.id);assert.equal(latest.students[0].scores[0],1);assert.equal(latest.students[1].scores[0],0);
  assert.equal(latest.studentVersions[one],1);assert.equal(latest.studentVersions[two],1);
  assert.deepEqual(latest.studentAuthors[one],['alice']);assert.deepEqual(latest.studentAuthors[two],['bob']);
  const stale={...beforeAlice,operationId:randomUUID()};reject(()=>second.tgmd.executeCollaboration('alice',stale),'TGMD_CONFLICT');
});

test('two claimants get one owner; organizer can assign only unassigned students',t=>{
  const f=fixture(t),a=f.create();f.joinTeacher(a,'bob');const [one,two]=a.students.map(item=>item.id),second=f.open();
  f.execute('alice','claimStudent',{assessmentId:a.id,studentId:one,expectedAssignmentEpoch:0});
  reject(()=>f.execute('bob','claimStudent',{assessmentId:a.id,studentId:one,expectedAssignmentEpoch:0},second),'TGMD_CONFLICT');
  reject(()=>f.execute('alice','assignStudent',{assessmentId:a.id,studentId:one,toMemberId:'bob',expectedAssignmentEpoch:1}),'TGMD_CONFLICT');
  reject(()=>f.execute('bob','assignStudent',{assessmentId:a.id,studentId:two,toMemberId:'alice',expectedAssignmentEpoch:0}),'TGMD_FORBIDDEN');
  f.execute('alice','assignStudent',{assessmentId:a.id,studentId:two,toMemberId:'bob',expectedAssignmentEpoch:0});
  assert.equal(f.get(a.id).assignments[two].memberId,'bob');
  reject(()=>f.execute('alice','assignStudent',{assessmentId:a.id,studentId:a.students[2].id,toMemberId:'outsider',expectedAssignmentEpoch:0}),'TGMD_FORBIDDEN');
});

test('send freezes scoring, acceptance alone changes owner, scores and authors survive handoff',t=>{
  const f=fixture(t),a=f.create();f.joinTeacher(a,'bob');const sid=a.students[0].id;f.claim(a,sid,'alice');
  const original=f.saveEnvelope(a,sid,'alice',1);f.store.tgmd.executeCollaboration('alice',original);
  const late=f.saveEnvelope(a,sid,'alice',0),v=f.get(a.id);
  f.execute('alice','sendHandoff',{assessmentId:a.id,studentId:sid,toMemberId:'bob',expectedVersion:v.studentVersions[sid],assignmentEpoch:v.assignments[sid].epoch});
  const pending=f.get(a.id),h=pending.handoffs.at(-1);assert.equal(pending.assignments[sid].memberId,'alice');
  reject(()=>f.store.tgmd.executeCollaboration('alice',late),'TGMD_CONFLICT');
  reject(()=>f.execute('alice','respondHandoff',{assessmentId:a.id,handoffId:h.id,action:'accept'}),'TGMD_FORBIDDEN');
  f.execute('bob','respondHandoff',{assessmentId:a.id,handoffId:h.id,action:'accept'});
  const accepted=f.get(a.id);assert.equal(accepted.assignments[sid].memberId,'bob');assert.equal(accepted.students[0].scores[0],1);
  assert.equal(accepted.assignments[sid].epoch,pending.assignments[sid].epoch+1);
  reject(()=>f.store.tgmd.executeCollaboration('alice',late),'TGMD_FORBIDDEN');
  const replay=f.store.tgmd.executeCollaboration('alice',original);assert.equal(replay.workspace.assessments[0].assignments[sid].memberId,'bob');
  const correction=f.saveEnvelope(a,sid,'bob',0);f.store.tgmd.executeCollaboration('bob',correction);
  assert.deepEqual(f.get(a.id).studentAuthors[sid],['alice','bob']);
});

test('decline and cancel keep the original owner and advance the epoch against late packets',t=>{
  for(const response of ['decline','cancel']) {
    const f=fixture(t),a=f.create();f.joinTeacher(a,'bob');const sid=a.students[0].id;f.claim(a,sid,'alice');
    const stale=f.saveEnvelope(a,sid,'alice',1),v=f.get(a.id);
    f.execute('alice','sendHandoff',{assessmentId:a.id,studentId:sid,toMemberId:'bob',expectedVersion:0,assignmentEpoch:v.assignments[sid].epoch});
    const h=f.get(a.id).handoffs.at(-1);f.execute(response==='cancel'?'alice':'bob','respondHandoff',{assessmentId:a.id,handoffId:h.id,action:response});
    const latest=f.get(a.id);assert.equal(latest.assignments[sid].memberId,'alice');assert.equal(latest.assignments[sid].epoch,3);
    reject(()=>f.store.tgmd.executeCollaboration('alice',stale),'TGMD_CONFLICT');
    f.store.tgmd.executeCollaboration('alice',f.saveEnvelope(a,sid,'alice',1));assert.equal(f.get(a.id).students[0].scores[0],1);
  }
});

test('invitation accept/decline are addressed and organizer permissions do not depend on global admin',t=>{
  const f=fixture(t),a=f.create();assert.equal(f.store.profile('alice').role,'observer');
  f.execute('alice','invite',{assessmentId:a.id,toMemberId:'bob'});const inv=f.workspace('bob').invitations[0];
  reject(()=>f.execute('outsider','respondInvitation',{invitationId:inv.id,action:'accept'}),'TGMD_FORBIDDEN');
  f.execute('bob','respondInvitation',{invitationId:inv.id,action:'decline'});assert.deepEqual(f.workspace('bob').assessments,[]);
  f.joinTeacher(a,'bob');reject(()=>f.execute('bob','invite',{assessmentId:a.id,toMemberId:'carol'}),'TGMD_FORBIDDEN');
  reject(()=>f.execute('alice','invite',{assessmentId:a.id,toMemberId:'absent-account'}),'TGMD_FORBIDDEN');
  changeMember(f.directory,'revoke','carol');assert.ok(!f.workspace().directory.some(item=>item.id==='carol'));
  reject(()=>f.execute('alice','invite',{assessmentId:a.id,toMemberId:'carol'}),'TGMD_FORBIDDEN');
});

test('lost responses reconcile after restart, preserve exact signatures and return current ownership',t=>{
  const f=fixture(t),a=f.create();f.joinTeacher(a,'bob');const sid=a.students[0].id;f.claim(a,sid,'alice');
  const save=f.saveEnvelope(a,sid,'alice',1);f.store.tgmd.executeCollaboration('alice',save);const after=f.get(a.id);
  f.execute('alice','sendHandoff',{assessmentId:a.id,studentId:sid,toMemberId:'bob',expectedVersion:1,assignmentEpoch:after.assignments[sid].epoch});
  const handoff=f.get(a.id).handoffs.at(-1);f.execute('bob','respondHandoff',{assessmentId:a.id,handoffId:handoff.id,action:'accept'});
  const reopened=f.open(),result=reopened.tgmd.reconcileCollaboration('alice',save);assert.equal(result.status,'confirmed');
  assert.equal(result.workspace.assessments[0].assignments[sid].memberId,'bob');assert.equal(result.workspace.assessments[0].students[0].scores[0],1);
  const altered=copy(save);altered.payload.student.scores[0]=0;reject(()=>reopened.tgmd.reconcileCollaboration('alice',altered),'TGMD_CONFLICT');
  assert.equal(reopened.tgmd.reconcileCollaboration('bob',save).status,'unknown');
  assert.equal(reopened.tgmd.reconcileCollaboration('alice',{...save,operationId:randomUUID()}).status,'unknown');
  changeMember(f.directory,'revoke','alice');
  for(const operation of [()=>reopened.tgmd.collaborationWorkspace('alice'),()=>reopened.tgmd.executeCollaboration('alice',save),()=>reopened.tgmd.reconcileCollaboration('alice',save)])reject(operation,'UNAUTHORIZED');
});

test('completion and reopening fence offline scoring, pending handoffs block completion',t=>{
  const f=fixture(t),a=f.create();f.joinTeacher(a,'bob');const sid=a.students[0].id;f.claim(a,sid,'alice');const stale=f.saveEnvelope(a,sid,'alice',1);
  reject(()=>f.execute('bob','setStatus',{assessmentId:a.id,status:'completed',expectedVersion:f.get(a.id).version}),'TGMD_FORBIDDEN');
  f.execute('alice','setStatus',{assessmentId:a.id,status:'completed',expectedVersion:f.get(a.id).version});
  reject(()=>f.store.tgmd.executeCollaboration('alice',stale),'TGMD_CONFLICT');
  f.execute('alice','setStatus',{assessmentId:a.id,status:'ongoing',expectedVersion:f.get(a.id).version});
  reject(()=>f.store.tgmd.executeCollaboration('alice',stale),'TGMD_CONFLICT');
  const latest=f.get(a.id);f.execute('alice','sendHandoff',{assessmentId:a.id,studentId:sid,toMemberId:'bob',expectedVersion:0,assignmentEpoch:latest.assignments[sid].epoch});
  reject(()=>f.execute('alice','setStatus',{assessmentId:a.id,status:'completed',expectedVersion:f.get(a.id).version}),'TGMD_CONFLICT');
});

test('completion cancels pending invitations atomically; replay and reopening never revive them',t=>{
  const f=fixture(t),a=f.create();f.execute('alice','invite',{assessmentId:a.id,toMemberId:'bob'});
  const inv=f.workspace('bob').invitations[0],finish=f.command('setStatus',{assessmentId:a.id,status:'completed',expectedVersion:f.get(a.id).version});
  f.store.tgmd.executeCollaboration('alice',finish);
  const cancelled=f.workspace('bob').invitations[0];assert.equal(cancelled.status,'cancelled');assert.equal(cancelled.respondedAt,new Date(f.clock.value).toISOString());
  reject(()=>f.execute('bob','respondInvitation',{invitationId:inv.id,action:'accept'}),'TGMD_CONFLICT');
  const completedRevision=f.workspace().revision;f.store.tgmd.executeCollaboration('alice',finish);f.store.tgmd.reconcileCollaboration('alice',finish);
  assert.equal(f.workspace().revision,completedRevision);assert.equal(f.workspace('bob').invitations.length,1);
  f.execute('alice','setStatus',{assessmentId:a.id,status:'ongoing',expectedVersion:f.get(a.id).version});
  assert.equal(f.workspace('bob').invitations[0].status,'cancelled');
  f.execute('alice','invite',{assessmentId:a.id,toMemberId:'bob'});const all=f.workspace('bob').invitations;
  assert.equal(all.length,2);assert.equal(all[0].status,'cancelled');assert.equal(all[1].status,'pending');assert.notEqual(all[1].id,inv.id);
});

test('older completed pending invitations can be declined without exposing students or reopening the assessment',t=>{
  const f=fixture(t),a=f.create();f.execute('alice','invite',{assessmentId:a.id,toMemberId:'bob'});const inv=f.workspace('bob').invitations[0];
  f.execute('alice','setStatus',{assessmentId:a.id,status:'completed',expectedVersion:f.get(a.id).version});
  // A fictional pre-upgrade invitation fixture. Production completion now
  // cancels these in the same transaction; no runtime repair mutates history.
  const db=new DatabaseSync(f.store.path);try{db.prepare('UPDATE tgmd_collab_invitations SET data=? WHERE id=?').run(JSON.stringify(inv),inv.id);}finally{db.close();}
  changeMember(f.directory,'revoke','alice');
  reject(()=>f.execute('bob','respondInvitation',{invitationId:inv.id,action:'accept'}),'TGMD_CONFLICT');
  f.execute('bob','respondInvitation',{invitationId:inv.id,action:'decline'});const latest=f.workspace('bob');
  assert.equal(latest.invitations[0].status,'declined');assert.deepEqual(latest.assessments,[]);
  const row=f.sql(db=>db.prepare('SELECT data FROM tgmd_collab_assessments WHERE id=?').get(a.id));assert.equal(decodeTgmdStoredJson(row.data).status,'completed');
});

test('student payloads cannot edit identities or another student, invalid creates roll back atomically',t=>{
  const f=fixture(t),a=f.create();f.joinTeacher(a,'bob');const sid=a.students[0].id;f.claim(a,sid,'alice');
  const payload=f.saveEnvelope(a,sid,'alice',1);payload.payload.student.name='篡改';reject(()=>f.store.tgmd.executeCollaboration('alice',payload),'TGMD_INVALID');
  const invalid=f.saveEnvelope(a,sid,'alice',1);invalid.payload.student.scores[2]=2;reject(()=>f.store.tgmd.executeCollaboration('alice',invalid),'TGMD_INVALID');
  const unauthorized=f.saveEnvelope(a,sid,'alice',1);reject(()=>f.store.tgmd.executeCollaboration('bob',unauthorized),'TGMD_FORBIDDEN');
  const before=f.workspace().revision;
  reject(()=>f.execute('alice','createAssessment',{assessmentId:'tgmd-assessment-'+randomUUID(),rosterId:f.roster.id,studentIds:['tgmd-student-foreign'],name:'测试',date:'2026-10-20'}),'TGMD_FORBIDDEN');
  assert.equal(f.workspace().revision,before);
  assert.equal(f.get(a.id).students[0].scores[0],null);
});

test('collaboration uses same database and immutable authored history without touching personal workspaces',t=>{
  const f=fixture(t),personal=copy(f.store.tgmd.workspace('alice')),online=f.sql(db=>db.prepare('SELECT revision,data FROM online_state').get());
  const a=f.create(),sid=a.students[0].id;f.claim(a,sid,'alice');f.store.tgmd.executeCollaboration('alice',f.saveEnvelope(a,sid,'alice',1));
  assert.deepEqual(f.store.tgmd.workspace('alice'),personal);assert.deepEqual(f.store.tgmd.workspace('bob').assessments,[]);
  assert.deepEqual(f.sql(db=>db.prepare('SELECT revision,data FROM online_state').get()),online);
  const rows=f.sql(db=>db.prepare('SELECT actor_id,command,snapshot FROM tgmd_collab_history ORDER BY version').all());
  assert.deepEqual(rows.map(row=>row.command),['createAssessment','claimStudent','saveStudent']);
  assert.ok(rows.every(row=>row.actor_id==='alice'));assert.equal(decodeTgmdStoredJson(rows[0].snapshot).students[0].scores[0],null);
  assert.equal(decodeTgmdStoredJson(rows[2].snapshot).students[0].scores[0],1);
});

test('readonly empty collaboration reads do not create schema and all new routes dispatch narrowly',t=>{
  const f=fixture(t),before=f.sql(db=>db.prepare('SELECT type,name,sql FROM sqlite_schema ORDER BY type,name').all());
  f.workspace();f.store.tgmd.reconcileCollaboration('alice',f.command('claimStudent',{assessmentId:'tgmd-assessment-unknown',studentId:'tgmd-student-unknown',expectedAssignmentEpoch:0}));
  assert.deepEqual(f.sql(db=>db.prepare('SELECT type,name,sql FROM sqlite_schema ORDER BY type,name').all()),before);
  assert.equal(tgmdRoute('/api/tgmd/collaboration','GET'),'collaboration');assert.equal(tgmdRoute('/api/tgmd/collaboration/commands','POST'),'collaborationCommand');
  assert.equal(tgmdRoute('/api/tgmd/collaboration/commands/reconcile','POST'),'collaborationReconcile');assert.equal(tgmdRoute('/api/tgmd/collaboration?actor=bob','GET'),null);
  assert.deepEqual(dispatchTgmdRequest(f.store.tgmd,{target:'/api/tgmd/collaboration',method:'GET',actor:'alice'}),f.workspace());
});

test('maintenance blocks collaborative writes and leaves original receipt reconciliation readonly',async t=>{
  const f=fixture(t),a=f.create(),request=f.command('claimStudent',{assessmentId:a.id,studentId:a.students[0].id,expectedAssignmentEpoch:0});
  const runtime=openWriterMaintenance({inventory:{stateDirectory:f.directory},dataNamespace:'fictional-tgmd-collab',origin:'https://fictional.invalid'});t.after(()=>runtime.close());
  const participant=joinCollectionWriters(f.directory,'https-host');participant.stopped();const proof=await runtime.freeze({operationId:'fictional-collab-freeze'});
  reject(()=>f.store.tgmd.executeCollaboration('alice',request),'COLLECTION_MAINTENANCE_BUSY');assert.equal(f.store.tgmd.reconcileCollaboration('alice',request).status,'unknown');runtime.release(proof);
});
