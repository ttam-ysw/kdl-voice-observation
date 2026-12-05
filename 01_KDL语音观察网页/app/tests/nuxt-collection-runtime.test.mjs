import test from 'node:test';
import assert from 'node:assert/strict';
import { createCollectionRuntime } from '../frontend-pilot/src/services/collection-runtime.ts';
import { createCollectionSessions } from '../frontend-pilot/src/services/collection-session.ts';
import { createObservationService } from '../frontend-pilot/src/services/observation-service.ts';
import { memoryStore } from './helpers/m017-memory.mjs';
import { openTranscriptionServices as originalRuntime } from '../frontend/local-transcription-service.js';
import { createCaptureLock } from '../frontend/local-capture-lock.js';
const copy = value => structuredClone(value), deferred = () => { let resolve; const promise = new Promise(yes => { resolve = yes; }); return { promise, resolve }; };
const fields = { observer: '虚构观察员', target: '虚构蓝3' };
function navigation() {
  let row = { revision: 0, currentId: null, intent: null };
  return { read: async () => copy(row), async claim(version, intent) { if (row.revision !== version) throw Object.assign(Error('changed'), { code: 'LOCATION_CHANGED' }); row = { revision: version + 1, currentId: intent.id, intent: copy(intent) }; return copy(row); },
    async markCreated(id) { assert.equal(row.currentId,id); if (!row.intent.created) row = { ...row, revision: row.revision + 1, intent: { ...row.intent, created: true } }; return copy(row); }, close() {} };
}
const intent = id => ({ id, fields, createOperation: 'original-create-' + id, startOperation: 'original-start-' + id, resumed: false });
function fixture() { const store = memoryStore(), data = createObservationService(store, { schemaVersion: '1.4' }), nav = navigation(); return { store, data, nav, session: () => createCollectionSessions({ data, navigation: nav }) }; }

