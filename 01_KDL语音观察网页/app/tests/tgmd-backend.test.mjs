import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openMembers,changeMember } from '../backend/m025-members.mjs';
import { openOnlineClassroomStore } from '../backend/core/online-classroom-store.mjs';
import { dispatchTgmdRequest,tgmdRoute,parseTgmdJson,tgmdErrorResponse,TGMD_BODY_BYTES } from '../backend/core/tgmd-api.mjs';
import { decodeTgmdStoredJson } from '../backend/core/tgmd-store.mjs';
import { openWriterMaintenance,joinCollectionWriters } from '../backend/core/writer-maintenance.mjs';

const RULE='tgmd3-cn-record-20261019';
const clone=value=>structuredClone(value);
const rejects=(operation,code)=>assert.throws(operation,error=>error.code===code);
function fixture(t) {
  const directory=mkdtempSync(join(tmpdir(),'kdl-tgmd-fictional-'));
  for(const actor of ['admin','alice','bob'])changeMember(directory,'create',actor);
  const members=openMembers(directory),clock={value:Date.parse('2026-10-19T01:00:00Z')},stores=[];
  const open=()=>{const store=openOnlineClassroomStore({directory,members,now:()=>clock.value});stores.push(store);return store;};
  const store=open();
  t.after(()=>{for(const item of stores)try{item.close();}catch{}});
  const envelope=(actor,command,payload)=>({operationId:randomUUID(),expectedRevision:store.tgmd.workspace(actor).revision,command,payload});
  const execute=(actor,command,payload)=>store.tgmd.execute(actor,envelope(actor,command,payload));
  const student=(extra={})=>({id:'tgmd-student-'+randomUUID(),name:'虚构学生',number:'001',sex:'unknown',birthDate:'',...extra});
  const roster=(actor='alice',extra={})=>({id:'tgmd-roster-'+randomUUID(),ownerId:actor,version:0,schoolName:'虚构学校',className:'虚构班级',students:[student()],archived:false,...extra});
  const savedRoster=(actor='alice',extra={})=>execute(actor,'saveRoster',{roster:roster(actor,extra)}).workspace.rosters.at(-1);
  const assessment=(roster,extra={})=>({id:'tgmd-assessment-'+randomUUID(),ownerId:roster.ownerId,version:0,name:'虚构测评',date:'2026-10-19',rosterId:roster.id,rosterVersion:roster.version,
    students:roster.students.map(item=>({...item,scores:Array(100).fill(null),attendance:'present',note:'',cursor:{skill:0,trial:0}})),status:'ongoing',archived:false,ruleVersion:RULE,createdAt:'2020-01-01T00:00:00.000Z',updatedAt:'2020-01-01T00:00:00.000Z',...extra});
  const sql=work=>{const db=new DatabaseSync(store.path,{readOnly:true});try{return work(db);}finally{db.close();}};
  return {directory,members,clock,store,open,envelope,execute,student,roster,savedRoster,assessment,sql};
}

test('profile correction preserves completed scores, original roster, history and idempotent receipts',t=>{
 const f=fixture(t),roster=f.savedRoster(),a=f.assessment(roster,{status:'completed'});
 Object.assign(a.students[0],{scores:Array.from({length:100},(_,i)=>i===1?null:i%2),missing:{'1':'missed-observation'},note:'保留备注',cursor:{skill:8,trial:1}});
 const before=f.execute('alice','saveAssessment',{assessment:a}).workspace.assessments[0],person=before.students[0];
 const body=f.envelope('alice','saveStudentProfile',{assessmentId:before.id,studentId:person.id,expectedVersion:before.version,profile:{sex:'female',birthDate:'2018-02-03'}});
 const response=f.store.tgmd.execute('alice',body),after=response.workspace.assessments[0];
 assert.deepEqual(after.students[0],{...person,sex:'female',birthDate:'2018-02-03'});assert.equal(after.status,'completed');assert.equal(after.version,before.version+1);
 assert.deepEqual(response.workspace.rosters,[roster]);assert.deepEqual(f.open().tgmd.workspace('alice').assessments[0],after);
 assert.deepEqual(f.store.tgmd.execute('alice',body),response);assert.deepEqual(f.store.tgmd.reconcile('alice',body).workspace,response.workspace);
 const original=f.sql(db=>decodeTgmdStoredJson(db.prepare("SELECT snapshot FROM tgmd_history WHERE entity_type='assessment' AND entity_id=? AND version=?").get(before.id,before.version).snapshot));assert.deepEqual(original,before);
 const legacy={...clone(before),version:after.version};rejects(()=>f.execute('alice','saveAssessment',{assessment:legacy}),'TGMD_FORBIDDEN');
 const score=clone(after);score.students[0].scores[2]=1;const scored=f.execute('alice','saveAssessment',{assessment:score}).workspace.assessments[0];assert.equal(scored.students[0].sex,'female');assert.equal(scored.students[0].birthDate,'2018-02-03');
 assert.deepEqual(f.store.tgmd.reconcile('alice',body).workspace,response.workspace);
});

