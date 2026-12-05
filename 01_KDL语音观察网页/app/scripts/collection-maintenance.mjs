import { readFile, lstat } from 'node:fs/promises';
import { resolve, isAbsolute, parse, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureNoLinks } from './files.mjs';
import { openWriterMaintenance } from '../backend/core/writer-maintenance.mjs';
import { createConsistentCollectionBackup, verifyConsistentCollectionBackup, restoreConsistentCollectionBackup } from '../backend/core/collection-consistent-backup.mjs';
import { openWriterInventory, readWriterInventoryStatus, withWriterInventoryReview, withReadOnlyControlDatabase } from '../backend/core/writer-inventory.mjs';
import { inspectCollectionStop, assessCollectionStop } from '../backend/core/writer-stop-verification.mjs';
import { withSqliteStorageFence } from '../backend/core/sqlite-storage-fence.mjs';
import { createCollectionCohortBackup, createVerifiedCollectionCohortBackup, verifyCollectionCohortBackup, restoreCollectionCohortBackup, preflightCollectionCohortBackup } from '../backend/core/collection-cohort-backup.mjs';
import { rehearseCollectionCohortRecovery, verifyCollectionCohortRecovery } from '../backend/core/collection-recovery-rehearsal.mjs';
import { verifyCollectionSystemBackup, restoreCollectionSystemBackup, verifyRestoredCollectionSystemBackup } from '../backend/core/collection-system-backup.mjs';

/** Local private operator tool. A request binds paths, never asserts stopped=true.
 * Existing participants must actually settle and relinquish their real locks.
 * No command selects a release, restarts a service or calls a provider.
 * @param {unknown} input */
