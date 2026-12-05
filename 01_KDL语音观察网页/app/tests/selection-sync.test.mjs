import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync, backup } from 'node:sqlite';
import { openMembers, changeMember } from '../backend/m025-members.mjs';
import { openOnlineClassroomStore } from '../backend/core/online-classroom-store.mjs';
import { executeSelectionStream } from '../backend/core/selection-stream.mjs';
import { onlineRoute, selectionRoute, dispatchOnlineRequest } from '../backend/core/online-classroom-api.mjs';
import { validateSelectionSnapshot, applySelectionPatch } from '../frontend-pilot/src/services/selection-state.ts';
import { consumeSelectionEvents } from '../frontend-pilot/src/services/selection-sync.ts';

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'kdl-selection-fictional-'));
  for (const id of ['admin','alice','bob','cara','outsider']) changeMember(directory, 'create', id);
  const members = openMembers(directory), stores = [];
  const open = () => { const store = openOnlineClassroomStore({ directory, members, now: () => Date.parse('2026-10-18T00:00:00Z') }); stores.push(store); return store; };
  const store = open(); t.after(() => { for (const value of stores) { try { value.close(); } catch {} } });
  function command(actor, command, payload, extra = {}) { return store.execute(actor, { operationId: randomUUID(), expectedRevision: store.workspace(actor).revision, command, payload, ...extra }); }
  store.initializeAdmin('admin');
  const roster = command('admin', 'saveRoster', { schoolName:'虚构学校', className:'虚构同步班', students: Array.from({length:5}, (_,i) => ({name:'虚构学生'+i,number:i+1})) }).result;
  const c = command('admin','createClass',{title:'虚构同步课',rosterId:roster.id,studentIds:roster.students.map(s=>s.id),plannedStartAt:'2026-10-19T00:00:00Z',plannedEndAt:'2026-10-19T00:40:00Z',indicatorIds:['U001'],visibility:'public'}).result;
  for (const actor of ['alice','bob','cara']) command(actor,'joinClass',{classId:c.id});
  return { directory, store, open, members, command, c, studentIds:c.students.map(s=>s.id) };
}
const delta = (f, snap, actor='alice') => f.store.selectionChanges(actor, f.c.id, snap.streamGeneration, snap.cursor);
function streamPort(onEvent = () => {}) {
  const events=[]; let callback, closed=0, begun=0;
  return { events, get closed(){return closed;}, get begun(){return begun;}, cancel(){callback?.();},
    port:{ begin(){begun++;}, write(event,value,id){events.push({event,value,id});return onEvent(event,value,id)!==false;}, end(){closed++;}, onClose(fn){callback=fn;return()=>{callback=null;};}, assertAdmitted(){} } };
}
const streamRequest = (f, s, actor='alice') => ({ target:`/api/online/classes/${f.c.id}/selection-sync/events?generation=${s.streamGeneration}&after=${s.cursor}`,method:'GET',actor });

test('snapshot authority and exact route grammar do not disclose a public roster to a nonmember', t => {
  const f=fixture(t), snap=f.store.selectionSnapshot('alice',f.c.id);
  assert.equal(validateSelectionSnapshot(snap,f.c.id),snap);
  assert.equal(snap.calibration,'journal'); assert.equal(snap.view.students.length,5);
  assert.equal('captureLeases' in snap.view,false); assert.equal('invitations' in snap.view,false);
  assert.throws(()=>f.store.selectionSnapshot('outsider',f.c.id),e=>e.code==='ONLINE_NOT_FOUND');
  assert.throws(()=>f.store.selectionChanges('alice',f.c.id,snap.streamGeneration,-1),e=>e.code==='ONLINE_INVALID');
  const path=`/api/online/classes/${f.c.id}/selection-sync/snapshot`;
  assert.equal(onlineRoute(path,'GET'),'selectionSnapshot'); assert.equal(onlineRoute(path+'?x=1','GET'),null);
  assert.equal(onlineRoute(path,'POST'),null); assert.equal(selectionRoute(streamRequest(f,snap).target,'GET').after,snap.cursor);
  for(const extra of ['&after=4','&token=secret','#x','&x=1']) assert.equal(onlineRoute(streamRequest(f,snap).target+extra,'GET'),null);
  assert.deepEqual(dispatchOnlineRequest(f.store,{target:path,method:'GET',actor:'alice'}),snap);
});

