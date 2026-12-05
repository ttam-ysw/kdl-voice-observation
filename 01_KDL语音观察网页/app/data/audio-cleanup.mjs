import { createAudioExportService } from './audio-export.mjs';
import { createObservationService } from './observation-service.mjs';
import { checkAudioCleanup, confirmedBatch, cleanupKey } from './audio-cleanup-contract.mjs';
import { requireState as need, identifier, digest, canonical, same, DataError } from './value.mjs';
const encode = value => new TextEncoder().encode(canonical(value));
export function createAudioCleanupService(store, { now = () => new Date().toISOString() } = {}) {
  const audio = createAudioExportService(store), data = createObservationService(store);
  function deleted(v, operationId) { const m=checkAudioCleanup(v); return m ? { phase:'deleted', ...structuredClone(m), conflict:Boolean(operationId && operationId!==m.operationId) } : null; }
  async function preview(id) {
    const raw=await store.read(identifier(id)),v=raw.envelope;need(v,'SESSION_NOT_FOUND');
    const old=deleted(v);if(old){need(old.objects.every(o=>!raw.blobs.has(o.key)),'CLEANUP_BYTES_REAPPEARED');return old;}
    const batch=confirmedBatch(v);
    try { await data.read(id); await audio.archive(id,v.audioExport.operationId); }
    catch (error) {
      // Another tab may finish between our envelope read and frozen-byte check.
      const latest=await store.readEnvelope(id);
      if(latest?.audioCleanup)return deleted(latest);
      throw error;
    }
    const objects=[];for(const r of raw.blobs.values())if(cleanupKey(v,r.key)){
      need(r.sessionId===id && r.bytes instanceof Uint8Array && same(await digest(r.bytes),r.checksum),'CLEANUP_BYTES_DAMAGED');
      objects.push({key:r.key,byteLength:r.bytes.byteLength,checksum:r.checksum});
    }
    objects.sort((a,b)=>a.key.localeCompare(b.key));
    need(objects.some(o=>o.key===v.audioExport.archive.key),'CLEANUP_ARCHIVE_MISSING');
    const plan={batch,objects,totalBytes:objects.reduce((n,o)=>n+o.byteLength,0)};
    return {phase:'ready',...plan,planHash:(await digest(encode(plan))).value};
  }
  async function inspect(id){try{return await preview(id);}catch(e){if(/STORAGE|DATABASE/.test(e.code??''))throw e;return {phase:'locked',blockedCode:e.code??'CLEANUP_CHECK_FAILED'};}}
  async function remove(id,operationId,expectedHash,confirmationMethod){
    identifier(operationId); need(operationId.length<=150 && confirmationMethod==='user_confirmed_audio_cleanup','CLEANUP_EXPLICIT_CONFIRMATION_REQUIRED');
    for(let retry=0;retry<12;retry++){
      const v=await store.readEnvelope(identifier(id));need(v,'SESSION_NOT_FOUND');const old=deleted(v,operationId);if(old)return old;
      const plan=await preview(id); if(plan.phase==='deleted')continue;
      need(plan.planHash===expectedHash,'CLEANUP_PLAN_CHANGED');
      const deletedAt=now();need(Number.isFinite(Date.parse(deletedAt)),'INVALID_CLOCK');
      const m={schemaVersion:'M019-1',status:'deleted_after_export',operationId,confirmationMethod,deletedAt,batch:plan.batch,objects:plan.objects,totalBytes:plan.totalBytes};
      const next={...v,version:v.version+1,audioCleanup:m,receipts:[...v.receipts,{operationId:`m019-${operationId}`,fingerprint:await digest(encode(m)),result:m}]};
      if(await store.commitAudioCleanup(id,v.version,next))return deleted(next);
    }
    throw new DataError('CONCURRENT_UPDATE_RETRY_REQUIRED');
  }
  return {inspect,preview,remove};
}