export async function runCollectionMaintenance(input) {
  const request = /** @type {Record<string, unknown>|null} */ (input);
  if (!request || Array.isArray(request) || typeof request.action !== 'string') throw Error('MAINTENANCE_REQUEST_INVALID');
  if (['system-verify', 'system-restore', 'system-recovery-verify'].includes(request.action)) {
    const restoring = request.action === 'system-restore', recovered = request.action === 'system-recovery-verify';
    if (Object.keys(request).some(key => !['action', 'directory', ...(restoring ? ['targetDirectory'] : []),
      recovered ? 'expectedReceiptSha256' : 'expectedManifestSha256'].includes(key)) || typeof request.directory !== 'string')
      throw Error('MAINTENANCE_REQUEST_INVALID');
    if (recovered) {
      if (typeof request.expectedReceiptSha256 !== 'string') throw Error('MAINTENANCE_REQUEST_INVALID');
      return verifyRestoredCollectionSystemBackup({ directory: request.directory, expectedReceiptSha256: request.expectedReceiptSha256 });
    }
    if (typeof request.expectedManifestSha256 !== 'string') throw Error('MAINTENANCE_REQUEST_INVALID');
    if (restoring) {
      if (typeof request.targetDirectory !== 'string') throw Error('MAINTENANCE_REQUEST_INVALID');
      return restoreCollectionSystemBackup({ directory: request.directory, targetDirectory: request.targetDirectory, expectedManifestSha256: request.expectedManifestSha256 });
    }
    return verifyCollectionSystemBackup({ directory: request.directory, expectedManifestSha256: request.expectedManifestSha256 });
  }
  if (request.action === 'cohort-rehearse' || request.action === 'recovery-verify') {
    const verify=request.action==='recovery-verify';
    if(Object.keys(request).some(key=>![ 'action','directory',...(verify?['expectedReceiptSha256']:['targetDirectory','expectedManifestSha256'])].includes(key))
      || typeof request.directory!=='string')throw Error('MAINTENANCE_REQUEST_INVALID');
    if(verify) {
      if(typeof request.expectedReceiptSha256!=='string')throw Error('MAINTENANCE_REQUEST_INVALID');
      return verifyCollectionCohortRecovery({directory:request.directory,expectedReceiptSha256:request.expectedReceiptSha256});
    }
    if(typeof request.targetDirectory!=='string'||typeof request.expectedManifestSha256!=='string')throw Error('MAINTENANCE_REQUEST_INVALID');
    return rehearseCollectionCohortRecovery({directory:request.directory,targetDirectory:request.targetDirectory,expectedManifestSha256:request.expectedManifestSha256});
  }
  if (request.action === 'stop-status' || request.action === 'stop-verify') {
    const allowed = ['action','registry','inventory','dataNamespace','origin','operationId',...(request.action==='stop-verify'?['expectedRevision','timeoutMs','externalSqlitePaths']:[])];
    if (Object.keys(request).some(k=>!allowed.includes(k)) || !request.registry || typeof request.registry!=='object' || Array.isArray(request.registry)
      || !request.inventory || typeof request.inventory!=='object' || Array.isArray(request.inventory) || typeof request.dataNamespace!=='string' || typeof request.origin!=='string'
      || request.operationId!==undefined && typeof request.operationId!=='string') throw Error('MAINTENANCE_REQUEST_INVALID');
    const registryOptions=/** @type {Parameters<typeof openWriterInventory>[0]} */(request.registry);
    const inventory=/** @type {import('../backend/core/writer-maintenance.mjs').MaintenanceInventory} */(request.inventory);
    // All identity/path/schema checks precede creating a review or draining a
    // runtime. Read-only inspection never initializes missing control files.
    let inspected;
    try { inspected=inspectCollectionStop({registry:registryOptions,inventory,dataNamespace:request.dataNamespace,origin:request.origin,operationId:/** @type {string|undefined} */(request.operationId)}); }
    catch(error) {
      if (/** @type {{code?:string}} */(error).code!=='WRITER_INVENTORY_REVIEW_NOT_FOUND') throw error;
      inspected=inspectCollectionStop({registry:registryOptions,inventory,dataNamespace:request.dataNamespace,origin:request.origin});
    }
    if(request.action==='stop-status') return inspected;
    if(typeof request.operationId!=='string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/.test(request.operationId)
      || request.expectedRevision!==undefined && (!Number.isSafeInteger(request.expectedRevision) || Number(request.expectedRevision)<0)
      || request.timeoutMs!==undefined && (!Number.isSafeInteger(request.timeoutMs) || Number(request.timeoutMs)<0 || Number(request.timeoutMs)>300000)) throw Error('MAINTENANCE_REQUEST_INVALID');
    const saved=readWriterInventoryStatus(registryOptions);
    if(request.expectedRevision!==undefined && request.expectedRevision!==saved.revision) throw Error('WRITER_INVENTORY_REVISION_CONFLICT');
    const paths=/** @type {string[]} */(request.externalSqlitePaths??[]);
    const pathKey=/** @param {string} value */value=>process.platform==='win32'?resolve(value).toLowerCase():resolve(value);
    if(!Array.isArray(paths) || paths.length>64 || paths.some(value=>typeof value!=='string'||!isAbsolute(value)) || new Set(paths.map(pathKey)).size!==paths.length)throw Error('STOP_EXTERNAL_PATH_INVALID');
    const registered=new Set(saved.participants.filter(value=>value.kind==='external-process'&&value.protocol==='sqlite-only').flatMap(value=>value.resourcePaths??[]).map(pathKey));
    for(const path of paths) {
      if(!registered.has(pathKey(path)))throw Error('STOP_EXTERNAL_PATH_NOT_REGISTERED');
      await ensureNoLinks(parse(resolve(path)).root,resolve(path)); const info=await lstat(path);
      if(!info.isFile()||info.nlink!==1)throw Error('STOP_EXTERNAL_PATH_INVALID');
      withReadOnlyControlDatabase(path,db=>{db.prepare('PRAGMA schema_version').get();});
    }
    if (inventory.budgetPath) {
      const normalized=resolve(inventory.budgetPath), root=resolve(inventory.stateDirectory);
      // Keep the existing external-budget refusal; SQL verification does not
      // change the runtime's original budget authorization/binding.
      const part=relative(root,normalized);
      if(isAbsolute(part)||part==='..'||part.startsWith('..'+sep))throw Error('UNVERIFIED_EXTERNAL_BUDGET_WRITERS');
    }
    if(inspected.backend.phase==='uninitialized')return inspected;
    if(inspected.backend.phase!=='running'&&inspected.backend.operationId!==request.operationId)throw Error('MAINTENANCE_OPERATION_CONFLICT');
    const registry=openWriterInventory(registryOptions);
    try {
      const review=registry.beginReview({operationId:request.operationId,expectedRevision:/** @type {number|undefined} */(request.expectedRevision)});
      const checked=await withWriterInventoryReview(review,async()=>{
        const maintenance=openWriterMaintenance({inventory,dataNamespace:/** @type {string} */(request.dataNamespace),origin:/** @type {string} */(request.origin)});
        try {
          let proof;
          try { proof=await maintenance.freeze({operationId:review.operationId,timeoutMs:/** @type {number|undefined} */(request.timeoutMs),reconcileFrozen:true}); }
          catch(error) {
            if(/** @type {{code?:string}} */(error).code!=='MAINTENANCE_WRITERS_UNRESOLVED')throw error;
            const report=await assessCollectionStop({review,inventory});
            report.codes.push('MAINTENANCE_WRITERS_UNRESOLVED');return report;
          }
          const assess=/** @param {unknown} [sqliteProof] */async sqliteProof=>assessCollectionStop({review,inventory,backendProof:proof,sqliteProof});
          return paths.length ? await withSqliteStorageFence({paths,work:assess}) : await assess();
        } finally { maintenance.close(); }
      });
      // All OS/SQL locks below have been released when this function returns.
      // Preserve the result as a historical check, never a live capability.
      return {...checked,verifiedWhileLocked:checked.liveProofHeld,liveProofHeld:false,inspectionOnly:true,liveAuthority:false,
        nextActions:[...new Set([...checked.nextActions,'REACQUIRE_ORIGINAL_LIVE_LOCKS_INSIDE_PROTECTED_ACTION','DO_NOT_REUSE_SERIALIZED_REPORT_AS_AUTHORITY'])]};
    } finally { registry.close(); }
  }
  if (['inventory-enroll','inventory-status','inventory-review'].includes(request.action)) {
    if(Object.keys(request).some(key=>!['action','registry','operationId','participant','expectedRevision'].includes(key)) || !request.registry || typeof request.registry!=='object' || Array.isArray(request.registry)) throw Error('MAINTENANCE_REQUEST_INVALID');
    const registry=openWriterInventory(/** @type {Parameters<typeof openWriterInventory>[0]} */(request.registry));
    try {
      if(request.action==='inventory-status') return {status:'WRITER_INVENTORY_STATUS',...registry.status()};
      if(typeof request.operationId!=='string')throw Error('MAINTENANCE_REQUEST_INVALID');
      if(request.action==='inventory-enroll')return {status:'WRITER_INVENTORY_ENROLLED',...registry.register({operationId:request.operationId,participant:/** @type {import('../backend/core/writer-inventory.mjs').WriterInventoryParticipant} */(request.participant)})};
      return {status:'WRITER_INVENTORY_REVIEWED',review:registry.beginReview({operationId:request.operationId,expectedRevision:/** @type {number|undefined} */(request.expectedRevision)}),wholeSystemConsistency:false};
    } finally { registry.close(); }
  }
  if(request.action==='cohort-verify'||request.action==='cohort-restore') {
    if(Object.keys(request).some(key=>!['action','directory','targetDirectory','expectedManifestSha256'].includes(key)) || typeof request.directory!=='string' || typeof request.expectedManifestSha256!=='string')throw Error('MAINTENANCE_REQUEST_INVALID');
    if(request.action==='cohort-verify')return verifyCollectionCohortBackup({directory:request.directory,expectedManifestSha256:request.expectedManifestSha256});
    if(typeof request.targetDirectory!=='string')throw Error('MAINTENANCE_REQUEST_INVALID');
    return restoreCollectionCohortBackup({directory:request.directory,targetDirectory:request.targetDirectory,expectedManifestSha256:request.expectedManifestSha256});
  }
  if (request.action === 'verify') {
    if (Object.keys(request).some(key => !['action','directory','expectedManifestSha256'].includes(key)) || typeof request.directory !== 'string') throw Error('MAINTENANCE_REQUEST_INVALID');
    return verifyConsistentCollectionBackup({ directory: request.directory, expectedManifestSha256: /** @type {string|undefined} */ (request.expectedManifestSha256) });
  }
  if (request.action === 'restore') {
    if (Object.keys(request).some(key => !['action','directory','targetDirectory','expectedManifestSha256'].includes(key))
      || typeof request.directory !== 'string' || typeof request.targetDirectory !== 'string' || typeof request.expectedManifestSha256 !== 'string') throw Error('MAINTENANCE_REQUEST_INVALID');
    return restoreConsistentCollectionBackup({ directory: request.directory, targetDirectory: request.targetDirectory, expectedManifestSha256: request.expectedManifestSha256 });
  }
  if (!['initialize','backup','resume-admission','cohort-backup','cohort-backup-verified'].includes(request.action) || Object.keys(request).some(key => !['action','inventory','dataNamespace','origin','operationId','targetDirectory','timeoutMs','scope',...(request.action==='cohort-backup'||request.action==='cohort-backup-verified'?['registry','browserSnapshots','externalSqlitePaths','expectedRevision']:[])].includes(key))
    || !request.inventory || typeof request.inventory !== 'object' || Array.isArray(request.inventory) || typeof request.dataNamespace !== 'string' || typeof request.origin !== 'string') throw Error('MAINTENANCE_REQUEST_INVALID');
  const inventory = /** @type {import('../backend/core/writer-maintenance.mjs').MaintenanceInventory} */ (request.inventory);
  if (Object.keys(inventory).some(key => !['stateDirectory','budgetPath','authorizationPath','activationPath','ackDatabasePath'].includes(key))) throw Error('MAINTENANCE_REQUEST_INVALID');
  if(request.action==='cohort-backup'||request.action==='cohort-backup-verified') {
    const strict=request.action==='cohort-backup-verified';
    if(!request.registry || typeof request.registry!=='object' || Array.isArray(request.registry) || typeof request.operationId!=='string' || typeof request.targetDirectory!=='string'
      || request.timeoutMs!==undefined && (!Number.isSafeInteger(request.timeoutMs) || Number(request.timeoutMs)<0 || Number(request.timeoutMs)>300000))throw Error('MAINTENANCE_REQUEST_INVALID');
    if(request.scope!==undefined && request.scope!=='owned-managed-cohort')throw Error('UNVERIFIED_LEGACY_OR_OFFLINE_WRITERS');
    if(strict) {
      const inspected=inspectCollectionStop({registry:/** @type {Parameters<typeof openWriterInventory>[0]} */(request.registry),inventory,dataNamespace:request.dataNamespace,origin:request.origin});
      if(inspected.backend.phase==='uninitialized')throw Error('MAINTENANCE_PROTOCOL_NOT_INITIALIZED');
      if(request.expectedRevision!==undefined&&(!Number.isSafeInteger(request.expectedRevision)||Number(request.expectedRevision)<0))throw Error('MAINTENANCE_REQUEST_INVALID');
    }
    const registry=openWriterInventory(/** @type {Parameters<typeof openWriterInventory>[0]} */(request.registry));
    try {
      const review=registry.beginReview({operationId:request.operationId,expectedRevision:/** @type {number|undefined} */(request.expectedRevision)});
      const options={review,inventory,dataNamespace:request.dataNamespace,origin:request.origin,targetDirectory:request.targetDirectory,
        browserSnapshots:/** @type {Parameters<typeof createCollectionCohortBackup>[0]['browserSnapshots']} */(request.browserSnapshots),
        externalSqlitePaths:/** @type {string[]|undefined} */(request.externalSqlitePaths)};
      return await withWriterInventoryReview(review,async()=>{
        await preflightCollectionCohortBackup(options);
        const maintenance=openWriterMaintenance({inventory,dataNamespace:options.dataNamespace,origin:options.origin});
        try {
          const proof=await maintenance.freeze({operationId:review.operationId,timeoutMs:/** @type {number|undefined} */(request.timeoutMs),reconcileFrozen:strict});
          return await (strict?createVerifiedCollectionCohortBackup:createCollectionCohortBackup)({proof,review,targetDirectory:options.targetDirectory,browserSnapshots:options.browserSnapshots,externalSqlitePaths:options.externalSqlitePaths});
        } finally { maintenance.close(); }
      });
    } finally { registry.close(); }
  }
  const maintenance = openWriterMaintenance({ inventory, dataNamespace: request.dataNamespace, origin: request.origin });
  try {
    if (request.action === 'initialize') return { status: 'MAINTENANCE_PROTOCOL_INITIALIZED', scope: 'owned-managed-cohort', wholeSystemConsistency: false, productionSelected: false };
    if (typeof request.operationId !== 'string' || request.action === 'backup' && typeof request.targetDirectory !== 'string') throw Error('MAINTENANCE_REQUEST_INVALID');
    const proof = await maintenance.freeze({ operationId: request.operationId, timeoutMs: /** @type {number|undefined} */ (request.timeoutMs),
      scope: /** @type {'owned-managed-cohort'|'all-writers'|undefined} */ (request.scope), reconcileFrozen: request.action === 'resume-admission' });
    if (request.action === 'resume-admission') { maintenance.resume(proof); return { status: 'MAINTENANCE_ADMISSION_REOPENED', automaticallyStarted: false, productionSelected: false }; }
    return await createConsistentCollectionBackup({ proof, targetDirectory: /** @type {string} */ (request.targetDirectory) });
  } finally { maintenance.close(); /* Durable phase remains frozen on success or backup failure. */ }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 4 || process.argv[2] !== '--request' || !isAbsolute(process.argv[3])) throw Error('MAINTENANCE_ARGUMENT_INVALID');
    const path = resolve(process.argv[3]); await ensureNoLinks(parse(path).root,path);
    const info = await lstat(path); if (!info.isFile() || info.size > 16384) throw Error('MAINTENANCE_REQUEST_INVALID');
    const request=JSON.parse(await readFile(path,'utf8'));
    const result = await runCollectionMaintenance(request);
    // Metadata-only reports are useful to the operator; original text, account
    // hashes, credentials and backup bodies never enter stdout. This JSON is a
    // historical check record, not a reusable capability after the CLI exits.
    const status = /** @type {{status?:string,manifestSha256?:string,schema?:string}} */ (result);
    if (['inventory-enroll','inventory-status','inventory-review','stop-status','stop-verify'].includes(request.action)) {
      const copy=JSON.parse(JSON.stringify(result));
      copy.productionSelected=false;copy.automaticRetry=false;copy.liveAuthority=false;
      if(copy.schema==='kdl.collection.stop-verification.v1') {
        copy.verifiedWhileLocked=copy.verifiedWhileLocked===true||copy.liveProofHeld===true;copy.liveProofHeld=false;copy.inspectionOnly=true;
        copy.nextActions=[...new Set([...copy.nextActions,'REACQUIRE_ORIGINAL_LIVE_LOCKS_INSIDE_PROTECTED_ACTION','DO_NOT_REUSE_SERIALIZED_REPORT_AS_AUTHORITY'])];
        if(copy.status==='STOP_VERIFICATION_BLOCKED')process.exitCode=2;
      }
      console.log(JSON.stringify(copy));
    } else if(['cohort-backup-verified','cohort-rehearse','recovery-verify'].includes(request.action)) {
      const detail=/** @type {{receiptSha256?:string,captureVerification?:unknown,receipt?:{sourceManifestSha256:string,scope:string,wholeSystemConsistency:false}}} */(result);
      console.log(JSON.stringify({status:status.status??(detail.receipt?'ISOLATED_RECOVERY_VERIFIED':'ENUMERATED_BACKUP_VERIFIED'),manifestSha256:status.manifestSha256,receiptSha256:detail.receiptSha256,captureVerification:detail.captureVerification,
        sourceManifestSha256:detail.receipt?.sourceManifestSha256,scope:detail.receipt?.scope,wholeSystemConsistency:false,productionSelected:false,automaticallyStarted:false,automaticRetry:false,liveAuthority:false}));
    } else console.log(JSON.stringify({ status: status.status ?? 'MAINTENANCE_COMPLETE', manifestSha256: status.manifestSha256, productionSelected: false }));
  } catch (error) {
    const code = /** @type {{code?:string,message?:string}} */ (error);
    console.error(JSON.stringify({ status: 'MAINTENANCE_NOT_COMPLETE', code: /^[A-Z_]+$/.test(code.code ?? code.message ?? '') ? code.code ?? code.message : 'MAINTENANCE_FAILED', automaticRetry: false, productionSelected: false }));
    process.exitCode=1;
  }
}