test('profile sync updates only its source roster and current assessment, retaining old snapshots and immutable receipts',t=>{
 const f=fixture(t),roster=f.savedRoster('alice',{students:[f.student(),f.student({number:'002'})]});
 const initial=f.assessment(roster,{status:'completed'});initial.students[0].scores[0]=1;initial.students[0].missing={'1':'missed-observation'};
 const a=f.execute('alice','saveAssessment',{assessment:initial}).workspace.assessments[0];
 const other=f.execute('alice','saveAssessment',{assessment:f.assessment(roster)}).workspace.assessments.at(-1);
 const copyRoster=f.savedRoster('alice',{className:'另一个班',students:clone(roster.students)});
 const shared=f.store.tgmd.executeCollaboration('alice',{operationId:randomUUID(),command:'createAssessment',payload:{assessmentId:'tgmd-assessment-'+randomUUID(),rosterId:roster.id,studentIds:roster.students.map(s=>s.id),name:'既有协作测评',date:a.date}}).workspace.assessments[0];
 const body=f.envelope('alice','saveStudentProfile',{assessmentId:a.id,studentId:a.students[0].id,expectedVersion:a.version,profile:{sex:'female',birthDate:'2018-02-03'},syncRoster:true});
 const receipt=f.store.tgmd.execute('alice',body),w=receipt.workspace,updated=w.rosters.find(r=>r.id===roster.id),fixed=w.assessments.find(r=>r.id===a.id);
 assert.deepEqual(updated,{...roster,version:roster.version+1,students:[{...roster.students[0],sex:'female',birthDate:'2018-02-03'},roster.students[1]]});
 assert.deepEqual(fixed.students[0],{...a.students[0],sex:'female',birthDate:'2018-02-03'});assert.equal(fixed.status,'completed');assert.equal(fixed.rosterVersion,a.rosterVersion);
 assert.deepEqual(w.assessments.find(r=>r.id===other.id),other);assert.deepEqual(w.rosters.find(r=>r.id===copyRoster.id),copyRoster);assert.deepEqual(f.store.tgmd.collaborationWorkspace('alice').assessments[0],shared);
 const fresh=f.execute('alice','saveAssessment',{assessment:f.assessment(updated)}).workspace.assessments.at(-1);assert.equal(fresh.students[0].birthDate,'2018-02-03');assert.equal(fresh.students[0].sex,'female');
 assert.deepEqual(f.store.tgmd.execute('alice',body),receipt);assert.deepEqual(f.open().tgmd.reconcile('alice',body).workspace,receipt.workspace);
 assert.equal(f.store.tgmd.workspace('alice').rosters.find(r=>r.id===roster.id).version,updated.version);
 const history=f.sql(db=>decodeTgmdStoredJson(db.prepare("SELECT snapshot FROM tgmd_history WHERE owner_id='alice' AND entity_type='roster' AND entity_id=? AND version=?").get(roster.id,roster.version).snapshot));assert.deepEqual(history,roster);
 const blank=f.execute('alice','saveStudentProfile',{...body.payload,expectedVersion:fixed.version,profile:{sex:'unknown',birthDate:''}}).workspace;
 assert.deepEqual(blank.rosters.find(r=>r.id===roster.id),updated);
});