test('one committed multi-student claim yields one typed atomic delta; receipt replay produces no new event', t => {
  const f=fixture(t), snap=f.store.selectionSnapshot('bob',f.c.id), operationId=randomUUID();
  const input={operationId,expectedRevision:f.store.workspace('alice').revision,command:'claimStudents',payload:{classId:f.c.id,studentIds:f.studentIds.slice(0,2)}};
  f.store.execute('alice',input); const changes=delta(f,snap,'bob');
  assert.equal(changes.patches.length,1); assert.equal(changes.patches[0].changes.assignments.upsert.length,2);
  assert.equal(changes.patches[0].changes.students,undefined); assert.equal(changes.patches[0].baseSelectionRevision,snap.selectionRevision);
  const applied=applySelectionPatch(snap,changes.patches[0]); assert.equal(applied.view.assignments.length,2);
  f.store.execute('alice',input); assert.equal(delta(f,snap,'bob').patches.length,1);
  assert.throws(()=>f.command('bob','claimStudents',{classId:f.c.id,studentIds:[f.studentIds[0]]}),e=>e.code==='ONLINE_CONFLICT');
  assert.equal(delta(f,snap,'bob').patches.length,1);
});

test('event insert failure rolls back the business effect, operation receipt and version together', t => {
  const f=fixture(t), snap=f.store.selectionSnapshot('alice',f.c.id), database=new DatabaseSync(f.store.path); t.after(()=>database.close());
  database.exec("CREATE TRIGGER fictional_fail_selection BEFORE INSERT ON online_selection_events BEGIN SELECT RAISE(ABORT,'fictional journal failure'); END");
  const before=f.store.workspace('alice').revision;
  assert.throws(()=>f.command('alice','claimStudents',{classId:f.c.id,studentIds:[f.studentIds[0]]}),/fictional journal failure/);
  assert.equal(f.store.workspace('alice').revision,before); assert.equal(f.store.classDetails('alice',f.c.id).classroom.assignments.length,0);
  assert.equal(delta(f,snap).patches.length,0);
  database.exec('DROP TRIGGER fictional_fail_selection');
  f.command('alice','claimStudents',{classId:f.c.id,studentIds:[f.studentIds[0]]}); assert.equal(delta(f,snap).patches.length,1);
});

test('independent store and reopened process state can replay persisted deltas and detect missing retention', t => {
  const f=fixture(t), observer=f.open(), snap=observer.selectionSnapshot('bob',f.c.id);
  f.command('alice','claimStudents',{classId:f.c.id,studentIds:[f.studentIds[0]]});
  const reopened=f.open(); assert.equal(reopened.selectionChanges('bob',f.c.id,snap.streamGeneration,snap.cursor).patches.length,1);
  assert.equal(observer.selectionChanges('bob',f.c.id,snap.streamGeneration,snap.cursor).patches.length,1);
  assert.equal(delta(f,{...snap,streamGeneration:'other-generation'}).reason,'generation');
  assert.equal(delta(f,{...snap,cursor:999999}).reason,'cursor');
  const database=new DatabaseSync(f.store.path); t.after(()=>database.close()); database.prepare('DELETE FROM online_selection_events WHERE class_id=? AND cursor>?').run(f.c.id,snap.cursor);
  assert.equal(delta(f,snap).reason,'retention');
});

test('unmodified legacy writer is detected without writing on GET, followed by explicit generation reset', t => {
  const f=fixture(t), snap=f.store.selectionSnapshot('alice',f.c.id), database=new DatabaseSync(f.store.path); t.after(()=>database.close());
  const original=database.prepare('SELECT data,revision FROM online_state WHERE id=1').get(), data=JSON.parse(original.data); data.classes.find(c=>c.id===f.c.id).title='虚构旧客户端更新';
  database.prepare('UPDATE online_state SET data=?,revision=? WHERE id=1').run(JSON.stringify(data),original.revision+1);
  const oldCount=database.prepare('SELECT count(*) AS n FROM online_selection_events').get().n;
  const legacy=f.store.selectionSnapshot('alice',f.c.id); assert.equal(legacy.calibration,'legacy'); assert.equal(legacy.view.classroom.title,'虚构旧客户端更新');
  assert.equal(delta(f,snap).reset,true); assert.equal(database.prepare('SELECT count(*) AS n FROM online_selection_events').get().n,oldCount);
  f.command('alice','claimStudents',{classId:f.c.id,studentIds:[f.studentIds[0]]});
  const next=f.store.selectionSnapshot('alice',f.c.id); assert.equal(next.calibration,'journal'); assert.notEqual(next.streamGeneration,snap.streamGeneration); assert.equal(next.view.assignments.length,1);
});

