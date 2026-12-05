import { interviewLiveJournal } from './interview-transcription.ts';
import { interviewSpeechJournal } from './interview-iflytek.ts';
import type { InterviewSession } from './interview-types.ts';
import { assertLiveOriginWriteProof, withLiveOriginWriteProof } from './origin-write-fence.ts';
import type { OriginWriteProof } from './origin-write-fence.ts';
import { createExtendedBrowserBackup, verifyPrivateBrowserBackup, streamRecoveryBrowserDatabases, decodePrivateValue, privateBackupHash } from './legacy-browser-storage.ts';
import { validateAudioBlock, pcmWaveBytes, type InterviewAudioBlock } from '../../../contracts/interview-stream-contracts.ts';
import type { PrivateBrowserBackup } from './legacy-browser-storage.ts';
import { canonical, digest, same } from '../../../data/value.mjs';

interface LocalMetadata { key: string; value: string; sha256: string }
export interface LocalFirstTextReceipt { sessionId: string; taskId: string; operationId: string; sourceAttemptId: string; textSha256: string }
export interface ConsistentBrowserBackup {
  format: 'kdl.private-browser-backup.v3'; origin: string; createdAt: string;
  consistency: 'owned-managed-cohort-quiescent'; proof: OriginWriteProof;
  storage: PrivateBrowserBackup; localMetadata: LocalMetadata[]; firstTextReceipts: LocalFirstTextReceipt[];
  sha256: string;
}
function fail(code: string): never { throw Object.assign(new Error(code), { code }); }
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const string = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 200 && !/[\0\r\n]/.test(value);
const hash = (value: string) => privateBackupHash(new TextEncoder().encode(value));
function checkMetadata(key: string, raw: string): void {
  if (key === 'kdl-online-device-id') { if (!/^device-[A-Za-z0-9_-]{1,160}$/.test(raw)) fail('PRIVATE_BACKUP_LOCAL_METADATA_INVALID'); return; }
  if (key === 'kdl-microphone-input-v1') {
    const value: unknown = JSON.parse(raw);
    if (!object(value) || Object.keys(value).sort().join(',') !== 'deviceId,label,version' || value.version !== 1
      || typeof value.deviceId !== 'string' || !value.deviceId.trim() || value.deviceId.length > 1024
      || ['default', 'communications'].includes(value.deviceId) || typeof value.label !== 'string' || value.label.length > 256) fail('PRIVATE_BACKUP_LOCAL_METADATA_INVALID');
    return;
  }
  if (!/^kdl-online-capture:[A-Za-z0-9_-]{1,160}:[A-Za-z0-9_-]{1,160}$/.test(key)) fail('PRIVATE_BACKUP_LOCAL_METADATA_INVALID');
  const value: unknown = JSON.parse(raw), required = ['captureId', 'beginOperationId', 'finishOperationId', 'studentIds', 'deviceId', 'state'];
  if (!object(value) || required.some(name => !Object.hasOwn(value, name)) || Object.keys(value).some(name => !required.includes(name) && name !== 'finishRejected')
    || !['captureId', 'beginOperationId', 'finishOperationId', 'deviceId'].every(name => string(value[name]))
    || !Array.isArray(value.studentIds) || !value.studentIds.every(string) || new Set(value.studentIds).size !== value.studentIds.length
    || !['requesting', 'reserved', 'rejected'].includes(String(value.state)) || value.finishRejected !== undefined && typeof value.finishRejected !== 'boolean') fail('PRIVATE_BACKUP_LOCAL_METADATA_INVALID');
}
async function localMetadata(storage: Storage | null | undefined): Promise<LocalMetadata[]> {
  if (!storage) fail('PRIVATE_BACKUP_LOCAL_STORAGE_UNAVAILABLE');
  const rows: LocalMetadata[] = [];
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (!key || key !== 'kdl-online-device-id' && key !== 'kdl-microphone-input-v1' && !key.startsWith('kdl-online-capture:')) continue;
    const value = storage.getItem(key); if (value === null) fail('PRIVATE_BACKUP_LOCAL_STORAGE_CHANGED');
    checkMetadata(key, value); rows.push({ key, value, sha256: await hash(value) });
  }
  return rows.sort((a, b) => a.key.localeCompare(b.key));
}
async function firstTexts(backup: PrivateBrowserBackup): Promise<LocalFirstTextReceipt[]> {
  const rows = async (database: string, table: string): Promise<unknown[]> => {
    const saved = backup.databases.find(db => db.name === database)?.tables.find(t => t.name === table);
    return saved ? Promise.all(saved.rows.map(row => decodePrivateValue(row.value))) : [];
  };
  const sources = new Map<string, Record<string, unknown>>();
  for (const row of await rows('kdl-observation-data-v1', 'sessions')) {
    if (!object(row) || !string(row.sessionId) || !object(row.snapshot) || !Array.isArray(row.receipts)) fail('PRIVATE_BACKUP_SOURCE_INVALID');
    sources.set(row.sessionId, row);
    const session = row.snapshot.session;
    if (!object(session) || session.activeCapture !== null) fail('PRIVATE_BACKUP_CAPTURE_UNSETTLED');
  }
  const receipts: LocalFirstTextReceipt[] = [];
  const modern=await rows('kdl-interview-stream-v1','sessions');
  const parts=await rows('kdl-interview-stream-v1','segments'),turns=await rows('kdl-interview-stream-v1','turns'),blocks=await rows('kdl-interview-stream-v1','blocks');
  const modernTasks=await rows('kdl-interview-stream-v1','tasks'),acks=await rows('kdl-interview-stream-v1','receipts'),events=await rows('kdl-interview-stream-v1','events'),cursors=await rows('kdl-interview-stream-v1','checkpoints');
  for(const row of modern){
    if(!object(row)||!object(row.document))fail('PRIVATE_BACKUP_SOURCE_INVALID');
    const owns=(value:unknown)=>object(value)&&value.scope===row.scope&&value.interviewId===row.id;
    row.segments=parts.filter(owns);row.document.turns=turns.filter(owns);
    if(object(row.liveTranscription))row.liveTranscription.tasks=modernTasks.filter(owns);
    const audio=blocks.filter(owns);let sequence=0,sample=0;
    for(const block of audio.sort((a,b)=>Number((a as Record<string,unknown>).sequence)-Number((b as Record<string,unknown>).sequence))){validateAudioBlock(block);
      if(block.sequence!==++sequence || block.startSample!==sample || await privateBackupHash(new Uint8Array(block.pcm))!==block.sha256)fail('PRIVATE_BACKUP_AUDIO_INVALID');sample+=block.sampleCount;
    }
    if(sequence!==row.chunkCount || sample/16!==row.durationMs)fail('PRIVATE_BACKUP_AUDIO_INVALID');
    for(const ack of acks.filter(owns)){if(!object(ack)||!audio.some(block=>object(block)&&['sequence','sha256','segmentId','startSample','sampleCount'].every(key=>block[key]===ack[key])))fail('PRIVATE_BACKUP_AUDIO_RECEIPT_INVALID');}
    const savedEvents=events.filter(owns);let lastCursor=0;
    for(const event of savedEvents){if(!object(event)||!Number.isSafeInteger(event.cursor)||!object(event.payload))fail('PRIVATE_BACKUP_EVENT_INVALID');lastCursor=Math.max(lastCursor,Number(event.cursor));
      if(object(event.payload.turn)){const original=event.payload.turn;const turn=(row.document.turns as unknown[]).find(turn=>object(turn)&&turn.id===original.id);if(!object(turn)||!same(turn.firstFinal&&object(turn.firstFinal)?{text:turn.firstFinal.text,eventId:turn.firstFinal.eventId}:null,original.firstFinal&&object(original.firstFinal)?{text:original.firstFinal.text,eventId:original.firstFinal.eventId}:null))fail('PRIVATE_BACKUP_FIRST_TEXT_UNCONFIRMED');}
    }
    const checkpoint=cursors.find(owns);if(lastCursor!==Number(object(checkpoint)?checkpoint.cursor:0))fail('PRIVATE_BACKUP_EVENT_CURSOR_INVALID');
  }
  for (const row of [...await rows('kdl-interviews-v1', 'sessions'),...modern]) {
    if (!object(row) || !Array.isArray(row.segments) || ['starting', 'recording'].includes(String(row.status))
      || row.segments.some(segment => object(segment) && segment.state === 'open')) fail('PRIVATE_BACKUP_INTERVIEW_UNSETTLED');
    if (row.iflytekSpeech !== undefined || row.captureFormat==='pcm16-stream-v1') {
      const session = row as unknown as InterviewSession;
      if(row.iflytekSpeech!==undefined){const journal=interviewSpeechJournal(session);
        if (journal.streams.some(stream => !['completed','ended','finished','closed','failed','unknown'].includes(stream.state)) || journal.pieces.some(piece => piece.state === 'sending')) fail('PRIVATE_BACKUP_FIRST_TEXT_UNCONFIRMED');
        for (const piece of journal.pieces) if (await privateBackupHash(new Uint8Array(await piece.audio.arrayBuffer())) !== piece.sha256 || piece.sourceAudio && await privateBackupHash(new Uint8Array(await piece.sourceAudio.arrayBuffer())) !== piece.sourceSha256) fail('PRIVATE_BACKUP_AUDIO_INVALID');
      }
      for (const turn of session.document.turns.filter(turn => turn.firstFinal?.provider === 'iflytek')) {
        if (!turn.firstFinal?.eventId || !turn.firstFinal.text || session.captureFormat!=='pcm16-stream-v1'&&!turn.chunkIds.length || turn.source.text !== turn.effectiveText) fail('PRIVATE_BACKUP_FIRST_TEXT_UNCONFIRMED');
        receipts.push({ sessionId: session.id, taskId: turn.id, operationId: turn.firstFinal.eventId, sourceAttemptId: turn.firstFinal.eventId, textSha256: await hash(turn.firstFinal.text) });
      }
    }
    if (row.liveTranscription !== undefined) {
      const session = row as unknown as InterviewSession, tasks = interviewLiveJournal(session).tasks;
      for (const task of tasks) {
        if (['responded','reserving','reserved','uploading','processing'].includes(task.state)) fail('PRIVATE_BACKUP_FIRST_TEXT_UNCONFIRMED');
        if (task.audio ? await privateBackupHash(new Uint8Array(await task.audio.arrayBuffer())) !== task.sha256 : session.captureFormat!=='pcm16-stream-v1' || !task.audioRange) fail('PRIVATE_BACKUP_AUDIO_INVALID');
        if(!task.audio&&task.audioRange){const range=task.audioRange;
          if(range.endSample-range.startSample>128000)fail('PRIVATE_BACKUP_AUDIO_INVALID');
          const pcm=new Uint8Array((range.endSample-range.startSample)*2);let position=range.startSample;
          const selected=blocks.filter(block=>object(block)&&block.scope===row.scope&&block.interviewId===session.id&&block.segmentId===range.segmentId&&Number(block.startSample)<range.endSample&&Number(block.startSample)+Number(block.sampleCount)>range.startSample) as InterviewAudioBlock[];
          for(const block of selected.sort((a,b)=>a.startSample-b.startSample)){if(block.startSample>position)fail('PRIVATE_BACKUP_AUDIO_INVALID');const end=Math.min(range.endSample,block.startSample+block.sampleCount);pcm.set(new Uint8Array(block.pcm,(position-block.startSample)*2,(end-position)*2),(position-range.startSample)*2);position=end;}
          if(position!==range.endSample||await privateBackupHash(pcmWaveBytes(pcm))!==task.sha256)fail('PRIVATE_BACKUP_AUDIO_INVALID');
        }
        if (task.state !== 'saved') continue;
        const turn = session.document.turns.find(item => item.id === task.turnId);
        if (!turn || !task.metadata || !task.text || turn.firstFinal?.text !== task.text || turn.asrOperationId !== task.operationId
          || task.metadata.sourceSha256 !== task.sha256 || task.metadata.sourceAttemptId !== task.id + '-audio') fail('PRIVATE_BACKUP_FIRST_TEXT_UNCONFIRMED');
        receipts.push({ sessionId: session.id, taskId: task.id, operationId: task.operationId, sourceAttemptId: task.metadata.sourceAttemptId, textSha256: await hash(task.text) });
      }
    }
  }
  for (const row of await rows('kdl-short-capture-journal-v1', 'captures')) {
    if (!object(row) || ['recording', 'save-intent', 'cancel-intent'].includes(String(row.status))) fail('PRIVATE_BACKUP_CAPTURE_UNSETTLED');
  }
  for (const row of await rows('kdl-m014-tasks-v1', 'sessions')) {
    if (!object(row) || !string(row.sessionId) || !Array.isArray(row.tasks)) fail('PRIVATE_BACKUP_TASK_INVALID');
    for (const task of row.tasks) {
      if (!object(task)) fail('PRIVATE_BACKUP_TASK_INVALID');
      if (['responded', 'save-text-unknown', 'manual-received', 'failure-received', 'uploading', 'processing', 'reserving'].includes(String(task.state))) fail('PRIVATE_BACKUP_FIRST_TEXT_UNCONFIRMED');
      if (task.state !== 'completed' || !object(task.command)) continue;
      const command = task.command, source = sources.get(row.sessionId);
      if (!source || !string(task.id) || !string(task.attemptId) || !string(command.operationId) || !string(command.draftId)
        || command.draftId !== task.draftId || command.attemptId !== task.attemptId || typeof command.text !== 'string' || !/\S/.test(command.text)
        || command.type !== 'asrResult' && command.type !== 'manualText'
        || command.type === 'asrResult' && command.expectedAsrGeneration !== task.generation
        || command.type === 'manualText' && (command.confirmed !== true || typeof command.confirmedAudioMissing !== 'boolean')) fail('PRIVATE_BACKUP_FIRST_TEXT_UNCONFIRMED');
      const saved = (source.receipts as unknown[]).find(receipt => object(receipt) && receipt.operationId === command.operationId);
      const fingerprint = await digest(new TextEncoder().encode(canonical(command)));
      if (!object(saved) || !same(saved.fingerprint, fingerprint)) fail('PRIVATE_BACKUP_FIRST_TEXT_UNCONFIRMED');
      const snapshot = source.snapshot as Record<string, unknown>, session = snapshot.session as Record<string, unknown>;
      const originals = [...(Array.isArray(snapshot.records) ? snapshot.records : []), ...(Array.isArray(session.pendingCaptures) ? session.pendingCaptures : [])];
      if (!originals.some(value => object(value) && value.rawText === command.text
        && (value.sourceAttemptId === task.attemptId || value.draftId === task.draftId && (value.selectedAttemptId ?? value.currentAttemptId) === task.attemptId))) fail('PRIVATE_BACKUP_FIRST_TEXT_UNCONFIRMED');
      receipts.push({ sessionId: row.sessionId, taskId: task.id, operationId: command.operationId, sourceAttemptId: task.attemptId, textSha256: await hash(command.text) });
    }
  }
  return receipts;
}
function checkCatalog(storage: PrivateBrowserBackup): void {
  for (const saved of storage.databases) {
    const known = streamRecoveryBrowserDatabases.find(db => db.name === saved.name); if (!known || saved.version !== known.version) fail('PRIVATE_BACKUP_SCHEMA_CHANGED');
    const shape = (tables: typeof known.tables) => canonical([...tables].sort((a, b) => a.name.localeCompare(b.name)).map(table => ({ ...table, indexes: [...table.indexes].sort((a, b) => a.name.localeCompare(b.name)) })));
    if (shape(saved.tables.map(({ rows: _rows, ...table }) => table)) !== shape(known.tables)) fail('PRIVATE_BACKUP_SCHEMA_CHANGED');
  }
}