test('previously corrected assessment can synchronize the same values without re-entering them',t=>{
 const f=fixture(t),r=f.savedRoster(),a=f.execute('alice','saveAssessment',{assessment:f.assessment(r)}).workspace.assessments[0];
 const payload={assessmentId:a.id,studentId:a.students[0].id,expectedVersion:a.version,profile:{sex:'female',birthDate:'2018-02-03'}};
 const fixed=f.execute('alice','saveStudentProfile',payload).workspace.assessments[0];assert.deepEqual(f.store.tgmd.workspace('alice').rosters[0],r);
 const synced=f.execute('alice','saveStudentProfile',{...payload,expectedVersion:fixed.version,syncRoster:true}).workspace;
 assert.deepEqual(synced.assessments[0].students,fixed.students);assert.equal(synced.rosters[0].students[0].sex,'female');assert.equal(synced.rosters[0].students[0].birthDate,'2018-02-03');
});

test('roster sync refuses conflicting values or removed identities atomically and does not infer sync for legacy commands',t=>{
 const f=fixture(t),r=f.savedRoster('alice',{students:[f.student(),f.student({number:'002'})]}),a=f.execute('alice','saveAssessment',{assessment:f.assessment(r)}).workspace.assessments[0];
 const payload={assessmentId:a.id,studentId:a.students[0].id,expectedVersion:a.version,profile:{sex:'female',birthDate:'2018-02-03'},syncRoster:true};
 const changed=clone(r);Object.assign(changed.students[0],{sex:'male',birthDate:'2017-01-01'});f.execute('alice','saveRoster',{roster:changed});const before=f.store.tgmd.workspace('alice');
 rejects(()=>f.execute('alice','saveStudentProfile',payload),'TGMD_ROSTER_CONFLICT');assert.deepEqual(f.store.tgmd.workspace('alice'),before);
 rejects(()=>f.execute('alice','saveStudentProfile',{...payload,syncRoster:false}),'TGMD_INVALID');
 const removed=clone(before.rosters[0]);removed.students.shift();f.execute('alice','saveRoster',{roster:removed});const absent=f.store.tgmd.workspace('alice');
 rejects(()=>f.execute('alice','saveStudentProfile',payload),'TGMD_ROSTER_STUDENT_MISSING');assert.deepEqual(f.store.tgmd.workspace('alice'),absent);
 const {syncRoster,...legacy}=payload;f.execute('alice','saveStudentProfile',legacy);assert.deepEqual(f.store.tgmd.workspace('alice').rosters,absent.rosters);
});

test('profile correction rejects foreign identities, stale versions, invalid dates and score injection without writes',t=>{
 const f=fixture(t),roster=f.savedRoster(),before=f.execute('alice','saveAssessment',{assessment:f.assessment(roster)}).workspace.assessments[0];
 const base={assessmentId:before.id,studentId:before.students[0].id,expectedVersion:before.version,profile:{sex:'male',birthDate:'2019-02-28'}};
 for(const profile of [{sex:'other',birthDate:''},{sex:'female',birthDate:'2025-02-29'},{sex:'male',birthDate:'2027-01-01'},{...base.profile,scores:Array(100).fill(0)},{sex:'female'}])rejects(()=>f.execute('alice','saveStudentProfile',{...base,profile}),'TGMD_INVALID');
 rejects(()=>f.execute('bob','saveStudentProfile',base),'TGMD_NOT_FOUND');
 rejects(()=>f.execute('alice','saveStudentProfile',{...base,studentId:'tgmd-student-other'}),'TGMD_NOT_FOUND');
 rejects(()=>f.execute('alice','saveStudentProfile',{...base,expectedVersion:0}),'TGMD_CONFLICT');
 assert.deepEqual(f.store.tgmd.workspace('alice').assessments[0],before);
 const partial=f.execute('alice','saveStudentProfile',{...base,profile:{sex:'male',birthDate:''}}).workspace.assessments[0];assert.equal(partial.students[0].birthDate,'');
 rejects(()=>f.execute('alice','saveStudentProfile',base),'TGMD_CONFLICT');
});