test('handoff changes assignment only on acceptance, and a renamed member updates only its profile', t => {
  const f=fixture(t); f.command('alice','claimStudents',{classId:f.c.id,studentIds:[f.studentIds[0]]});
  let snap=f.store.selectionSnapshot('alice',f.c.id);
  const h=f.command('alice','sendHandoff',{classId:f.c.id,studentIds:[f.studentIds[0]],toMemberId:'bob'}).result;
  let patch=delta(f,snap).patches[0]; assert.equal(patch.changes.assignments,undefined); assert.equal(patch.changes.handoffs.upsert[0].status,'pending');
  snap=applySelectionPatch(snap,patch); f.command('bob','respondHandoff',{classId:f.c.id,handoffId:h.id,action:'accept'});
  patch=delta(f,snap).patches[0]; assert.equal(patch.changes.assignments.upsert[0].memberId,'bob'); snap=applySelectionPatch(snap,patch);
  f.command('admin','setRole',{memberId:'bob',role:'observer',displayName:'虚构乙观察员'}); patch=delta(f,snap).patches[0];
  assert.equal(patch.changes.profiles.upsert[0].displayName,'虚构乙观察员'); assert.equal(patch.changes.assignments,undefined);
});

test('snapshot and event tables survive a real consistent SQLite backup together', async t => {
  const f=fixture(t), snap=f.store.selectionSnapshot('alice',f.c.id); f.command('alice','claimStudents',{classId:f.c.id,studentIds:[f.studentIds[0]]});
  const source=new DatabaseSync(f.store.path), target=join(f.directory,'fictional-backup.sqlite');
  try { await backup(source,target); } finally { source.close(); }
  const restored=new DatabaseSync(target,{readOnly:true}); t.after(()=>restored.close());
  const business=JSON.parse(restored.prepare('SELECT data FROM online_state WHERE id=1').get().data);
  assert.equal(business.classes[0].assignments.length,1);
  const event=JSON.parse(restored.prepare('SELECT data FROM online_selection_events WHERE class_id=? AND cursor=?').get(f.c.id,snap.cursor+1).data);
  assert.equal(event.changes.assignments.upsert[0].studentId,business.classes[0].assignments[0].studentId);
});

test('cold restore into a fresh directory resets the data generation before any view can reuse the old cursor',async t=>{
  const f=fixture(t),before=f.store.selectionSnapshot('alice',f.c.id);
  f.command('alice','claimStudents',{classId:f.c.id,studentIds:[f.studentIds[0]]});
  const original=f.store.selectionSnapshot('alice',f.c.id),directory=mkdtempSync(join(tmpdir(),'kdl-selection-restored-fictional-'));
  const source=new DatabaseSync(f.store.path);try{await backup(source,join(directory,'online-classrooms.sqlite'));}finally{source.close();}
  const restored=openOnlineClassroomStore({directory,members:f.members});t.after(()=>restored.close());
  const snapshot=restored.selectionSnapshot('alice',f.c.id);assert.notEqual(snapshot.streamGeneration,original.streamGeneration);
  assert.equal(snapshot.view.assignments.length,1);assert.equal(restored.selectionChanges('alice',f.c.id,original.streamGeneration,original.cursor).reason,'generation');
  restored.execute('alice',{operationId:randomUUID(),expectedRevision:restored.workspace('alice').revision,command:'claimStudents',payload:{classId:f.c.id,studentIds:[f.studentIds[1]]}});
  const written=restored.selectionSnapshot('alice',f.c.id);assert.equal(written.calibration,'journal');assert.notEqual(written.streamGeneration,original.streamGeneration);
  assert.equal(f.store.selectionChanges('alice',f.c.id,before.streamGeneration,before.cursor).patches.length,1,'the restore never mutated the source database');
});

