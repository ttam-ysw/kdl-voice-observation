import { prepareNine,confirmAndClose } from './browser-write-fence.mjs';
import { openTgmdRepository,TGMD_DATABASE } from '../../frontend-pilot/src/services/tgmd-repository.ts';
import { originWriteFence } from '../../frontend-pilot/src/services/origin-write-fence.ts';
import { createExtendedBrowserBackup,verifyPrivateBrowserBackup,decodePrivateValue,encodePrivateValue,privateBackupHash,tgmdRecoveryBrowserDatabases } from '../../frontend-pilot/src/services/legacy-browser-storage.ts';
import { createConsistentBrowserBackup,verifyConsistentBrowserBackup } from '../../frontend-pilot/src/services/browser-consistent-backup.ts';
import { inspectBrowserRecovery,restoreBrowserRecovery,verifyBrowserRecovery,browserRecoveryRegistryName } from '../../frontend-pilot/src/services/browser-isolated-recovery.ts';

const account='fictional-tgmd-backup-teacher',knownNames=new Set(tgmdRecoveryBrowserDatabases.map(db=>db.name));
const request=req=>new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
let archive,oldV2,oldV3,baseline,expected,fetches=0,microphones=0;
const guarded=()=>({databases:()=>indexedDB.databases(),cmp:(a,b)=>indexedDB.cmp(a,b),open(name,...args){if(knownNames.has(name))throw Error('ORIGINAL_BUSINESS_DATABASE_OPEN_FORBIDDEN');return indexedDB.open(name,...args);}});
async function rows(name,table){
  const db=await request(indexedDB.open(name));
  try {
    const tx=db.transaction(table,'readonly'),done=new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);tx.onerror=()=>{};});
    const values=await request(tx.objectStore(table).getAll());await done;return values;
  }finally{db.close();}
}
async function originalSnapshot(){
  const backup=await createExtendedBrowserBackup();
  return JSON.stringify({databases:backup.databases,missing:backup.missing,metadata:Object.keys(localStorage).sort().map(key=>[key,localStorage.getItem(key)])});
}
async function waitForWritersClosed(){for(let n=0;n<300;n++){if(!(await navigator.locks.query()).held.some(row=>row.name.startsWith('kdl-origin-writer-v1:')))return;await new Promise(done=>setTimeout(done,10));}throw Error('FICTIONAL_TGMD_WRITER_DID_NOT_CLOSE');}