test('missing reasons persist with the original null, survive legacy writers, and disappear on actual rescoring',t=>{
 const f=fixture(t),roster=f.savedRoster(),a=f.assessment(roster);a.students[0].scores[0]=1;a.students[0].missing={'1':'missed-observation'};
 const command=f.envelope('alice','saveAssessment',{assessment:a});const saved=f.store.tgmd.execute('alice',command).workspace.assessments[0];
 assert.equal(saved.students[0].scores[1],null);assert.deepEqual(saved.students[0].missing,{'1':'missed-observation'});
 assert.deepEqual(f.open().tgmd.workspace('alice').assessments[0].students[0].missing,saved.students[0].missing);
 assert.deepEqual(f.store.tgmd.reconcile('alice',command).workspace.assessments[0].students[0].missing,saved.students[0].missing);
 const legacy=clone(saved);delete legacy.students[0].missing;legacy.students[0].note='旧客户端更新备注';const again=f.execute('alice','saveAssessment',{assessment:legacy}).workspace.assessments[0];assert.deepEqual(again.students[0].missing,{'1':'missed-observation'});
 const actual=clone(again);delete actual.students[0].missing;actual.students[0].scores[1]=0;const final=f.execute('alice','saveAssessment',{assessment:actual}).workspace.assessments[0];assert.equal(final.students[0].missing,undefined);assert.equal(final.students[0].scores[1],0);
 const bad=clone(final);bad.students[0].missing={'1':'missed-observation'};rejects(()=>f.execute('alice','saveAssessment',{assessment:bad}),'TGMD_INVALID');
});