test('an explicit cold-restore identity fences a same-path rollback whose new branch reaches the old numeric cursor',async t=>{
  const f=fixture(t),root=mkdtempSync(join(tmpdir(),'kdl-selection-rollback-fictional-')),directory=join(root,'state');mkdirSync(directory);
  const original=new DatabaseSync(f.store.path);try{await backup(original,join(directory,'online-classrooms.sqlite'));}finally{original.close();}
  const path=join(directory,'online-classrooms.sqlite'),saved=join(root,'before.sqlite');
  const open=()=>openOnlineClassroomStore({directory,members:f.members});let store=open();
  const command=studentId=>store.execute('alice',{operationId:randomUUID(),expectedRevision:store.workspace('alice').revision,command:'claimStudents',payload:{classId:f.c.id,studentIds:[studentId]}});
  // The first admitted write establishes this path's generation. Capture that
  // state before branching; all file replacement below is isolated test data.
  command(f.studentIds[0]);const source=new DatabaseSync(path);try{await backup(source,saved);}finally{source.close();}
  command(f.studentIds[1]);const previous=store.selectionSnapshot('alice',f.c.id);store.close();
  copyFileSync(saved,path);
  writeFileSync(join(root,'restore-receipt.json'),JSON.stringify({schema:'kdl.collection.consistent-restore.v1',selectionStreamGeneration:randomUUID()}));
  store=open();t.after(()=>store.close());
  assert.equal(store.selectionChanges('alice',f.c.id,previous.streamGeneration,previous.cursor).reason,'generation');
  command(f.studentIds[2]);command(f.studentIds[3]);const current=store.selectionSnapshot('alice',f.c.id);
  assert.equal(current.cursor,previous.cursor);assert.notEqual(current.streamGeneration,previous.streamGeneration);
  assert.equal(current.view.assignments.some(row=>row.studentId===f.studentIds[1]),false);
  assert.equal(store.selectionChanges('alice',f.c.id,previous.streamGeneration,previous.cursor).reason,'generation');
});

test('stream catches committed writes after snapshot, releases listeners, and closes on backpressure', async t => {
  const f=fixture(t), snap=f.store.selectionSnapshot('alice',f.c.id), port=streamPort();
  const running=executeSelectionStream(f.store,streamRequest(f,snap),port.port);
  f.command('alice','claimStudents',{classId:f.c.id,studentIds:[f.studentIds[0]]}); await new Promise(resolve=>setImmediate(resolve));
  assert.equal(port.events.filter(e=>e.event==='selection.patch').length,1); port.cancel(); await running; assert.equal(port.closed,1);
  const slow=streamPort(()=>false); await executeSelectionStream(f.store,streamRequest(f,snap),slow.port); assert.equal(slow.closed,1);
});

test('stream authorization is rechecked for existing connection and no second store is opened', async t => {
  const f=fixture(t), snap=f.store.selectionSnapshot('alice',f.c.id), port=streamPort();
  const running=executeSelectionStream(f.store,streamRequest(f,snap),port.port);
  changeMember(f.directory,'revoke','alice');
  await Promise.race([running,new Promise((_,reject)=>setTimeout(()=>reject(Error('revocation timeout')),2500))]);
  assert.equal(port.events.at(-1).event,'access-lost'); assert.equal(port.closed,1);
});

test('patch validation rejects missing versions, cross-class/generation, invalid references and arbitrary mutation', t => {
  const f=fixture(t), snap=f.store.selectionSnapshot('alice',f.c.id); f.command('alice','claimStudents',{classId:f.c.id,studentIds:[f.studentIds[0]]});
  const patch=delta(f,snap).patches[0];
  for (const change of [{classId:'other'},{streamGeneration:'other'},{baseSelectionRevision:999},{cursor:patch.cursor+1},{workspaceRevision:-1},{changes:{__proto__:null,unexpected:1}},{changes:{assignments:{upsert:[{studentId:'unrelated',memberId:'alice'}],remove:[]}}}]) {
    assert.throws(()=>applySelectionPatch(snap,{...patch,...change}));
  }
  assert.equal(snap.view.assignments.length,0);
});

test('SSE decoder preserves split UTF-8 and handles chunk boundaries without acknowledging invalid payload', async () => {
  const text='id: abc:4\nevent: selection.patch\ndata: {"text":"虚构学生甲"}\n\n', bytes=new TextEncoder().encode(text), seen=[];
  const body=new ReadableStream({start(controller){for(const value of bytes)controller.enqueue(new Uint8Array([value]));controller.close();}});
  await consumeSelectionEvents(new Response(body,{headers:{'content-type':'text/event-stream; charset=utf-8'}}),new AbortController().signal,(...args)=>seen.push(args));
  assert.deepEqual(seen,[['selection.patch',{text:'虚构学生甲'},'abc:4']]);
  await assert.rejects(consumeSelectionEvents(new Response('event: selection.patch\ndata: not-json\n\n',{headers:{'content-type':'text/event-stream'}}),new AbortController().signal,()=>assert.fail()),SyntaxError);
});
