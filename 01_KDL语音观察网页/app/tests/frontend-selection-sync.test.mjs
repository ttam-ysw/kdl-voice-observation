import test from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';
import { reactive, nextTick } from 'vue';
import { ApiClient } from '../frontend-pilot/src/api.ts';
import { ApiError } from '../frontend-pilot/src/contracts.ts';
import { useClassroomStore } from '../frontend-pilot/src/stores/classroom.ts';
import { createSelectionSync } from '../frontend-pilot/src/services/selection-sync.ts';
import { validateSelectionSnapshot, applySelectionPatch } from '../frontend-pilot/src/services/selection-state.ts';
import { createMemoryCommandJournal } from './fixtures/command-journal.mjs';

const at='2026-10-18T00:00:00Z', protocol='kdl.online.selection-sync.v1';
const member={id:'alice',role:'observer',displayName:'虚构观察员'};
const json=value=>new Response(JSON.stringify(value),{headers:{'content-type':'application/json'}});
const turn=async()=>{await nextTick();await new Promise(resolve=>setImmediate(resolve));};
const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};};
function snapshot(classId='class-a',revision=1) {
  return {protocol,classId,streamGeneration:'fictional-generation',cursor:0,selectionRevision:0,workspaceRevision:revision,calibration:'journal',view:{
    classroom:{id:classId,title:'虚构课堂',status:'open',visibility:'public',plannedStartAt:at,plannedEndAt:'2026-10-18T00:40:00Z',indicatorIds:['U001']},
    students:[{id:'student-a',name:'虚构学生甲',number:'1'},{id:'student-b',name:'虚构学生乙',number:'2'}],
    members:[{memberId:'alice',stage:'practice',observation:{state:'joined'}}],assignments:[],handoffs:[],profiles:[member]}};
}
function patch(previous,studentId='student-a') {
  return {protocol,classId:previous.classId,streamGeneration:previous.streamGeneration,cursor:previous.cursor+1,
    baseSelectionRevision:previous.selectionRevision,selectionRevision:previous.selectionRevision+1,workspaceRevision:previous.workspaceRevision+1,
    changes:{assignments:{upsert:[{studentId,memberId:'alice',version:1,assignedAt:at}],remove:[]}}};
}
function fixture(t, overrides={}) {
  const scope=reactive({epoch:0,actorId:'alice',role:'observer',classId:'class-a'}), snapshots=reactive({}), statuses=[], calls=[], streams=[];
  const store={selectionScope:()=>scope,selectionSnapshots:snapshots,
    async readSelectionSnapshot(id,signal){calls.push(['snapshot',id,signal]);return snapshot(id);},
    async fetchSelectionStream(path,signal){calls.push(['events',path,signal]);let controller;const response=new Response(new ReadableStream({start(value){controller=value;},cancel(){}}),{headers:{'content-type':'text/event-stream'}});streams.push({controller,signal});return response;},
    applySelectionSnapshot(value,id){const valid=validateSelectionSnapshot(value,id);snapshots[id]=valid;return valid;},
    applySelectionPatch(value,id){const valid=applySelectionPatch(snapshots[id],value);snapshots[id]=valid;return valid;},
    setSelectionStatus(id,status,notice){statuses.push({id,status,notice});},
    async getClass(id){calls.push(['legacy',id]);},invalidateClass(id){calls.push(['invalidate',id]);delete snapshots[id];},...overrides};
  const sync=createSelectionSync(store);t.after(()=>sync.destroy());
  function send(event,value,id='',index=streams.length-1){streams[index].controller.enqueue(new TextEncoder().encode(`${id?'id: '+id+'\n':''}event: ${event}\ndata: ${JSON.stringify(value)}\n\n`));}
  const ready=(value=snapshots[scope.classId])=>send('ready',value);
  return {scope,snapshots,statuses,calls,streams,store,sync,send,ready};
}

test('one workspace stream survives UI drafts and closes on scope change without applying old account data',async t=>{
  const f=fixture(t);await turn();f.ready();await turn();assert.equal(f.streams.length,1);
  const draft=reactive({ids:['student-a'],tab:'mine'});draft.tab='all';draft.ids.push('student-b');await turn();
  assert.equal(f.streams.length,1);assert.deepEqual(draft.ids,['student-a','student-b']);
  const original=f.streams[0],previous=f.snapshots['class-a'];f.scope.classId='class-b';await turn();
  assert.equal(original.signal.aborted,true);assert.equal(f.streams.length,2);assert.equal(f.snapshots['class-b'].classId,'class-b');
  assert.deepEqual(f.calls.filter(row=>row[0]==='snapshot').map(row=>row[1]),['class-a','class-b']);
  assert.equal(f.snapshots['class-a'].cursor,previous.cursor);f.sync.destroy();assert.equal(f.streams[1].signal.aborted,true);
});

test('catch-up remains checking until every announced committed delta has applied',async t=>{
  const f=fixture(t);await turn();const first=patch(f.snapshots['class-a']),next=applySelectionPatch(f.snapshots['class-a'],first),second=patch(next,'student-b');
  f.ready({...f.snapshots['class-a'],selectionRevision:2,workspaceRevision:3});await turn();assert.equal(f.statuses.at(-1).status,'checking');
  f.send('selection.patch',first,first.streamGeneration+':'+first.cursor);await turn();assert.equal(f.statuses.at(-1).status,'checking');
  f.send('selection.patch',second,second.streamGeneration+':'+second.cursor);await turn();assert.equal(f.statuses.at(-1).status,'live');
  assert.equal(f.snapshots['class-a'].view.assignments.length,2);assert.equal(f.calls.length,2,'patches update state without a detail reload');
});

