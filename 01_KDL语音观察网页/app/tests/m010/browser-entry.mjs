import { openObservationStore } from '../../data/indexeddb-store.mjs';
import { createObservationService } from '../../data/observation-service.mjs';
import { scenarios, harness, bytes, metadata, assert, rejects } from './scenarios.mjs';
import { same } from '../../data/value.mjs';
window.m010Snapshots = [];
window.runM010Scenarios = async () => {
  const results = [];
  for (const scenario of scenarios) {
    const store = await openObservationStore({ name: `m010-scenario-${crypto.randomUUID()}` });
    const instrumented = { read: sid => store.read(sid), async commit(sid,v,e,additions) {
      const old = await store.read(sid); const committed = await store.commit(sid,v,e,additions);
      if (committed) window.m010Snapshots.push({ before: old.envelope?.snapshot ?? null, after: structuredClone(e.snapshot) }); return committed;
    } };
    try { await scenario.run(instrumented); results.push({ name:scenario.name, pass:true }); }
    catch (e) { results.push({ name:scenario.name, pass:false, error:e.message }); }
    finally { store.close(); }
  }
  return results;
};
const database = 'm010-persistent-fictional';
const sid = 'm010-persistent';
window.seedM010Persistent = async () => {
  const store = await openObservationStore({ name: database }); const h = harness(store,sid);
  try {
    await h.start(); const a = await h.capture(); await h.command('asrResult',{...a,text:'虚构第一条原话'});
    const r = (await h.service.read(sid)).records[0]; await h.command('edit',{recordId:r.recordId,expectedRevisionCount:0,text:'虚构修订文字'});
    const b = await h.capture(); await h.command('asrProgress',{...b,status:'processing'});
  } finally { store.close(); }
};
window.readM010Persistent = async () => {
  const store = await openObservationStore({ name:database }); const service = createObservationService(store);
  try { const snapshot = await service.read(sid); return { snapshot, bytes:Array.from(await service.readAudio(sid,snapshot.records[0].audioId)) }; }
  finally { store.close(); }
};
window.prepareM010Concurrent = async () => {
  const store = await openObservationStore({ name:database }); const service = createObservationService(store);
  try {
    const snapshot = await service.read(sid);
    const d = snapshot.session.pendingCaptures[0];
    assert(d, 'concurrent test requires unresolved second observation');
    window.m010ConcurrentCommand = {type:'asrResult',operationId:'concurrent-result',draftId:d.draftId,attemptId:d.selectedAttemptId,expectedAsrGeneration:d.errorHistory.length,text:'虚构第二条原话'};
  } finally {store.close();}
};
window.concurrentM010 = async () => {
  const store = await openObservationStore({ name:database }); const service = createObservationService(store);
  try {
    const result = await service.execute(sid,window.m010ConcurrentCommand);
    return {count:result.snapshot.records.length,replayed:result.replayed};
  } finally {store.close();}
};
window.seedDifferentM010 = async () => {
  const store=await openObservationStore({name:'m010-different-race'}),h=harness(store,'different-class');
  try {await h.start();await h.capture();await h.capture();} finally {store.close();}
};
window.prepareDifferentM010 = async index => {
  const store=await openObservationStore({name:'m010-different-race'}),service=createObservationService(store);
  try {
    const s=await service.read('different-class'),d=s.session.pendingCaptures[index];
    window.m010DifferentCommand={type:'asrResult',operationId:`different-${index}`,draftId:d.draftId,attemptId:d.selectedAttemptId,expectedAsrGeneration:d.errorHistory.length,text:`虚构并发记录${index+1}`};
  } finally {store.close();}
};
window.differentM010 = async () => {
  const store=await openObservationStore({name:'m010-different-race'}),service=createObservationService(store);
  try {await service.execute('different-class',window.m010DifferentCommand);} finally {store.close();}
};
window.readDifferentM010 = async () => {
  const store=await openObservationStore({name:'m010-different-race'}),service=createObservationService(store);
  try {const s=await service.read('different-class');return same(s.records.map(r=>r.rawText),['虚构并发记录1','虚构并发记录2']);} finally {store.close();}
};
async function mutateBinary(name, key, kind) {
  const db=await new Promise((resolve,reject)=>{const r=indexedDB.open(name,1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
  try { await new Promise((resolve,reject)=>{
    const tx=db.transaction('bytes','readwrite');tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
    const table=tx.objectStore('bytes');
    if(kind==='missing') table.delete(key);
    else {const r=table.get(key);r.onsuccess=()=>{const row=r.result;row.bytes[0]^=255;table.put(row);};}
  }); } finally {db.close();}
}
window.damageM010 = async kind => {
  const name=`m010-damage-${kind}`,store=await openObservationStore({name});const h=harness(store);
  try {
    await h.start(); const a=await h.capture();await h.command('asrResult',{...a,text:'虚构保留原文'});
    const before=await h.service.read(h.sid),key=before.audioAssets[0].storageKey;
    await mutateBinary(name,key,kind);
    await rejects(()=>h.service.read(h.sid),kind==='missing'?'STORAGE_EXPECTED_DATA_MISSING_ON_RECOVERY':'STORAGE_INTEGRITY_MISMATCH');
    await rejects(()=>h.command('recover'),kind==='missing'?'STORAGE_EXPECTED_DATA_MISSING_ON_RECOVERY':'STORAGE_INTEGRITY_MISMATCH');
    return same((await store.read(h.sid)).envelope.snapshot,before);
  } finally {store.close();}
};
window.quotaM010 = async () => {
  const store=await openObservationStore({name:'m010-quota'}),h=harness(store);await h.start();const ref=await h.begin();
  const before=await h.service.read(h.sid);const original=IDBObjectStore.prototype.add;
  try {
    IDBObjectStore.prototype.add=function(value,...args){if(this.name==='bytes') throw new DOMException('Synthetic quota injection','QuotaExceededError'); return original.call(this,value,...args);};
    await rejects(()=>h.command('stageAudio',{...ref,bytes,metadata}),'STORAGE_WRITE_FAILED');
    return same(await h.service.read(h.sid),before) && (await store.read(h.sid)).blobs.size===0;
  } finally {IDBObjectStore.prototype.add=original;store.close();}
};
window.damageUnverifiedM010 = async () => {
  for(const kind of ['missing','corrupt']) {
    const name=`m010-unverified-${kind}`,store=await openObservationStore({name}),h=harness(store);
    try {
      await h.start();const ref=await h.begin();await h.command('stageAudio',{...ref,bytes,metadata});
      await mutateBinary(name,`temp/${h.sid}/${ref.attemptId}`,kind);
      await rejects(()=>h.command('verifyAudio',ref),kind==='missing'?'STORAGE_EXPECTED_DATA_MISSING_ON_RECOVERY':'STORAGE_INTEGRITY_MISMATCH');
      const {envelope}=await store.read(h.sid);assert(envelope.snapshot.records.length===0&&envelope.snapshot.session.activeCapture.phase==='saving','failed readback retains front capture');
    } finally {store.close();}
  }
  return true;
};
window.readFailureM010 = async () => {
  const store=await openObservationStore({name:'m010-read-failure'}),h=harness(store);await h.start();
  const original=IDBObjectStore.prototype.get;
  try {
    IDBObjectStore.prototype.get=function(...args){const r=original.apply(this,args);if(this.name==='sessions')this.transaction.abort();return r;};
    await rejects(()=>h.service.read(h.sid),'STORAGE_READ_FAILED');return true;
  } finally {IDBObjectStore.prototype.get=original;store.close();}
};
window.finishM010 = async () => {
  const store=await openObservationStore({name:database}),service=createObservationService(store);
  try {const result=await service.execute(sid,{type:'end',operationId:'end-persistent'});return result.snapshot.session.sessionStatus==='ended'&&result.snapshot.records[0].revisionHistory.length===1;}
  finally {store.close();}
};
window.endedM010 = async () => {
  const store=await openObservationStore({name:database}),service=createObservationService(store);
  try {
    await service.execute(sid,{type:'recover',operationId:'recover-ended'});
    await rejects(()=>service.execute(sid,{type:'beginCapture',operationId:'forbidden-reopen'}),'SESSION_NOT_OBSERVING');
    const s=await service.read(sid);return s.session.sessionStatus==='ended'&&s.records[0].revisionHistory.length===1;
  } finally {store.close();}
};
window.m010Ready = true;