test('TS collection session keeps durable navigation intent and exact create/start/endEmpty operations after replacement', async () => {
  const f = fixture(), first = f.session(); assert.deepEqual(await first.locate(), { kind: 'empty' });
  const original = intent('source-a'); await first.prepareStart(original);
  const second = f.session(); assert.deepEqual(await second.locate(), { kind: 'intent', intent: original });
  assert.deepEqual(await second.prepareStart({ ...original, createOperation: 'must-not-replace' }), original);
  await second.create(original.id, fields, original.createOperation); await second.start(original.id, original.startOperation);
  await second.end(original.id); const row = f.store.envelopeFor(original.id);
  assert.deepEqual(row.receipts.map(value => value.operationId), [original.createOperation,original.startOperation,'end-empty-source-a']);
  assert.equal((await second.locate()).session.status, 'ended');
});
test('TS session navigation CAS allows one empty-page claimant and never recovers another capture', async () => {
  const f = fixture(), a = f.session(), b = f.session(); await Promise.all([a.locate(),b.locate()]);
  const results = await Promise.allSettled([a.prepareStart(intent('a')),b.prepareStart(intent('b'))]);
  assert.equal(results.filter(row => row.status === 'fulfilled').length,1);
  const found = await f.nav.read(); await a.create(found.currentId,fields,found.intent.createOperation); await a.start(found.currentId,found.intent.startOperation);
  await f.data.execute(found.currentId,{ type:'beginCapture',operationId:'another-original-capture' });
  const before = f.store.envelopeFor(found.currentId); assert.equal((await f.session().locate()).session.pendingCount,1);
  assert.deepEqual(f.store.envelopeFor(found.currentId),before);
});
test('TS session inspect retries at most four complete CAS snapshots without a write', async () => {
  let reads = 0, lists = 0;
  const nav = { ...navigation(), read: async () => ({ revision: ++reads, currentId:'intent',intent:{...intent('intent')} }) };
  const service = createCollectionSessions({ navigation:nav,data:{ listSessionIds:async()=>{lists++;return[];} } });
  await assert.rejects(service.locate(), { code:'LOCATION_CHANGED' }); assert.equal(reads,8); assert.equal(lists,4);
});
test('ended summary skips audio-byte integrity reads but active summary retains the full original read', async () => {
  const f = fixture(); await f.data.create('ended',{observer:fields.observer,observationTarget:fields.target},'create-ended'); await f.data.execute('ended',{type:'start',operationId:'start-ended'}); await f.data.execute('ended',{type:'end',operationId:'end-ended'});
  let full = 0; const data = { ...f.data,read:async id=>{full++;return f.data.read(id);} }, session=createCollectionSessions({data,navigation:f.nav});
  assert.equal((await session.read('ended')).status,'ended'); assert.equal(full,0);
  await f.data.create('active',{observer:fields.observer,observationTarget:fields.target},'create-active'); await session.read('active'); assert.equal(full,1);
});
test('missing acknowledged sessions, mismatched intent context and multiple unfinished classrooms stay blocked', async () => {
  const f=fixture(),first=f.session();await first.locate();const original=intent('missing-ack');await first.prepareStart(original);await first.create(original.id,fields,original.createOperation);f.store.testEnvelopes.clear();
  await assert.rejects(f.session().locate(),{code:'LOCATION_SESSION_MISSING'});
  const other=fixture(),s=other.session();await s.locate();await s.prepareStart(intent('context-source'));
  await other.data.create('context-source',{observer:'different-context',observationTarget:fields.target},'different-original-create');await assert.rejects(other.session().locate(),{code:'LOCATION_CONTEXT_MISMATCH'});
  await other.data.create('second-source',{observer:fields.observer,observationTarget:fields.target},'second-create');assert.deepEqual(await other.session().locate(),{kind:'ambiguous'});
});
test('independent TS runtime reproduces the retained three-layer navigation and end-operation journey', async () => {
  async function journey(factory) {
    const f=fixture(),options={openStore:async()=>({...f.store,close(){}}),openNavigation:async()=>f.nav,openTasks:async()=>({read:async()=>({}),write:async()=>true,close(){}}),createDataService:()=>f.data,createLedgerExports:()=>({})};
    const adapter=factory(options),runtime=await adapter.get(),sessions=runtime.sessions;
    const initial=await sessions.locate(),original=intent('parity');await sessions.prepareStart(original);await sessions.create(original.id,fields,original.createOperation);await sessions.start(original.id,original.startOperation);
    const active=await sessions.read(original.id);await sessions.end(original.id,'exact-end-operation');const ended=await sessions.locate();
    const envelope=f.store.envelopeFor(original.id);envelope.snapshot.session.startedAt='fixed-time';envelope.snapshot.session.endedAt='fixed-time';for(const receipt of envelope.receipts){if(receipt.result?.occurredAt)receipt.result.occurredAt='fixed-time';}
    await runtime.close?.();return{initial,active:{...active,startedAt:'fixed-time'},ended:{...ended,session:{...ended.session,startedAt:'fixed-time',endedAt:'fixed-time'}},operations:envelope.receipts.map(receipt=>({operationId:receipt.operationId,fingerprint:receipt.fingerprint}))};
  }
  assert.deepEqual(await journey(createCollectionRuntime),await journey(originalRuntime));
});
test('explicit transcription-session end retains the caller operation while returned recording end remains locked endEmpty',async()=>{
  const f=openingFixture(),runtime=await f.factory.get(),original=intent('owned-end');await runtime.sessions.locate();await runtime.sessions.prepareStart(original);await runtime.sessions.create(original.id,fields,original.createOperation);await runtime.sessions.start(original.id,original.startOperation);
  await f.factory.sessions.end(original.id,'exact-owner-end');assert.equal(f.store.envelopeFor(original.id).receipts.at(-1).operationId,'exact-owner-end');await runtime.close();
});
test('returned recording end cannot close a classroom owned by another active capture lock',async()=>{
  const f=openingFixture(),runtime=await f.factory.get(),original=intent('other-writer');await runtime.sessions.locate();await runtime.sessions.prepareStart(original);await runtime.sessions.create(original.id,fields,original.createOperation);await runtime.sessions.start(original.id,original.startOperation);
  const owner=createCaptureLock(original.id);assert.equal(await owner.acquire(),true);const before=f.store.envelopeFor(original.id);
  try{await assert.rejects(runtime.sessions.end(original.id),{code:'CAPTURE_OWNED'});assert.deepEqual(f.store.envelopeFor(original.id),before);}finally{await owner.release();await runtime.close();}
});
function openingFixture({ failTasks = false } = {}) {
  const f = fixture(), events = []; let failures = failTasks ? 1 : 0;
  const factory = createCollectionRuntime({ openStore:async()=>{events.push('open-store');return {...f.store,close(){events.push('close-store');}};}, openNavigation:async()=>{events.push('open-navigation');return{...f.nav,close(){events.push('close-navigation');}};},
    openTasks:async()=>{events.push('open-tasks');if(failures-->0)throw Error('fictional task open failed');return{read:async()=>({}),write:async()=>true,close(){events.push('close-tasks');}};},createDataService:()=>f.data,createLedgerExports:()=>({}) });
  return {...f,factory,events};
}
test('TS runtime stays inert until get, opens once, starts no task and closes its three connections once in reverse', async () => {
  const f=openingFixture();assert.deepEqual(f.events,[]);const [a,b]=await Promise.all([f.factory.get(),f.factory.get()]);assert.equal(a,b);
  assert.deepEqual(f.events,['open-store','open-navigation','open-tasks']);await Promise.all([a.close(),f.factory.close()]);
  assert.deepEqual(f.events.slice(3),['close-tasks','close-navigation','close-store']);await assert.rejects(f.factory.get(),{code:'COLLECTION_RUNTIME_CLOSED'});
});
test('failed task open closes previously acquired connections and get retries with a fresh complete runtime', async () => {
  const f=openingFixture({failTasks:true});await assert.rejects(f.factory.get(),/fictional task open/);
  assert.deepEqual(f.events,['open-store','open-navigation','open-tasks','close-navigation','close-store']);
  const value=await f.factory.get();await value.close();assert.equal(f.events.filter(e=>e==='open-store').length,2);assert.equal(f.events.filter(e=>e==='close-store').length,2);
});
test('runtime close waits for an admitted session read before closing its connection', async () => {
  const f=openingFixture(),runtime=await f.factory.get(),read=deferred(),entered=deferred();
  runtime.data.readMetadata=async()=>{entered.resolve();return read.promise;};
  const work=runtime.sessions.read('slow-source');await entered.promise;const closing=runtime.close();await Promise.resolve();assert.equal(f.events.some(e=>e.startsWith('close-')),false);
  read.resolve({session:{sessionStatus:'ended',sessionId:'slow-source',pendingCaptures:[],activeCapture:null,activeIssues:[],endEligibility:{canEnd:false},recorderReadinessStatus:'not_checked',startedAt:null,endedAt:'2026-10-17'},observationContext:{observer:fields.observer,observationTarget:fields.target},records:[]});
  await work;await closing;assert.deepEqual(f.events.slice(-3),['close-tasks','close-navigation','close-store']);
});
test('closing while an open permission is pending closes the late connection without opening its next dependency', async () => {
  const gate=deferred(),events=[],factory=createCollectionRuntime({openStore:async()=>gate.promise,openNavigation:async()=>{events.push('unexpected-navigation');return navigation();}});
  const opening=factory.get(),closing=factory.close();gate.resolve({close(){events.push('late-store-close');}});
  await assert.rejects(opening,{code:'COLLECTION_RUNTIME_CLOSED'});await closing;assert.deepEqual(events,['late-store-close']);
});