/** Does not close a writer, stop a recorder, dispatch work, or release the fence. */
export async function createConsistentBrowserBackup({ proof, factory = globalThis.indexedDB, storage = globalThis.localStorage }:
  { proof: OriginWriteProof; factory?: IDBFactory; storage?: Storage | null }): Promise<ConsistentBrowserBackup> {
  return withLiveOriginWriteProof(proof, async () => {
  assertLiveOriginWriteProof(proof);
  const firstLocal = await localMetadata(storage), saved = await createExtendedBrowserBackup({ factory, origin: proof.origin });
  assertLiveOriginWriteProof(proof); checkCatalog(saved); const receipts = await firstTexts(saved);
  const finalLocal = await localMetadata(storage); if (!same(firstLocal, finalLocal)) fail('PRIVATE_BACKUP_LOCAL_STORAGE_CHANGED');
  const payload = { format: 'kdl.private-browser-backup.v3' as const, origin: proof.origin, createdAt: new Date().toISOString(),
    consistency: 'owned-managed-cohort-quiescent' as const, proof, storage: saved, localMetadata: firstLocal, firstTextReceipts: receipts };
  const sha256 = await hash(JSON.stringify(payload)); assertLiveOriginWriteProof(proof);
  return { ...payload, sha256 };
  });
}
/** Verification never grants ownership and never enables restoration or cleanup. */
export async function verifyConsistentBrowserBackup(input: unknown): Promise<ConsistentBrowserBackup> {
  if (!object(input) || input.format !== 'kdl.private-browser-backup.v3' || typeof input.origin !== 'string'
    || Object.keys(input).sort().join(',') !== 'consistency,createdAt,firstTextReceipts,format,localMetadata,origin,proof,sha256,storage'
    || typeof input.createdAt !== 'string' || !Number.isFinite(Date.parse(input.createdAt)) || input.consistency !== 'owned-managed-cohort-quiescent'
    || !object(input.proof) || input.proof.schema !== 'kdl.origin-write-proof.v1' || input.proof.scope !== 'owned-managed-cohort'
    || Object.keys(input.proof).sort().join(',') !== 'epoch,excluded,origin,preparedAt,schema,scope'
    || input.proof.origin !== input.origin || !string(input.proof.epoch) || !string(input.proof.preparedAt)
    || !Array.isArray(input.proof.excluded) || !same(input.proof.excluded, ['unregistered-legacy-pages', 'other-browser-profiles-and-origins', 'offline-or-other-devices', 'server-and-worker-writers'])
    || !Array.isArray(input.localMetadata) || !Array.isArray(input.firstTextReceipts) || typeof input.sha256 !== 'string') fail('PRIVATE_BACKUP_V3_INVALID');
  const saved = await verifyPrivateBrowserBackup(input.storage); if (!['kdl.private-browser-backup.v2', 'kdl.private-browser-backup.v4','kdl.private-browser-backup.v5'].includes(saved.format) || saved.origin !== input.origin) fail('PRIVATE_BACKUP_V3_INVALID');
  checkCatalog(saved); const receipts = await firstTexts(saved); if (!same(receipts, input.firstTextReceipts)) fail('PRIVATE_BACKUP_FIRST_TEXT_UNCONFIRMED');
  const keys = new Set<string>();
  for (const row of input.localMetadata) {
    if (!object(row) || Object.keys(row).sort().join(',') !== 'key,sha256,value' || typeof row.key !== 'string' || typeof row.value !== 'string'
      || keys.has(row.key) || row.sha256 !== await hash(row.value)) fail('PRIVATE_BACKUP_LOCAL_METADATA_INVALID');
    checkMetadata(row.key, row.value); keys.add(row.key);
  }
  const { sha256, ...payload } = input;
  if (await hash(JSON.stringify(payload)) !== sha256) fail('PRIVATE_BACKUP_CHECKSUM_MISMATCH');
  return input as unknown as ConsistentBrowserBackup;
}