test('a skipped cursor does not partly update assignments and only reads a new snapshot to recover',async t=>{
  const f=fixture(t);await turn();const before=f.snapshots['class-a'],bad={...patch(before),cursor:7};
  f.send('selection.patch',bad,bad.streamGeneration+':'+bad.cursor);await turn();
  assert.equal(f.snapshots['class-a'],before);assert.equal(f.statuses.at(-1).status,'polling');
  f.sync.refresh();await turn();assert.equal(f.calls.filter(row=>row[0]==='snapshot').length,2);assert.equal(f.calls.some(row=>row[0]==='legacy'),false);
});

test('a late snapshot from an old role cannot repopulate the new selection',async t=>{
  const pending=deferred();let reads=0;
  const f=fixture(t,{async readSelectionSnapshot(id){return ++reads===1?pending.promise:snapshot(id);}});await turn();
  f.scope.epoch++;f.scope.actorId='bob';f.scope.classId='class-b';await turn();
  pending.resolve(snapshot('class-a'));await turn();assert.equal(f.snapshots['class-a'],undefined);assert.equal(f.snapshots['class-b'].classId,'class-b');
  assert.equal(f.streams.length,1);
});

test('only the explicit missing-route response enables legacy polling; revoked identity never does',async t=>{
  const legacy=fixture(t,{async readSelectionSnapshot(){throw new ApiError('旧服务',404,'NOT_FOUND');}});await turn();
  assert.equal(legacy.calls.filter(row=>row[0]==='legacy').length,1);assert.equal(legacy.statuses.at(-1).status,'polling');legacy.sync.destroy();
  const denied=fixture(t,{async readSelectionSnapshot(){throw new ApiError('权限变化',403,'ONLINE_FORBIDDEN');}});await turn();
  assert.deepEqual(denied.calls,[['invalidate','class-a']]);assert.equal(denied.statuses.at(-1).status,'denied');assert.equal(denied.streams.length,0);
});

test('a failed first read never labels an unverified class as usable polling state',async t=>{
  const f=fixture(t,{async readSelectionSnapshot(){throw new ApiError('临时读取失败',503,'UNAVAILABLE');}});await turn();
  assert.equal(f.statuses.at(-1).status,'error');assert.equal(f.snapshots['class-a'],undefined);assert.equal(f.streams.length,0);
});

test('a late same-version ordinary detail cannot undo an applied delta or clear capture ownership',async()=>{
  setActivePinia(createPinia());const store=useClassroomStore(),pending=deferred(),snap=snapshot(),full={...snap.view.classroom,...snap.view,captureLeases:[{id:'kept-private-lease'}]};delete full.classroom;delete full.profiles;
  store.workspace={protocol:'kdl.online.v1',revision:1,member,members:[member],classes:[{...full,joined:true,canJoin:false,studentCount:2,memberCount:1}],rosters:[],invitations:[],indicators:[]};
  store.details['class-a']=full;store.configure(new ApiClient(()=>pending.promise),createMemoryCommandJournal());store.applySelectionSnapshot(snap,'class-a');
  const read=store.getClass('class-a');const event=patch(snap);store.applySelectionPatch(event,'class-a');
  pending.resolve(json({protocol:'kdl.online.v1',revision:2,classroom:full}));const result=await read;
  assert.equal(result.assignments.length,1);assert.equal(store.details['class-a'].assignments.length,1);assert.deepEqual(store.details['class-a'].captureLeases,[{id:'kept-private-lease'}]);
  store.applySelectionPatch(event,'class-a');assert.equal(store.details['class-a'].assignments.length,1);
  store.clear();assert.deepEqual(store.selectionSnapshots,{});assert.equal(store.selectedId,'');
});

test('a first snapshot cannot discard nonselection fields when the complete initial detail arrives later',async()=>{
  setActivePinia(createPinia());const store=useClassroomStore(),pending=deferred(),snap=snapshot();
  store.configure(new ApiClient(()=>pending.promise),createMemoryCommandJournal());
  const read=store.getClass('class-a');store.applySelectionSnapshot(snap,'class-a');
  const {classroom:info,profiles:_,...collections}=snap.view;
  const complete={...info,...collections,rosterId:'fictional-original-roster',rosterVersion:7,schoolName:'虚构学校',className:'虚构班级',assignmentHistory:[],captureLeases:[{captureId:'fictional-original-lease',active:true}],invitations:[{id:'fictional-original-invitation'}]};
  pending.resolve(json({protocol:'kdl.online.v1',revision:1,classroom:complete}));await read;
  assert.equal(store.details['class-a'].rosterId,complete.rosterId);assert.equal(store.details['class-a'].rosterVersion,7);
  assert.deepEqual(store.details['class-a'].captureLeases,complete.captureLeases);assert.deepEqual(store.details['class-a'].invitations,complete.invitations);
});

test('an own-role delta updates the actual UI identity and invalidates the old role scope immediately',async()=>{
  setActivePinia(createPinia());const store=useClassroomStore(),snap=snapshot();
  store.workspace={protocol:'kdl.online.v1',revision:1,member:{...member},members:[{...member}],classes:[],rosters:[],invitations:[],indicators:[]};
  await turn();store.applySelectionSnapshot(snap,'class-a');const before=store.selectionScope();
  const own={...member,role:'admin',displayName:'虚构新名称'};
  store.applySelectionPatch({...patch(snap),changes:{profiles:{upsert:[own],remove:[]}}},'class-a');
  assert.deepEqual({...store.member},own);assert.equal(store.isAdmin,true);
  assert.equal(store.selectionScope().role,'admin');assert.equal(store.selectionScope().epoch,before.epoch+1);
  assert.deepEqual({...store.workspace.members[0]},own);
});
