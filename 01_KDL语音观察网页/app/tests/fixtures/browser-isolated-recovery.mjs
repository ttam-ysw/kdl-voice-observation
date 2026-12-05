import { createApp } from 'vue';
import BrowserMaintenance from '../../frontend-pilot/src/components/BrowserMaintenance.vue';
import { createBrowserMaintenanceControl } from '../../frontend-pilot/src/services/browser-maintenance-control.ts';
import { beginOriginQuiescence } from '../../frontend-pilot/src/services/origin-write-fence.ts';
import { createConsistentBrowserBackup } from '../../frontend-pilot/src/services/browser-consistent-backup.ts';
import { createExtendedBrowserBackup, recoveryBrowserDatabases, privateBackupHash } from '../../frontend-pilot/src/services/legacy-browser-storage.ts';
import { inspectBrowserRecovery, restoreBrowserRecovery, verifyBrowserRecovery, readBrowserRecoveryManifest, browserRecoveryRegistryName } from '../../frontend-pilot/src/services/browser-isolated-recovery.ts';
import { prepareNine, confirmAndClose } from './browser-write-fence.mjs';
let source, baseline, app, fetches = 0, microphones = 0;
const originalNames = new Set(recoveryBrowserDatabases.map(db => db.name));
const request = req => new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
async function transaction(name,table,mode,work){const db=await request(indexedDB.open(name));try{const tx=db.transaction(table,mode),done=new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);tx.onerror=()=>{};});done.catch(()=>{});const result=await work(tx.objectStore(table));await done;return result;}finally{db.close();}}
const guarded = () => ({databases:()=>indexedDB.databases(),cmp:(a,b)=>indexedDB.cmp(a,b),open(name,...args){if(originalNames.has(name))throw Error('ORIGINAL_DATABASE_OPEN_FORBIDDEN');return indexedDB.open(name,...args);}});
async function originals(){const backup=await createExtendedBrowserBackup();return JSON.stringify({databases:backup.databases,missing:backup.missing,metadata:Object.keys(localStorage).sort().map(key=>[key,localStorage.getItem(key)])});}
export async function seed(all = true) {
  if(all){await prepareNine();await confirmAndClose();
    await transaction('kdl-m014-tasks-v1','sessions','readwrite',async table=>{const rows=await request(table.getAll()),row=rows[0];row.tasks.push({id:'fictional-unknown-task',draftId:'fictional-unknown-draft',attemptId:'fictional-original-attempt',generation:7,state:'unknown',ticket:'fictional-original-ticket',metadata:{asrJobId:'fictional-original-asr-job'},futureField:{retained:true}});table.put(row);});
    await transaction('kdl-command-journal-v1','commands','readwrite',async table=>{const rows=await request(table.getAll()),row=rows[0];row.status='unknown';row.slotKey=JSON.stringify([row.actorId,row.family,row.resource,row.slot]);table.put(row);});
  }
  const maintenance=await beginOriginQuiescence(),proof=await maintenance.prove();source=JSON.stringify(await createConsistentBrowserBackup({proof}));baseline=await originals();
  globalThis.fetch=()=>{fetches++;throw Error('NETWORK_DISPATCH_FORBIDDEN');};
  if(navigator.mediaDevices)navigator.mediaDevices.getUserMedia=()=>{microphones++;throw Error('MICROPHONE_FORBIDDEN');};
  return {source,plan:await inspectBrowserRecovery(source,{factory:guarded()}),names:(await indexedDB.databases()).map(row=>row.name).sort()};
}
export async function mount(){app=createApp(BrowserMaintenance,{control:createBrowserMaintenanceControl()});app.mount(document.querySelector('#mount'));return {mounted:true};}
export async function restore(operationId='fictional-recovery-operation',namespaceId){return restoreBrowserRecovery(source,{operationId,factory:guarded(),...(namespaceId?{createNamespaceId:()=>namespaceId}:{})});}
export async function verify(operationId='fictional-recovery-operation'){return verifyBrowserRecovery(source,{operationId,factory:guarded()});}
export async function status(){return {unchanged:baseline===await originals(),fetches,microphones,names:(await indexedDB.databases()).map(row=>row.name).sort()};}
export async function rejectCorruption(){const corrupt=JSON.parse(source);corrupt.storage.databases[0].tables[0].rows[0].value={kind:'null'};const before=(await indexedDB.databases()).map(row=>row.name).sort();let code;try{await restoreBrowserRecovery(JSON.stringify(corrupt),{operationId:'fictional-corrupt',factory:guarded()});}catch(error){code=error.code;}const after=(await indexedDB.databases()).map(row=>row.name).sort();return {code,unchanged:JSON.stringify(before)===JSON.stringify(after)};}
export async function rejectHash(){let code;try{await restoreBrowserRecovery(source,{operationId:'fictional-hash',expectedFileSha256:'a'.repeat(64),factory:guarded()});}catch(error){code=error.code;}return {code,registryExists:(await indexedDB.databases()).some(row=>row.name===browserRecoveryRegistryName)};}
export async function rejectRehashedDuplicateKey(){const copy=JSON.parse(source),table=copy.storage.databases.find(db=>db.name==='kdl-observation-data-v1').tables.find(table=>table.name==='bytes');table.rows.push(structuredClone(table.rows[0]));const {sha256:oldInner,...inner}=copy.storage;copy.storage.sha256=await privateBackupHash(new TextEncoder().encode(JSON.stringify(inner)));const {sha256:oldOuter,...outer}=copy;copy.sha256=await privateBackupHash(new TextEncoder().encode(JSON.stringify(outer)));const before=(await indexedDB.databases()).map(row=>row.name).sort();let code;try{await restoreBrowserRecovery(JSON.stringify(copy),{operationId:'fictional-duplicate-key',factory:guarded()});}catch(error){code=error.code;}return {code,unchanged:JSON.stringify(before)===JSON.stringify((await indexedDB.databases()).map(row=>row.name).sort())};}
export async function manifests(){if(!(await indexedDB.databases()).some(row=>row.name===browserRecoveryRegistryName))return [];return transaction(browserRecoveryRegistryName,'restores','readonly',table=>request(table.getAll()));}
export async function collision(){const namespaceId='00000000-0000-4000-8000-000000000001',name='kdl-isolated-recovery-'+namespaceId+'-'+JSON.parse(source).storage.databases[0].name;const db=await request(indexedDB.open(name,1));db.close();let code;try{await restore('fictional-collision',namespaceId);}catch(error){code=error.code;}return {code,manifest:await readBrowserRecoveryManifest('fictional-collision'),name};}
export async function quotaFailure(){const namespaceId='00000000-0000-4000-8000-000000000002',second=JSON.parse(source).storage.databases[1].name,add=IDBObjectStore.prototype.add;let errorManifest,code;
  IDBObjectStore.prototype.add=function(...args){if(this.transaction.db.name==='kdl-isolated-recovery-'+namespaceId+'-'+second)throw new DOMException('Fictional quota failure','QuotaExceededError');return add.apply(this,args);};
  try{await restore('fictional-quota',namespaceId);}catch(error){code=error.code;errorManifest=error.manifest;}finally{IDBObjectStore.prototype.add=add;}
  const before=(await indexedDB.databases()).map(row=>row.name).sort(),repeated=await restore('fictional-quota',namespaceId),after=(await indexedDB.databases()).map(row=>row.name).sort();
  return {code,errorManifest,repeated,unchangedOnRetry:JSON.stringify(before)===JSON.stringify(after),retained:await readBrowserRecoveryManifest('fictional-quota')};
}
export async function readUnknown(manifest){const task=await transaction(manifest.mapping['kdl-m014-tasks-v1'],'sessions','readonly',table=>request(table.getAll()));const command=await transaction(manifest.mapping['kdl-command-journal-v1'],'commands','readonly',table=>request(table.getAll()));return {task:task[0].tasks.find(row=>row.id==='fictional-unknown-task'),command:command[0],metadata:manifest.metadataArchive};}
export async function tamperTarget(manifest){await transaction(manifest.mapping['kdl-fusion-workbench-v1'],'accounts','readwrite',async table=>{const cursor=await request(table.openCursor()),value=cursor.value;value.retainedOriginalOperation='changed-only-in-isolation';cursor.update(value);});let code;try{await verifyBrowserRecovery(source,{operationId:manifest.operationId,factory:guarded()});}catch(error){code=error.code;}return {code};}
export async function sameOperationConflict(operationId){let code;try{await restoreBrowserRecovery(source+' ',{operationId,factory:guarded()});}catch(error){code=error.code;}return {code};}
export async function rejectManifestPrototypeKey(manifest){await transaction(browserRecoveryRegistryName,'restores','readwrite',async table=>{const row=await request(table.get(manifest.operationId));row.mapping=Object.fromEntries([...Object.entries(row.mapping),['__proto__','kdl-observation-data-v1']]);table.put(row);});let code;try{await verifyBrowserRecovery(source,{operationId:manifest.operationId,factory:guarded()});}catch(error){code=error.code;}return {code};}
export async function fileHash(){return privateBackupHash(new TextEncoder().encode(source));}
export function exportState(){return {source,baseline};}
export async function reopenUi(state){source=state.source;baseline=state.baseline;globalThis.fetch=()=>{fetches++;throw Error('NETWORK_DISPATCH_FORBIDDEN');};if(navigator.mediaDevices)navigator.mediaDevices.getUserMedia=()=>{microphones++;throw Error('MICROPHONE_FORBIDDEN');};return mount();}
export function shutdown(){app?.unmount();}