export async function seed(){
  await prepareNine();const previous=await confirmAndClose();
  oldV2=await verifyPrivateBrowserBackup(await createExtendedBrowserBackup());
  const oldMaintenance=await originWriteFence().begin(),oldProof=await oldMaintenance.prove();
  oldV3=await createConsistentBrowserBackup({proof:oldProof});await verifyConsistentBrowserBackup(oldV3);await oldMaintenance.release();
  const repo=await openTgmdRepository();
  const roster={id:'tgmd-roster-fictional-backup',ownerId:account,version:0,schoolName:'虚构备份学校',className:'虚构备份班',archived:false,
    students:[{id:'tgmd-student-fictional-backup',name:'虚构备份学生',number:'001',sex:'unknown',birthDate:''}]};
  const savedRoster={...roster,version:1},first={operationId:'fictional-backup-roster',expectedRevision:0,command:'saveRoster',payload:{roster}};
  const workspace={protocol:'kdl.tgmd.v1',revision:1,rosters:[savedRoster],assessments:[]};
  await repo.save(account,0,workspace,first);await repo.acknowledge(account,account+':'+first.operationId,workspace);
  const at='2026-10-19T01:00:00.000Z',assessment={id:'tgmd-assessment-fictional-backup',ownerId:account,version:0,name:'虚构暂停备份测评',date:'2026-10-19',rosterId:roster.id,rosterVersion:1,
    students:savedRoster.students.map(item=>({...item,scores:[1,0,...Array(98).fill(null)],missing:{'2':'missed-observation'},attendance:'present',note:'虚构暂停后继续评分',cursor:{skill:4,trial:1}})),
    status:'ongoing',archived:false,ruleVersion:'tgmd3-cn-record-20261019',createdAt:at,updatedAt:at,schoolName:roster.schoolName,className:roster.className,teacherName:'虚构评分员'};
  const command={operationId:'fictional-backup-unsubmitted-score',expectedRevision:1,command:'saveAssessment',payload:{assessment}};
  await repo.save(account,1,{...workspace,revision:2,assessments:[{...assessment,version:1}]},command);
  await repo.setView(account,{page:'score',assessmentId:assessment.id,studentId:roster.students[0].id,order:'skill'});
  expected=await repo.read(account);repo.close();await waitForWritersClosed();
  const maintenance=await originWriteFence().begin(),proof=await maintenance.prove();
  archive=await createConsistentBrowserBackup({proof});await verifyConsistentBrowserBackup(archive);baseline=await originalSnapshot();
  const plan=await inspectBrowserRecovery(JSON.stringify(archive),{factory:guarded()});
  globalThis.fetch=()=>{fetches++;throw Error('FICTIONAL_TGMD_BACKUP_NETWORK_FORBIDDEN');};
  if(navigator.mediaDevices)navigator.mediaDevices.getUserMedia=()=>{microphones++;throw Error('FICTIONAL_TGMD_BACKUP_MICROPHONE_FORBIDDEN');};
  return {format:archive.format,storageFormat:archive.storage.format,databases:archive.storage.databases.map(db=>db.name),missing:archive.storage.missing,
    plan,expected,previousPaid:previous.paid,closedNativeWriters:(await navigator.locks.query()).held.filter(row=>row.name.startsWith('kdl-origin-writer-v1:')).length,
    proofScope:proof.scope,oldFormat:oldV2.format,oldConsistentFormat:oldV3.format,oldConsistentStorageFormat:oldV3.storage.format};
}
export async function compatibility(){
  const verifiedV2=await verifyPrivateBrowserBackup(JSON.parse(JSON.stringify(oldV2)));
  const verifiedV3=await verifyConsistentBrowserBackup(JSON.parse(JSON.stringify(oldV3)));
  const oldPlan=await inspectBrowserRecovery(JSON.stringify(oldV3),{factory:guarded()});
  const oldManifest=await restoreBrowserRecovery(JSON.stringify(oldV3),{operationId:'fictional-tgmd-old-v3-recovery',factory:guarded()});
  await verifyBrowserRecovery(JSON.stringify(oldV3),{operationId:oldManifest.operationId,factory:guarded()});
  return {format:verifiedV2.format,v2Databases:verifiedV2.databases.length,v2Missing:verifiedV2.missing,v3StorageFormat:verifiedV3.storage.format,
    oldPlan,oldManifest,unchanged:baseline===await originalSnapshot()};
}
export async function restore(){
  const source=JSON.stringify(archive),manifest=await restoreBrowserRecovery(source,{operationId:'fictional-tgmd-v4-isolated-recovery',factory:guarded()});
  const verified=await verifyBrowserRecovery(source,{operationId:manifest.operationId,factory:guarded()});
  const target=manifest.mapping[TGMD_DATABASE];
  const restored={state:(await rows(target,'workspace'))[0],pending:await rows(target,'outbox'),conflicts:await rows(target,'conflicts')};
  const repeated=await restoreBrowserRecovery(source,{operationId:manifest.operationId,factory:guarded()});
  return {manifest,verified,repeated,restored,expected,unchanged:baseline===await originalSnapshot(),fetches,microphones};
}
export async function rejectCorruptScoring(){
  const copy=JSON.parse(JSON.stringify(archive)),database=copy.storage.databases.find(db=>db.name===TGMD_DATABASE),table=database.tables.find(table=>table.name==='workspace');
  const state=await decodePrivateValue(table.rows[0].value);state.workspace.assessments[0].students[0].scores[2]=2;table.rows[0].value=await encodePrivateValue(state);
  const {sha256:innerHash,...inner}=copy.storage;copy.storage.sha256=await privateBackupHash(new TextEncoder().encode(JSON.stringify(inner)));
  const {sha256:outerHash,...outer}=copy;copy.sha256=await privateBackupHash(new TextEncoder().encode(JSON.stringify(outer)));
  const before=(await indexedDB.databases()).map(row=>row.name).sort();let code;
  try{await restoreBrowserRecovery(JSON.stringify(copy),{operationId:'fictional-invalid-tgmd-score',factory:guarded()});}catch(error){code=error.code;}
  return {code,noDatabaseCreated:JSON.stringify(before)===JSON.stringify((await indexedDB.databases()).map(row=>row.name).sort()),unchanged:baseline===await originalSnapshot()};
}
export async function rejectCorruptOutbox(){
  const copy=JSON.parse(JSON.stringify(archive)),database=copy.storage.databases.find(db=>db.name===TGMD_DATABASE),table=database.tables.find(table=>table.name==='outbox');
  const entry=await decodePrivateValue(table.rows[0].value);entry.body.operationId='forged-original-operation';table.rows[0].value=await encodePrivateValue(entry);
  const {sha256:innerHash,...inner}=copy.storage;copy.storage.sha256=await privateBackupHash(new TextEncoder().encode(JSON.stringify(inner)));
  const {sha256:outerHash,...outer}=copy;copy.sha256=await privateBackupHash(new TextEncoder().encode(JSON.stringify(outer)));
  const before=(await indexedDB.databases()).map(row=>row.name).sort();let code;
  try{await restoreBrowserRecovery(JSON.stringify(copy),{operationId:'fictional-invalid-tgmd-outbox',factory:guarded()});}catch(error){code=error.code;}
  return {code,noDatabaseCreated:JSON.stringify(before)===JSON.stringify((await indexedDB.databases()).map(row=>row.name).sort()),unchanged:baseline===await originalSnapshot()};
}
export async function status(){
  return {unchanged:baseline===await originalSnapshot(),fetches,microphones,registry:(await indexedDB.databases()).some(row=>row.name===browserRecoveryRegistryName),
    originalNames:(await indexedDB.databases()).map(row=>row.name).filter(name=>knownNames.has(name)).sort()};
}