test('teacher owns independent TGMD data in the original classroom database without changing online_state',t=>{
  const f=fixture(t),before=f.sql(db=>db.prepare('SELECT revision,data FROM online_state').get());
  const roster=f.savedRoster();
  assert.equal(roster.version,1); assert.equal(roster.students[0].number,'001');
  assert.equal(f.store.tgmd.workspace('alice').revision,1);
  assert.deepEqual(f.store.tgmd.workspace('bob').rosters,[]);
  assert.deepEqual(f.store.tgmd.workspace('admin').rosters,[]);
  assert.deepEqual(f.sql(db=>db.prepare('SELECT revision,data FROM online_state').get()),before);
  assert.deepEqual(f.sql(db=>db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name LIKE 'tgmd_%' ORDER BY name").all()).map(item=>item.name),['tgmd_history','tgmd_receipts','tgmd_student_identities','tgmd_workspaces']);
  assert.equal(f.store.workspace('alice').member.role,'observer');
});

test('same operation returns the original receipt after newer changes and rejects altered envelope',t=>{
  const f=fixture(t),command=f.envelope('alice','saveRoster',{roster:f.roster()}),first=f.store.tgmd.execute('alice',command);
  const roster=clone(first.workspace.rosters[0]);roster.className='虚构二班';f.execute('alice','saveRoster',{roster});
  assert.deepEqual(f.store.tgmd.execute('alice',clone(command)),first);
  assert.deepEqual(f.store.tgmd.reconcile('alice',command),{...first,status:'confirmed'});
  rejects(()=>f.store.tgmd.execute('alice',{...command,expectedRevision:1}),'TGMD_CONFLICT');
  rejects(()=>f.store.tgmd.reconcile('alice',{...command,payload:{roster:{...command.payload.roster,className:'异载荷'}}}),'TGMD_CONFLICT');
  assert.equal(f.sql(db=>db.prepare('SELECT count(*) AS n FROM tgmd_history').get()).n,2);
  assert.equal(f.store.tgmd.workspace('alice').revision,2);
});

test('unknown reconciliation is read only, isolated by account and never creates or retires an operation',t=>{
  const f=fixture(t),command=f.envelope('alice','saveRoster',{roster:f.roster()});
  assert.deepEqual(f.store.tgmd.reconcile('alice',command),{ok:true,protocol:'kdl.tgmd.v1',status:'unknown',operationId:command.operationId});
  assert.equal(f.sql(db=>db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE type='table' AND name LIKE 'tgmd_%'").get()).n,0);
  f.store.tgmd.execute('alice',command);
  assert.equal(f.store.tgmd.reconcile('bob',command).status,'unknown');
  rejects(()=>f.store.tgmd.reconcile('alice',{operationId:command.operationId}),'TGMD_INVALID');
});

test('workspace and entity versions reject stale devices even with a newly allocated operation',t=>{
  const f=fixture(t),roster=f.savedRoster(),second=f.open(),stale=f.envelope('alice','saveRoster',{roster:clone(roster)});
  const update=clone(roster);update.className='最新班级';f.execute('alice','saveRoster',{roster:update});
  rejects(()=>second.tgmd.execute('alice',stale),'TGMD_CONFLICT');
  rejects(()=>f.execute('alice','saveRoster',{roster}),'TGMD_CONFLICT');
  assert.equal(second.tgmd.workspace('alice').rosters[0].className,'最新班级');
});

test('ownership cannot be changed and IDs cannot impersonate another account or existing classroom student',t=>{
  const f=fixture(t),roster=f.savedRoster();
  rejects(()=>f.execute('bob','saveRoster',{roster}),'TGMD_INVALID');
  rejects(()=>f.execute('bob','saveRoster',{roster:{...roster,ownerId:'bob',version:0}}),'TGMD_CONFLICT');
  const crossStudent=f.roster('bob',{students:roster.students});
  rejects(()=>f.execute('bob','saveRoster',{roster:crossStudent}),'TGMD_CONFLICT');
  const forged=f.roster('bob',{students:[f.student({id:'student-legacy-secret'})]});
  rejects(()=>f.execute('bob','saveRoster',{roster:forged}),'TGMD_FORBIDDEN');
  assert.equal(f.store.tgmd.workspace('bob').revision,0);
});

test('admin imports exact legacy identities and source revision; ordinary teacher cannot invent a link',t=>{
  const f=fixture(t);f.store.initializeAdmin('admin');
  const origin=f.store.execute('admin',{operationId:randomUUID(),expectedRevision:f.store.workspace('admin').revision,command:'saveRoster',payload:{schoolName:'虚构学校',className:'源班级',students:[{name:'虚构源学生',number:'1'}]}}).result;
  const raw=f.roster('admin',{schoolName:origin.schoolName,className:origin.className,sourceRosterId:origin.id,sourceRosterVersion:origin.version,
    students:origin.students.map(item=>({...item,sex:'unknown',birthDate:''}))});
  rejects(()=>f.execute('alice','saveRoster',{roster:{...raw,ownerId:'alice'}}),'TGMD_FORBIDDEN');
  rejects(()=>f.execute('admin','saveRoster',{roster:{...raw,sourceRosterVersion:999}}),'TGMD_CONFLICT');
  const forged=clone(raw);forged.students[0].name='伪造姓名';
  rejects(()=>f.execute('admin','saveRoster',{roster:forged}),'TGMD_FORBIDDEN');
  const result=f.execute('admin','saveRoster',{roster:raw}).workspace.rosters[0];
  assert.equal(result.students[0].id,origin.students[0].id);assert.equal(result.sourceRosterVersion,1);
  assert.equal(f.store.workspace('alice').rosters.length,0);
});

test('invalid and duplicate roster rows fail atomically, preserving leading zero numbers and distinct same names',t=>{
  const f=fixture(t),raw=f.roster('alice',{students:[f.student(),f.student({number:'002'})]});
  const duplicate=clone(raw);duplicate.students[1].number='001';
  rejects(()=>f.execute('alice','saveRoster',{roster:duplicate}),'TGMD_INVALID');
  assert.equal(f.sql(db=>db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE type='table' AND name LIKE 'tgmd_%'").get()).n,0);
  const invalid=clone(raw);invalid.students[1].birthDate='2026-02-30';
  rejects(()=>f.execute('alice','saveRoster',{roster:invalid}),'TGMD_INVALID');
  const saved=f.execute('alice','saveRoster',{roster:raw}).workspace.rosters[0];
  assert.equal(saved.students.length,2);assert.equal(saved.students[0].name,saved.students[1].name);
  assert.equal(saved.students[0].number,'001');
});

test('opening the legacy store and reading TGMD workspace leaves original database schema untouched',t=>{
  const f=fixture(t),before=f.sql(db=>db.prepare('SELECT type,name,sql FROM sqlite_schema ORDER BY type,name').all());
  assert.equal(f.store.tgmd.workspace('alice').revision,0);assert.equal(f.store.tgmd.workspace('bob').revision,0);
  f.open().tgmd.workspace('alice');
  assert.deepEqual(f.sql(db=>db.prepare('SELECT type,name,sql FROM sqlite_schema ORDER BY type,name').all()),before);
});

test('assessment snapshots are validated against exact historical roster and server owns time/teacher metadata',t=>{
  const f=fixture(t),roster=f.savedRoster(),raw=f.assessment(roster,{teacherName:'假冒老师',className:'假冒班级',schoolName:'假冒学校'});
  const forged=clone(raw);forged.students[0].id='tgmd-student-other';
  rejects(()=>f.execute('alice','saveAssessment',{assessment:forged}),'TGMD_FORBIDDEN');
  const result=f.execute('alice','saveAssessment',{assessment:raw}).workspace.assessments[0];
  assert.equal(result.createdAt,new Date(f.clock.value).toISOString());assert.equal(result.teacherName,'alice');
  assert.equal(result.className,roster.className);assert.equal(result.schoolName,roster.schoolName);
  const changedRoster=clone(roster);changedRoster.students[0].name='修订名册';
  f.execute('alice','saveRoster',{roster:changedRoster});
  const next=clone(result);next.students[0].scores[0]=1;f.clock.value+=1000;
  const revised=f.execute('alice','saveAssessment',{assessment:next}).workspace.assessments[0];
  assert.equal(revised.students[0].name,'虚构学生');assert.equal(revised.rosterVersion,1);
  assert.equal(revised.createdAt,result.createdAt);assert.notEqual(revised.updatedAt,result.updatedAt);
});

test('every score uses exactly 100 binary or missing entries and cannot submit derived norm values',t=>{
  const f=fixture(t),roster=f.savedRoster(),raw=f.assessment(roster);
  for(const bad of [0.5,2,-1,'1',undefined]) {
    const value=clone(raw);value.students[0].scores[1]=bad;
    rejects(()=>f.execute('alice','saveAssessment',{assessment:value}),'TGMD_INVALID');
  }
  const short=clone(raw);short.students[0].scores.pop();rejects(()=>f.execute('alice','saveAssessment',{assessment:short}),'TGMD_INVALID');
  const norm=clone(raw);norm.quotient=999;rejects(()=>f.execute('alice','saveAssessment',{assessment:norm}),'TGMD_INVALID');
  const fakeRule=clone(raw);fakeRule.ruleVersion='unverified-rule';rejects(()=>f.execute('alice','saveAssessment',{assessment:fakeRule}),'TGMD_INVALID');
  const value=clone(raw);value.students[0].scores[0]=0;value.students[0].scores[1]=1;
  const result=f.execute('alice','saveAssessment',{assessment:value}).workspace.assessments[0];
  assert.deepEqual(result.students[0].scores.slice(0,3),[0,1,null]);
});

test('pause cursor and notes survive reopen, completed partial assessment stays partial and corrections keep history',t=>{
  const f=fixture(t),roster=f.savedRoster(),raw=f.assessment(roster);raw.students[0].scores[5]=1;raw.students[0].cursor={skill:4,trial:1};raw.students[0].note='暂停后补测';
  const request=f.envelope('alice','saveAssessment',{assessment:raw});const first=f.store.tgmd.execute('alice',request).workspace.assessments[0];
  const reopened=f.open();assert.deepEqual(reopened.tgmd.workspace('alice').assessments[0],first);
  const complete=clone(first);complete.status='completed';const second=f.execute('alice','saveAssessment',{assessment:complete}).workspace.assessments[0];
  assert.equal(second.students[0].scores.filter(score=>score===null).length,99);
  const correction=clone(second);correction.status='ongoing';correction.students[0].scores[5]=0;
  const third=f.execute('alice','saveAssessment',{assessment:correction}).workspace.assessments[0];assert.equal(third.version,3);
  const versions=f.sql(db=>db.prepare("SELECT snapshot FROM tgmd_history WHERE entity_type='assessment' ORDER BY version").all()).map(item=>decodeTgmdStoredJson(item.snapshot));
  assert.deepEqual(versions.map(item=>item.students[0].scores[5]),[1,1,0]);
  assert.equal(f.store.tgmd.reconcile('alice',request).workspace.assessments[0].version,1);
});

test('started assessment never loses students or rewrites their identity, roster source or date',t=>{
  const f=fixture(t),roster=f.savedRoster('alice',{students:[f.student(),f.student({number:'002'})]});
  const saved=f.execute('alice','saveAssessment',{assessment:f.assessment(roster)}).workspace.assessments[0];
  for(const change of [value=>value.students.pop(),value=>value.date='2026-10-20',value=>value.status='draft']) {
    const value=clone(saved);change(value);rejects(()=>f.execute('alice','saveAssessment',{assessment:value}),'TGMD_CONFLICT');
  }
  const changeName=clone(saved);changeName.students[0].name='被篡改';rejects(()=>f.execute('alice','saveAssessment',{assessment:changeName}),'TGMD_FORBIDDEN');
  assert.equal(f.store.tgmd.workspace('alice').assessments[0].version,1);
});

test('revoked accounts cannot read, write, replay or reconcile former data',t=>{
  const f=fixture(t),request=f.envelope('alice','saveRoster',{roster:f.roster()});f.store.tgmd.execute('alice',request);
  changeMember(f.directory,'revoke','alice');
  for(const work of [()=>f.store.tgmd.workspace('alice'),()=>f.store.tgmd.execute('alice',request),()=>f.store.tgmd.reconcile('alice',request)])rejects(work,'UNAUTHORIZED');
});

test('maintenance freezes the original write path while permitting read only reconciliation',async t=>{
  const f=fixture(t),roster=f.savedRoster();
  const runtime=openWriterMaintenance({inventory:{stateDirectory:f.directory},dataNamespace:'fictional-tgmd',origin:'https://fictional.invalid'});t.after(()=>runtime.close());
  const participant=joinCollectionWriters(f.directory,'https-host');participant.stopped();
  const request=f.envelope('alice','saveRoster',{roster});
  const proof=await runtime.freeze({operationId:'fictional-tgmd-freeze'});
  rejects(()=>f.store.tgmd.execute('alice',request),'COLLECTION_MAINTENANCE_BUSY');
  assert.equal(f.store.tgmd.reconcile('alice',request).status,'unknown');
  assert.equal(f.store.tgmd.workspace('alice').revision,1);runtime.release(proof);
});

test('transport routes remain scoped and reject duplicate/prototype JSON before storage',t=>{
  const f=fixture(t);assert.equal(TGMD_BODY_BYTES,2*1024*1024);
  assert.equal(tgmdRoute('/api/tgmd/workspace','GET'),'workspace');
  assert.equal(tgmdRoute('/api/tgmd/commands','POST'),'command');
  assert.equal(tgmdRoute('/api/tgmd/commands/reconcile','POST'),'reconcile');
  assert.equal(tgmdRoute('/api/online/commands','POST'),null);
  assert.equal(tgmdRoute('/api/tgmd/workspace?actor=bob','GET'),null);
  assert.deepEqual(dispatchTgmdRequest(f.store.tgmd,{target:'/api/tgmd/workspace',method:'GET',actor:'alice'}),f.store.tgmd.workspace('alice'));
  for(const raw of ['{"a":1,"a":2}','{"__proto__":{}}','{"a":{"constructor":1}}'])rejects(()=>parseTgmdJson(Buffer.from(raw)),'TGMD_INVALID');
  assert.deepEqual(parseTgmdJson(Buffer.from('{"a":1}')),{a:1});
  let error;try{dispatchTgmdRequest(f.store.tgmd,{target:'/api/tgmd/not-real',method:'GET',actor:'alice'});}catch(caught){error=caught;}
  assert.equal(tgmdErrorResponse(error).status,404);assert.equal(tgmdErrorResponse(error).body.ok,false);assert.equal(tgmdErrorResponse(new Error('internal')),null);
});
