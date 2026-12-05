import { createHash, randomUUID } from 'node:crypto';
import { InterviewError } from './interview-api.mjs';
import { selectIflytekIdentityMatch } from './iflytek-isv.mjs';
import type { InterviewSpeechEngine, InterviewSpeechHost, InterviewSpeechProvider, InterviewSpeechResponse, InterviewRealtimeStream } from '../types/interview-speech.ts';
import type { StoredInterview, StoredVoiceprint } from '../types/interview-store.ts';
import type { InterviewIdentity } from '../../contracts/collection-contracts.ts';
export type { InterviewSpeechProvider } from '../types/interview-speech.ts';

const SCHEMA = 'kdl.interview.speech.v1' as const;
const connectionFailureCodes = new Set(['IFLYTEK_CONNECTION_CLOSED', 'IFLYTEK_CONNECTION_FAILED', 'IFLYTEK_EVENT_SAVE_FAILED',
  'IFLYTEK_INVALID_RESPONSE', 'IFLYTEK_PROVIDER_ERROR', 'IFLYTEK_SEND_FAILED', 'IFLYTEK_TRANSPORT_BACKPRESSURE',
  'IFLYTEK_HANDSHAKE_TIMEOUT', 'IFLYTEK_FINISH_TIMEOUT', 'IFLYTEK_EMPTY_AUDIO', 'IFLYTEK_CANCELLED']);
const digest = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const identifier = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/.test(value);
const integer = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const identifiers = (value: unknown): value is string[] => Array.isArray(value) && value.length > 0 && value.length <= 1000 && value.every(identifier) && new Set(value).size === value.length;
const canonical = (value: unknown): string => JSON.stringify(value, (_key, part: unknown) => object(part) ? Object.fromEntries(Object.entries(part).sort(([a], [b]) => a.localeCompare(b))) : part);
function need(value: unknown, code = 'INVALID'): asserts value { if (!value) throw new InterviewError(code); }
type Owner = { id: string; pid: number };
type Stream = { id: string; actor: string; classId: string; interviewId: string; segmentId: string; offsetMs: number; endMs: number; nextSequence: number; state: 'prepared' | 'opening' | 'open' | 'finishing' | 'completed' | 'unknown' | 'failed'; owner: Owner; pendingOperation: string | null; errorCode?: string; createdAt: string };
type Operation = { id: string; actor: string; classId: string; interviewId: string; action: string; streamId?: string; state: 'running' | 'completed' | 'unknown' | 'failed'; owner: Owner; errorCode?: string; providerCode?: string; result?: Record<string, unknown> };
type Frame = { streamId: string; sequence: number; interviewId: string; startMs: number; endMs: number; sha256: string; chunkIds: string[] };
type Feature = { profileId: string; featureId: string; groupId: string; profileVersion: number; identity: InterviewIdentity; state: 'pending' | 'active' | 'unknown' | 'delete_pending' | 'deleted'; owner: Owner; readyAfter?: string };
type Group = { state: 'pending' | 'ready' | 'unknown'; owner: Owner };
const alive = new Set<string>();
function ownerAlive(owner: Owner) {
  if (owner.pid === process.pid) return alive.has(owner.id);
  try { process.kill(owner.pid, 0); return true; } catch (error) { return (error as { code?: string }).code !== 'ESRCH'; }
}
function decode<T>(row: { data?: unknown } | undefined): T | undefined { return row ? JSON.parse(String(row.data)) as T : undefined; }

/** Privileged, offline maintenance only. Never expose evidence import through HTTP.
 * The caller pins the reviewed report and current rows, holds the collection write
 * barrier, and saves a backup before applying. This function owns its transaction.
 * This records present absence, not a successful receipt for the original deletion.
 */
export function reconcileInterviewVoiceprintRemoval(input: {
  db: InterviewSpeechHost['db']; now: number; apply: boolean; actor: string; profileId: string;
  originalOperationId: string; expectedProfileHash: string; expectedFeatureHash: string;
  evidenceJson: string; evidenceSha256: string;
}) {
  input.db.exec(input.apply ? 'BEGIN IMMEDIATE' : 'BEGIN');
  try { const result = reconcileRemovalOwned(input); input.db.exec('COMMIT'); return result; }
  catch (error) { input.db.exec('ROLLBACK'); throw error; }
}
function reconcileRemovalOwned(input: Parameters<typeof reconcileInterviewVoiceprintRemoval>[0]) {
  const { db, actor, profileId, originalOperationId } = input;
  need(identifier(actor) && identifier(profileId) && identifier(originalOperationId) && Number.isFinite(input.now));
  need(input.evidenceJson.length <= 1024 * 1024 && /^[a-f0-9]{64}$/.test(input.evidenceSha256)
    && digest(input.evidenceJson) === input.evidenceSha256, 'RECONCILIATION_EVIDENCE_INVALID');
  const report: unknown = JSON.parse(input.evidenceJson);
  need(object(report) && Array.isArray(report.steps), 'RECONCILIATION_EVIDENCE_INVALID');
  const originalRow = db.prepare('SELECT data,signature FROM interview_speech_operations WHERE actor=? AND operation_id=?').get(actor, originalOperationId);
  const original = decode<Operation>(originalRow);
  need(original?.action === 'remove' && original.state === 'unknown', 'RECONCILIATION_CONFLICT');
  // Older receipts have no profileId: reconstruct the signed original request,
  // including the retain/recollect choice, instead of guessing from the UI state.
  const originalRequest = { schema: SCHEMA, action: 'remove', classId: original.classId, interviewId: original.interviewId, operationId: original.id, profileId };
  const retain = originalRow!.signature === digest(canonical({ ...originalRequest, retainProfile: true }));
  need(retain || originalRow!.signature === digest(canonical(originalRequest)), 'RECONCILIATION_CONFLICT');
  const id = 'cleanup-' + digest(canonical([actor, originalOperationId, input.evidenceSha256]));
  const replay = db.prepare('SELECT data FROM interview_speech_operations WHERE actor=? AND operation_id=?').get(actor, id);
  if (replay) {
    const saved = JSON.parse(String(replay.data)) as Record<string, unknown>;
    need(saved.action === 'reconcileRemoval' && saved.evidenceSha256 === input.evidenceSha256
      && saved.profileId === profileId, 'RECONCILIATION_CONFLICT');
    return { applied: false, replay: true, review: saved.review };
  }
  const profileRow = db.prepare('SELECT data FROM interview_voiceprints WHERE id=?').get(profileId);
  const featureRow = db.prepare('SELECT data FROM interview_speech_features WHERE profile_id=?').get(profileId);
  need(profileRow && featureRow && digest(String(profileRow.data)) === input.expectedProfileHash
    && digest(String(featureRow.data)) === input.expectedFeatureHash, 'RECONCILIATION_CONFLICT');
  const profile = decode<StoredVoiceprint>(profileRow)!, mapped = decode<Feature>(featureRow)!;
  need(profile.state === 'delete_pending' && profile.cloudState === 'delete_pending' && !profile.providerRegistered
    && mapped.state === 'delete_pending' && mapped.profileId === profile.id
    && profile.version === mapped.profileVersion + 1 && canonical(profile.identity) === canonical(mapped.identity), 'RECONCILIATION_CONFLICT');
  const proofs = report.steps.filter((step: unknown): step is Record<string, unknown> => object(step)
    && step.action === 'searchScoreFea' && step.originalRemoval === originalOperationId
    && step.groupId === mapped.groupId && step.featureId === mapped.featureId);
  need(proofs.length === 2, 'RECONCILIATION_EVIDENCE_INVALID');
  const suffix = `The groupId:${mapped.groupId} does not have the specify featureId: ${mapped.featureId}`;
  for (const proof of proofs) {
    need(proof.sent === true && proof.http === 500 && proof.code === 23007
      && typeof proof.message === 'string' && proof.message === 'failed to search score of specify feature detail: failed to search score of specify feature detail: ' + suffix
      && identifier(proof.operation) && typeof proof.sid === 'string' && /^[A-Za-z0-9_@.:-]{1,160}$/.test(proof.sid)
      && typeof proof.requestBodyHash === 'string' && /^[a-f0-9]{64}$/.test(proof.requestBodyHash)
      && typeof proof.audioHash === 'string' && /^[a-f0-9]{64}$/.test(proof.audioHash)
      && typeof proof.startedAt === 'string' && typeof proof.responseAt === 'string'
      && Date.parse(proof.startedAt) >= Date.parse(profile.updatedAt ?? profile.createdAt)
      && Date.parse(proof.responseAt) >= Date.parse(proof.startedAt) && Date.parse(proof.responseAt) <= input.now,
    'RECONCILIATION_EVIDENCE_INVALID');
  }
  proofs.sort((a,b) => Date.parse(String(a.startedAt)) - Date.parse(String(b.startedAt)));
  need(Date.parse(String(proofs[1]!.startedAt)) - Date.parse(String(proofs[0]!.responseAt)) >= 120000
    && proofs[0]!.sid !== proofs[1]!.sid && proofs[0]!.operation !== proofs[1]!.operation
    && proofs[0]!.requestBodyHash === proofs[1]!.requestBodyHash && proofs[0]!.audioHash === proofs[1]!.audioHash,
  'RECONCILIATION_EVIDENCE_INVALID');
  if (object(report.originalLocalBefore)) need(report.originalLocalBefore.originalOperationSha256 === digest(String(originalRow!.data))
    && report.originalLocalBefore.featureSha256 === input.expectedFeatureHash, 'RECONCILIATION_CONFLICT');
  const at = new Date(input.now).toISOString();
  const review = { operationId: id, originalOperationId, reason: 'target_absent' as const, at };
  const before = { version: profile.version, identity: structuredClone(profile.identity), state: profile.state };
  profile.state = retain ? 'awaiting_recollection' : 'deleted'; profile.cloudState = 'deleted';
  profile.providerRegistered = false; profile.references = []; profile.version++; profile.updatedAt = at;
  profile.cleanupReview = review; delete profile.registrationReadyAfter;
  profile.history.push({ actor: 'system-voiceprint', at, operation: 'reconcileRemoval', before,
    after: { identity: structuredClone(profile.identity), state: profile.state } });
  mapped.state = 'deleted';
  if (input.apply) {
    db.prepare('UPDATE interview_voiceprints SET data=? WHERE id=?').run(JSON.stringify(profile), profileId);
    db.prepare('UPDATE interview_speech_features SET data=? WHERE profile_id=?').run(JSON.stringify(mapped), profileId);
    const record = { id, actor, classId: original.classId, interviewId: original.interviewId, action: 'reconcileRemoval', state: 'completed',
      owner: { id: 'offline-maintenance', pid: process.pid }, profileId, review, evidenceSha256: input.evidenceSha256, proofs,
      originalOperationSha256: digest(String(originalRow!.data)), before: { profile: String(profileRow.data), feature: String(featureRow.data) } };
    db.prepare('INSERT INTO interview_speech_operations VALUES(?,?,?,?)').run(actor, id, digest(canonical([originalRow!.signature, input.evidenceSha256])), JSON.stringify(record));
  }
  return { applied: input.apply, replay: false, review };
}

/** Strict, bounded PCM decoder. No compressed audio or browser-supplied durations. */
export function readInterviewPcmWav(value: Uint8Array): Uint8Array {
  const bytes = Buffer.from(value);
  need(bytes.length >= 44 && bytes.length <= 4 * 1024 * 1024 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WAVE');
  need(bytes.readUInt32LE(4) + 8 === bytes.length);
  let format = false, pcm: Uint8Array | undefined;
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const name = bytes.toString('ascii', offset, offset + 4), length = bytes.readUInt32LE(offset + 4), start = offset + 8;
    need(start + length <= bytes.length);
    if (name === 'fmt ') {
      need(!format && length >= 16 && bytes.readUInt16LE(start) === 1 && bytes.readUInt16LE(start + 2) === 1
        && bytes.readUInt32LE(start + 4) === 16000 && bytes.readUInt32LE(start + 8) === 32000 && bytes.readUInt16LE(start + 12) === 2 && bytes.readUInt16LE(start + 14) === 16);
      format = true;
    } else if (name === 'data') { need(!pcm && length > 0 && length % 2 === 0); pcm = bytes.subarray(start, start + length); }
    offset = start + length + (length % 2);
    need(offset <= bytes.length);
  }
  need(format && pcm); return pcm;
}
export function interviewPcmWav(pcm: Uint8Array): Uint8Array {
  const result = Buffer.alloc(44 + pcm.length);
  result.write('RIFF'); result.writeUInt32LE(result.length - 8, 4); result.write('WAVEfmt ', 8); result.writeUInt32LE(16, 16);
  result.writeUInt16LE(1, 20); result.writeUInt16LE(1, 22); result.writeUInt32LE(16000, 24); result.writeUInt32LE(32000, 28);
  result.writeUInt16LE(2, 32); result.writeUInt16LE(16, 34); result.write('data', 36); result.writeUInt32LE(pcm.length, 40); result.set(pcm, 44); return result;
}

export function createInterviewSpeech(host: InterviewSpeechHost, provider?: InterviewSpeechProvider): InterviewSpeechEngine {
  const { db, transact } = host, owner: Owner = { id: randomUUID(), pid: process.pid };
  const connections = new Map<string, InterviewRealtimeStream>(), pending = new Set<Promise<unknown>>();
  let stopped = false, closed = false;
  const hasTables = () => !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='interview_speech_streams'").get();
  const authorized = () => !!provider && Date.parse(provider.authorization.expiresAt) > host.now();
  const available = () => !closed && authorized() && !!provider?.realtime.available && provider.limits.audioMs > 0;
  const voiceprintAvailable = () => !closed && authorized() && !!provider?.isv.available && provider.limits.voiceprintRequests > 0;
  const at = () => new Date(host.now()).toISOString();
  const registrationWaitMs = provider?.registrationWaitMs ?? 120000;
  need(integer(registrationWaitMs) && registrationWaitMs <= 24 * 60 * 60 * 1000);
  const ready = (item: Feature) => item.readyAfter === undefined || Date.parse(item.readyAfter) <= host.now();
  const canClaim = () => { need(!closed && !stopped && (!provider?.canClaim || provider.canClaim()), 'NOT_READY'); };
  const stream = (id: string) => decode<Stream>(db.prepare('SELECT data FROM interview_speech_streams WHERE id=?').get(id));
  const operation = (actor: string, id: string) => decode<Operation>(db.prepare('SELECT data FROM interview_speech_operations WHERE actor=? AND operation_id=?').get(actor, id));
  const saveStream = (item: Stream) => db.prepare('INSERT INTO interview_speech_streams VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(item.id, item.interviewId, JSON.stringify(item));
  const saveOperation = (item: Operation) => db.prepare('UPDATE interview_speech_operations SET data=? WHERE actor=? AND operation_id=?').run(JSON.stringify(item), item.actor, item.id);
  const feature = (profileId: string) => decode<Feature>(db.prepare('SELECT data FROM interview_speech_features WHERE profile_id=?').get(profileId));
  const saveFeature = (item: Feature) => db.prepare('INSERT INTO interview_speech_features VALUES(?,?) ON CONFLICT(profile_id) DO UPDATE SET data=excluded.data').run(item.profileId, JSON.stringify(item));
  const saveProfile = (item: StoredVoiceprint) => db.prepare('UPDATE interview_voiceprints SET data=? WHERE id=?').run(JSON.stringify(item), item.id);
  function markRegistrationUnknown(item: Feature) {
    item.state = 'unknown'; saveFeature(item);
    const profile = decode<StoredVoiceprint>(db.prepare('SELECT data FROM interview_voiceprints WHERE id=?').get(item.profileId));
    if (profile) {
      profile.cloudState = 'unknown';
      if (profile.version === item.profileVersion && ['awaiting_provider', 'awaiting_recollection'].includes(profile.state)) { profile.state = 'registration_unknown'; profile.providerRegistered = false; }
      saveProfile(profile);
    }
  }
  function invalidateReferences(profile: StoredVoiceprint, mapped: Feature) {
    mapped.state = 'unknown'; saveFeature(mapped);
    if (profile.state === 'registered' || profile.state === 'awaiting_provider' || profile.state === 'awaiting_recollection') {
      profile.state = 'awaiting_recollection'; profile.cloudState = 'unknown'; profile.providerRegistered = false; profile.version++; profile.updatedAt = at(); saveProfile(profile);
    }
  }
  const groupId = provider?.groupId ?? 'kdl_interview_team';
  function initialize() {
    db.exec(`CREATE TABLE IF NOT EXISTS interview_speech_streams(id TEXT PRIMARY KEY,interview_id TEXT NOT NULL,data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS interview_speech_operations(actor TEXT NOT NULL,operation_id TEXT NOT NULL,signature TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(actor,operation_id));
      CREATE TABLE IF NOT EXISTS interview_speech_frames(stream_id TEXT NOT NULL,sequence INTEGER NOT NULL,data TEXT NOT NULL,audio BLOB NOT NULL,PRIMARY KEY(stream_id,sequence));
      CREATE TABLE IF NOT EXISTS interview_speech_events(stream_id TEXT NOT NULL,event_id TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(stream_id,event_id));
      CREATE TABLE IF NOT EXISTS interview_speech_features(profile_id TEXT PRIMARY KEY,data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS interview_speech_usage(id INTEGER PRIMARY KEY CHECK(id=1),data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS interview_speech_groups(id TEXT PRIMARY KEY,data TEXT NOT NULL);`);
  }
  function recoverDeadOwners() {
    for (const row of db.prepare('SELECT data FROM interview_speech_streams').all()) {
      const item = decode<Stream>(row)!;
      if (item.state === 'prepared' && !ownerAlive(item.owner)) { item.state = 'failed'; item.errorCode = 'SPEECH_NOT_SENT'; item.pendingOperation = null; saveStream(item); }
      if (['opening', 'open', 'finishing'].includes(item.state) && !ownerAlive(item.owner)) { item.state = 'unknown'; item.errorCode = 'SPEECH_INTERRUPTED'; saveStream(item); }
    }
    for (const row of db.prepare('SELECT data FROM interview_speech_operations').all()) {
      const item = decode<Operation>(row)!;
      if (item.state === 'running' && !ownerAlive(item.owner)) { item.state = 'unknown'; item.errorCode = 'SPEECH_INTERRUPTED'; saveOperation(item); }
    }
    for (const row of db.prepare('SELECT data FROM interview_speech_features').all()) {
      const item = decode<Feature>(row)!;
      if (item.state === 'pending' && !ownerAlive(item.owner)) markRegistrationUnknown(item);
    }
    for (const row of db.prepare('SELECT id,data FROM interview_speech_groups').all()) {
      const item = decode<Group>(row)!;
      if (item.state === 'pending' && !ownerAlive(item.owner)) db.prepare('UPDATE interview_speech_groups SET data=? WHERE id=?').run(JSON.stringify({ ...item, state: 'unknown' }), String(row.id));
    }
  }
  if (provider) { need(/^[A-Za-z0-9_]{1,32}$/.test(groupId) && identifier(provider.authorization?.id)
    && typeof provider.authorization.approvalRef === 'string' && !!provider.authorization.approvalRef.trim()
    && Number.isFinite(Date.parse(provider.authorization.expiresAt))); transact(() => { initialize(); recoverDeadOwners(); }); }
  alive.add(owner.id);
  function response(actor: string, classId: string, interviewId: string, streamId?: string, op?: Operation): InterviewSpeechResponse {
    const session = host.authorize(actor, classId, interviewId);
    const current = hasTables() ? streamId ? stream(streamId) : db.prepare('SELECT data FROM interview_speech_streams WHERE interview_id=? ORDER BY rowid DESC LIMIT 1').get(interviewId) : undefined;
    const item = current && 'data' in current ? decode<Stream>(current) : current as Stream | undefined;
    if (item) need(item.interviewId === session.id && item.classId === classId && (item.actor === actor || session.authorId !== actor), 'FORBIDDEN');
    const connection = item && connections.get(item.id);
    if (!closed && item?.owner.id === owner.id && item.state === 'open' && item.pendingOperation === null
      && connection && ['failed', 'closed'].includes(connection.state ?? '')) {
      // A socket can fail between submissions. Reconcile only this process's
      // settled connection; an in-flight operation retains its own settlement.
      // Completed receipts, saved originals/finals and usage remain untouched.
      item.state = 'unknown';
      item.errorCode = connectionFailureCodes.has(connection.failureCode ?? '') ? connection.failureCode : 'SPEECH_CONNECTION_TERMINATED';
      transact(() => saveStream(item));
    }
    const profiles = host.profiles(actor, classId);
    const reconciliation = op?.action === 'remove' && op.state === 'unknown'
      ? decode<{ review: StoredVoiceprint['cleanupReview'] }>(db.prepare("SELECT data FROM interview_speech_operations WHERE actor=? AND json_extract(data,'$.action')='reconcileRemoval' AND json_extract(data,'$.review.originalOperationId')=? LIMIT 1").get(actor,op.id)) : undefined;
    const resolution = reconciliation?.review;
    return { schema: SCHEMA, available: available(), voiceprintAvailable: voiceprintAvailable(),
      ...(item ? { stream: { id: item.id, state: item.state, nextSequence: item.nextSequence, segmentId: item.segmentId, endMs: item.endMs,
        pendingOperationId: item.pendingOperation, ...(item.errorCode ? { errorCode: item.errorCode } : {}) } } : {}),
      interview: host.view(actor, classId, interviewId), profiles,
      ...(op ? { operation: { id: op.id, action: op.action, state: op.state, ...(resolution ? { resolution } : {}), ...(op.errorCode ? { errorCode: op.errorCode } : {}), ...(op.providerCode ? { providerCode: op.providerCode } : {}) }, ...op.result } : {}),
      ...(resolution ? { notice: '已核对：云端明确报告该声纹不存在，原删除回执仍保留为未知。' } : {}) };
  }
  function reserve(audioMs: number, requests: number) {
    need(provider && integer(provider.limits.audioMs) && integer(provider.limits.voiceprintRequests), 'NOT_READY');
    need(authorized(), 'NOT_READY');
    const usage = decode<{ audioMs: number; voiceprintRequests: number; authorizations: Record<string, unknown> }>(db.prepare('SELECT data FROM interview_speech_usage WHERE id=1').get()) ?? { audioMs: 0, voiceprintRequests: 0, authorizations: {} };
    const binding = { ...provider.authorization, limits: provider.limits };
    need(!Object.hasOwn(usage.authorizations, provider.authorization.id) || canonical(usage.authorizations[provider.authorization.id]) === canonical(binding), 'CONFLICT');
    need(usage.audioMs + audioMs <= provider.limits.audioMs && usage.voiceprintRequests + requests <= provider.limits.voiceprintRequests, 'BUDGET_EXHAUSTED');
    usage.audioMs += audioMs; usage.voiceprintRequests += requests;
    usage.authorizations[provider.authorization.id] = binding;
    db.prepare('INSERT INTO interview_speech_usage VALUES(1,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(JSON.stringify(usage));
  }
  function frames(interviewId: string): (Frame & { bytes: Uint8Array })[] {
    return db.prepare('SELECT f.data,f.audio FROM interview_speech_frames f JOIN interview_speech_streams s ON s.id=f.stream_id WHERE s.interview_id=? ORDER BY s.rowid,f.sequence').all(interviewId)
      .map(row => ({ ...decode<Frame>(row)!, bytes: row.audio as Uint8Array }));
  }
  function sample(session: StoredInterview, turnIds: string[], registering: boolean, profile?: StoredVoiceprint, review?: {actor:string; entries:Record<string,unknown>}) {
    const turns = turnIds.map(id => session.turns.find(turn => turn.id === id));
    need(turns.every(turn => turn?.audio && turn.chunkIds.length > 0), 'NOT_READY');
    const selected = turns as (typeof session.turns[number] & { audio: NonNullable<typeof session.turns[number]['audio']> })[];
    if (registering) need(profile && selected.every(turn => turn.identity && turn.identity.kind !== 'unrelated' && canonical(turn.identity) === canonical(profile.identity)
      && turn.history.some(entry => entry.action === 'bindSpeaker' && entry.identityVersion === turn.identityVersion - 1)), 'FORBIDDEN');
    else need(selected.every(turn => turn.identity === null) && new Set(selected.map(turn => turn.speakerLabel)).size === 1, 'CONFLICT');
    const ordered = selected.slice().sort((a, b) => a.audio.startMs - b.audio.startMs);
    need(ordered.every((turn, i) => !i || turn.audio.startMs >= ordered[i - 1]!.audio.endMs), 'CONFLICT');
    const contiguous = ordered.every((turn, i) => !i || turn.audio.startMs === ordered[i - 1]!.audio.endMs);
    need(contiguous || provider?.allowStitchedSamples, 'NOT_READY');
    const multiple = selected.length > 1;
    const reviewed = review?.entries ?? {};
    need(Object.keys(reviewed).every(id => turnIds.includes(id)));
    if(registering && multiple) {
      need(ordered.every(turn => (turn.quality?.effectiveVoiceMs ?? 0) > 0) && ordered.reduce((n,t)=>n+t.quality!.effectiveVoiceMs,0)>=10000,'NOT_READY');
    }
    if(registering)need(ordered.every(turn=>turn.quality?.clear!==false && turn.quality?.overlap!==true
      && !session.turns.some(other=>other.id!==turn.id && other.audio && other.audio.startMs<turn.audio.endMs && other.audio.endMs>turn.audio.startMs)),'NOT_READY');
    const stored = frames(session.id), output: Uint8Array[] = [];
    const references:StoredVoiceprint['references']=[];
    let offsetMs=0;
    for (const turn of ordered) {
      // Always recheck the originals; a frame cannot outlive missing/corrupt source audio.
      const original = host.chunks(session, turn.chunkIds);
      const durationMs=turn.audio.endMs-turn.audio.startMs;
      const chunks = original.map(c => ({id:c.id, sha256:c.sha256}));
      const quality = turn.quality;
      // A measured single turn uses the same ten-second speech requirement as
      // several turns. Its enclosing recording may contain silence or noise.
      if(registering && !multiple && quality)need(quality.effectiveVoiceMs>=10000,'NOT_READY');
      const automatic = quality?.clear === true && quality.stable === true && quality.overlap === false;
      const needsReview = registering && !automatic && (multiple || (quality?.effectiveVoiceMs ?? 0) > 0);
      if (needsReview || Object.hasOwn(reviewed, turn.id)) {
        need(review && quality && quality.effectiveVoiceMs > 0 && (multiple || quality.effectiveVoiceMs >= 10000) && quality.stable !== false, 'NOT_READY');
        const binding = { identityVersion:turn.identityVersion, audio:turn.audio, chunks };
        need(Object.hasOwn(reviewed, turn.id) && canonical(reviewed[turn.id]) === canonical(binding), 'NOT_READY');
      }
      references.push({interviewId:session.id,turnId:turn.id,identityVersion:turn.identityVersion,audio:structuredClone(turn.audio),
        chunks, ...(Object.hasOwn(reviewed,turn.id) ? {listenerReview:{actor:review!.actor,at:at()}} : {}),sampleStartMs:offsetMs,sampleEndMs:offsetMs+durationMs,
        qualityMethod:turn.readings?.at(-1)?.method??'listener-confirmed'});
      offsetMs+=durationMs;
      let cursor = turn.audio.startMs;
      const candidates = Object.hasOwn(reviewed,turn.id) ? [] : stored.filter(frame => frame.chunkIds.some(id => turn.chunkIds.includes(id))).sort((a, b) => a.startMs - b.startMs);
      if (!candidates.length) {
        for (const chunk of original) {
          if (chunk.mimeType !== 'audio/wav') continue;
          const pcm = readInterviewPcmWav(chunk.bytes), duration = pcm.length / 32;
          need(Math.abs(duration - (chunk.endMs - chunk.startMs)) <= 1, 'CORRUPT');
          candidates.push({ streamId: 'original', sequence: chunk.sequence, interviewId: session.id, startMs: chunk.startMs, endMs: chunk.endMs, chunkIds: [chunk.id], sha256: chunk.sha256, bytes: chunk.bytes });
        }
        candidates.sort((a, b) => a.startMs - b.startMs);
      }
      for (const frame of candidates) {
        if (frame.startMs > cursor || frame.endMs <= cursor || cursor >= turn.audio.endMs) continue;
        need(digest(frame.bytes) === frame.sha256, 'CORRUPT');
        const pcm = readInterviewPcmWav(frame.bytes), end = Math.min(turn.audio.endMs, frame.endMs);
        output.push(pcm.slice(Math.round((cursor - frame.startMs) * 32), Math.round((end - frame.startMs) * 32))); cursor = end;
      }
      need(cursor >= turn.audio.endMs, 'NOT_READY');
    }
    const pcm = Buffer.concat(output), durationMs = pcm.length / 32;
    need(durationMs >= (registering ? 10000 : 3000) && durationMs <= 60000, 'NOT_READY');
    return { wav: interviewPcmWav(pcm), turns: ordered, references, durationMs };
  }
  async function receive(item: Stream, event: unknown) {
    if (closed || !object(event) || event.type !== 'transcript' || event.final !== true || !Array.isArray(event.turns)) return;
    // No raw cloud payload/feature identifier is exposed. Unknown audio quality stays null.
    const savedFrames = frames(item.interviewId).filter(frame => frame.streamId === item.id);
    const current = stream(item.id); need(current?.owner.id === owner.id && ['opening', 'open', 'finishing'].includes(current.state), 'NOT_READY');
    const encoded = JSON.stringify(event); need(encoded.length <= 2 * 1024 * 1024, 'INVALID');
    transact(() => db.prepare('INSERT OR IGNORE INTO interview_speech_events VALUES(?,?,?)').run(item.id, digest(encoded), encoded));
    const segment = typeof event.segmentId === 'string' ? event.segmentId : '0';
    for (let index = 0; index < event.turns.length; index++) {
      const turn: unknown = event.turns[index];
      if (!object(turn) || typeof turn.text !== 'string' || !turn.text.trim()) continue;
      const startMs = integer(turn.startMs) ? turn.startMs : null, endMs = integer(turn.endMs) ? turn.endMs : null;
      const timed = startMs !== null && endMs !== null && endMs > startMs && startMs >= item.offsetMs && endMs <= current.endMs;
      const source = timed ? savedFrames.filter(frame => frame.startMs < endMs && frame.endMs > startMs) : savedFrames;
      const chunkIds = [...new Set(source.flatMap(frame => frame.chunkIds))];
      if (!chunkIds.length) continue;
      const key = digest(`${item.id}:${segment}:${index}`), text = turn.text;
      host.transcript(item.actor, item.classId, item.interviewId, { id: `speech_${key}`, eventId: `speech_${digest(`${key}:${text}`)}`,
        text, speakerLabel: typeof turn.speakerKey === 'string' ? turn.speakerKey.slice(0, 120) : `${item.id}:unknown`, chunkIds,
        startMs: timed ? startMs : null, endMs: timed ? endMs : null, revision: event.revision === true });
      if (timed && endMs - startMs >= 3000 && typeof turn.speakerKey === 'string' && voiceprintAvailable()) {
        // Identity is a separate optional task. Saving a final never waits for ISV,
        // and an unknown result never creates another request for this source.
        const task = dispatch(item.actor, { schema: SCHEMA, action: 'recognize', classId: item.classId, interviewId: item.interviewId,
          operationId: `auto_${digest(`${item.id}:${key}`)}`, turnIds: [`speech_${key}`] });
        pending.add(task); void task.then(() => pending.delete(task), () => pending.delete(task));
      }
    }
  }
  async function dispatch(actor: string, raw: unknown): Promise<InterviewSpeechResponse> {
    need(object(raw) && raw.schema === SCHEMA && identifier(raw.classId) && identifier(raw.interviewId) && typeof raw.action === 'string');
    const classId = raw.classId, interviewId = raw.interviewId, action = raw.action;
    need(['status', 'start', 'append', 'finish', 'recover', 'register', 'recognize', 'remove'].includes(action));
    const extra: Record<string, string[]> = { status: ['streamId'], start: ['streamId', 'segmentId', 'offsetMs'], append: ['streamId', 'sequence', 'startMs', 'endMs', 'sha256', 'audioBase64', 'chunkIds'],
      finish: ['streamId'], recover: ['streamId', 'profileId'], register: ['profileId', 'turnIds', 'confirmedClean','reviewedSamples'], recognize: ['turnIds'], remove: ['profileId', 'retainProfile'] };
    need(Object.keys(raw).every(key => ['schema', 'action', 'classId', 'interviewId', 'operationId', ...extra[action]!].includes(key)));
    host.authorize(actor, classId, interviewId);
    if (action === 'status') return response(actor, classId, interviewId, identifier(raw.streamId) ? raw.streamId : undefined);
    need(identifier(raw.operationId)); const operationId = raw.operationId;
    if (action === 'recover') {
      need(hasTables(), 'NOT_FOUND'); const old = operation(actor, operationId);
      need(old && old.classId === classId && old.interviewId === interviewId, 'NOT_FOUND');
      need(raw.streamId === undefined || raw.streamId === old.streamId, 'CONFLICT');
      return response(actor, classId, interviewId, old.streamId, old);
    }
    const signature = digest(canonical(raw));
    if (hasTables()) {
      const receipt = db.prepare('SELECT signature,data FROM interview_speech_operations WHERE actor=? AND operation_id=?').get(actor, operationId);
      if (receipt) { const old = decode<Operation>(receipt)!; need(receipt.signature === signature, 'CONFLICT'); return response(actor, classId, interviewId, old.streamId, old); }
    }
    // Finishing an already opened stream settles its original admission and cost.
    if (action !== 'finish') canClaim(); else need(!closed, 'NOT_READY');
    need(action === 'finish' ? !!provider?.realtime : action === 'start' || action === 'append' ? available() : voiceprintAvailable(), 'NOT_READY');
    const op: Operation = { id: operationId, actor, classId, interviewId, action, state: 'running', owner };
    let target: Stream | undefined, wav: Uint8Array | undefined, selectedProfile: StoredVoiceprint | undefined, selectedFeature: Feature | undefined;
    let versions: Record<string, { identity: number; text: number; audio: string }> = {}, candidates: Feature[] = [], createGroup = false, topK = 1;
    const waiting: Feature[] = [];
    transact(() => {
      initialize();
      need(!operation(actor, operationId), 'CONFLICT');
      const session = host.authorize(actor, classId, interviewId);
      if (['start', 'append', 'finish'].includes(action)) {
        need(identifier(raw.streamId)); op.streamId = raw.streamId; target = stream(raw.streamId);
        if (action === 'start') {
          if(db.prepare("SELECT name FROM sqlite_master WHERE name='interview_stream_epochs'").get())need(!db.prepare("SELECT id FROM interview_stream_epochs WHERE interview_id=? AND state IN ('opening','open')").get(interviewId),'BUSY');
          need(!target && identifier(raw.segmentId) && integer(raw.offsetMs), 'CONFLICT');
          host.authorize(actor, classId, interviewId, raw.segmentId);
          const existing = db.prepare('SELECT data FROM interview_speech_streams WHERE interview_id=?').all(interviewId).map(row => decode<Stream>(row)!);
          need(!existing.some(item => ['prepared', 'opening', 'open', 'finishing'].includes(item.state)), 'BUSY');
          target = { id: raw.streamId, actor, classId, interviewId, segmentId: raw.segmentId, offsetMs: raw.offsetMs, endMs: raw.offsetMs,
            nextSequence: 1, state: 'prepared', owner, pendingOperation: null, createdAt: at() };
          saveStream(target); op.state = 'completed';
        } else {
          need(target && target.actor === actor && target.classId === classId && target.interviewId === interviewId, 'FORBIDDEN');
          need(!target.pendingOperation && ['prepared', 'open'].includes(target.state), 'NOT_READY');
          need(target.owner.id === owner.id && (target.state === 'prepared' || connections.has(target.id)), 'BUSY');
          if (action === 'append') {
            host.authorize(actor, classId, interviewId, target.segmentId);
            need(integer(raw.sequence) && raw.sequence === target.nextSequence && integer(raw.startMs) && integer(raw.endMs)
              && (target.nextSequence === 1 ? raw.startMs >= target.offsetMs : raw.startMs === target.endMs) && raw.endMs > raw.startMs && identifiers(raw.chunkIds) && typeof raw.sha256 === 'string'
              && /^[a-f0-9]{64}$/.test(raw.sha256) && typeof raw.audioBase64 === 'string' && raw.audioBase64.length <= 6 * 1024 * 1024);
            const bytes = Buffer.from(raw.audioBase64, 'base64'); need(bytes.toString('base64') === raw.audioBase64 && digest(bytes) === raw.sha256, 'CONFLICT');
            const pcm = readInterviewPcmWav(bytes); need(pcm.length <= 1024 * 1024 && Math.abs(pcm.length / 32 - (raw.endMs - raw.startMs)) <= 1 && raw.endMs - target.offsetMs <= 8 * 60 * 60 * 1000);
            const chunks = host.chunks(session, raw.chunkIds).sort((a, b) => a.startMs - b.startMs);
            let cursor = raw.startMs;
            for (const chunk of chunks) if (chunk.segmentId === target.segmentId && chunk.startMs <= cursor && chunk.endMs > cursor) cursor = chunk.endMs;
            need(cursor >= raw.endMs, 'NOT_READY'); reserve(Math.ceil(pcm.length / 32), 0);
            const frame: Frame = { streamId: target.id, sequence: raw.sequence, interviewId, startMs: raw.startMs, endMs: raw.endMs, chunkIds: raw.chunkIds, sha256: raw.sha256 };
            db.prepare('INSERT INTO interview_speech_frames VALUES(?,?,?,?)').run(target.id, raw.sequence, JSON.stringify(frame), bytes);
            wav = bytes; if (target.nextSequence === 1) target.offsetMs = raw.startMs;
            target.endMs = raw.endMs; target.nextSequence++; target.state = target.state === 'prepared' ? 'opening' : 'open'; target.owner = owner;
          } else if (target.state === 'prepared') { target.state = 'completed'; op.state = 'completed'; }
          else target.state = 'finishing';
          target.pendingOperation = op.state === 'running' ? operationId : null; saveStream(target);
        }
      } else {
        const profiles = host.profiles(actor, classId);
        if (action === 'register' || action === 'remove') {
          need(identifier(raw.profileId)); selectedProfile = profiles.find(profile => profile.id === raw.profileId); need(selectedProfile, 'NOT_FOUND');
          selectedFeature = feature(selectedProfile.id);
        }
        if (action === 'register') {
          need(raw.confirmedClean === true && identifiers(raw.turnIds) && selectedProfile, 'INVALID');
          need(['awaiting_provider', 'awaiting_recollection'].includes(selectedProfile.state) && (!selectedFeature || selectedFeature.state === 'deleted'), 'CONFLICT');
          need(raw.reviewedSamples === undefined || object(raw.reviewedSamples));
          const result = sample(session, raw.turnIds, true, selectedProfile, {actor, entries:raw.reviewedSamples ?? {}}); wav = result.wav;
          const group = decode<Group>(db.prepare('SELECT data FROM interview_speech_groups WHERE id=?').get(groupId));
          need(!group || group.state === 'ready', 'NOT_READY'); createGroup = !group;
          reserve(0, createGroup ? 2 : 1);
          if (createGroup) db.prepare('INSERT INTO interview_speech_groups VALUES(?,?)').run(groupId, JSON.stringify({ state: 'pending', owner }));
          selectedFeature = { profileId: selectedProfile.id, featureId: digest(`${selectedProfile.id}:${selectedProfile.version}`).slice(0, 32), groupId,
            profileVersion: selectedProfile.version, identity: structuredClone(selectedProfile.identity), state: 'pending', owner };
          saveFeature(selectedFeature);
          selectedProfile.references = result.references;
          selectedProfile.cloudState = 'pending';
          saveProfile(selectedProfile);
        } else if (action === 'recognize') {
          need(identifiers(raw.turnIds)); const result = sample(session, raw.turnIds, false); wav = result.wav;
          versions = Object.fromEntries(result.turns.map(turn => [turn.id, { identity: turn.identityVersion, text: turn.version,
            audio: canonical({ audio: turn.audio, chunkIds: turn.chunkIds, speakerLabel: turn.speakerLabel }) }]));
          candidates = profiles.flatMap(profile => {
            const mapped = feature(profile.id);
            if (mapped?.state === 'active' && !host.referencesValid(profile)) { invalidateReferences(profile, mapped); return []; }
            if (!mapped || mapped.state !== 'active' || mapped.groupId !== groupId || mapped.profileVersion !== profile.version || canonical(mapped.identity) !== canonical(profile.identity)
              || profile.state !== 'registered' || !profile.providerRegistered || !host.identityAllowed(actor, classId, profile.identity)) return [];
            if (!ready(mapped)) { waiting.push(mapped); return []; }
            return [mapped];
          });
          need(provider && Number.isFinite(provider.matchThreshold) && Number.isFinite(provider.matchMargin) && provider.matchMargin >= 0, 'NOT_READY');
          if (!candidates.length && waiting.length) {
            op.state = 'completed'; op.result = { recognition: { matched: false, reason: 'waiting', profileId: null },
              notice: '声纹已登记，仍在等待服务生效；本次未调用识别，可继续访谈或手动确认姓名。' };
          }
          else if (!candidates.length) { op.state = 'failed'; op.errorCode = 'VOICEPRINT_NO_VALID_PROFILE'; }
          else { reserve(0, 1); topK = Math.min(2, db.prepare('SELECT data FROM interview_speech_features').all().map(row => decode<Feature>(row)!).filter(item => item.groupId === groupId && item.state !== 'deleted').length); }
        } else {
          need(selectedProfile, 'NOT_FOUND');
          need(raw.retainProfile === undefined || raw.retainProfile === true);
          selectedProfile.state = 'delete_pending'; selectedProfile.cloudState = 'delete_pending'; selectedProfile.providerRegistered = false; selectedProfile.version++; selectedProfile.updatedAt = at(); saveProfile(selectedProfile);
          if (!selectedFeature || selectedFeature.state === 'deleted') { selectedProfile.state = raw.retainProfile === true ? 'awaiting_recollection' : 'deleted'; selectedProfile.cloudState = 'deleted'; selectedProfile.references = []; saveProfile(selectedProfile); op.state = 'completed'; }
          else { need(!['pending', 'delete_pending'].includes(selectedFeature.state), 'BUSY'); reserve(0, 1); selectedFeature.state = 'delete_pending'; selectedFeature.owner = owner; saveFeature(selectedFeature); }
        }
      }
      db.prepare('INSERT INTO interview_speech_operations VALUES(?,?,?,?)').run(actor, operationId, signature, JSON.stringify(op));
    });
    if (op.state !== 'running') return response(actor, classId, interviewId, op.streamId, op);
    try {
      if (action === 'append' && target && wav) {
        if (!connections.has(target.id)) {
          const currentTarget = target;
          const connection = await provider!.realtime.openStream({ connectionId: target.id, offsetMs: target.offsetMs, featureIds: [], onEvent: event => receive(currentTarget, event) });
          if (closed) { connection.close(); throw new InterviewError('NOT_READY'); }
          connections.set(target.id, connection);
        }
        canClaim(); need(authorized(), 'NOT_READY'); host.authorize(actor, classId, interviewId, target.segmentId);
        await connections.get(target.id)!.sendPcm(readInterviewPcmWav(wav));
      } else if (action === 'finish' && target) { await connections.get(target.id)!.finish(); connections.delete(target.id); }
      else if (action === 'register' && selectedProfile && selectedFeature && wav) {
        if (createGroup) {
          await provider!.isv.createGroup({ groupId });
          need(!closed, 'NOT_READY'); transact(() => db.prepare('UPDATE interview_speech_groups SET data=? WHERE id=?').run(JSON.stringify({ state: 'ready', owner }), groupId));
        }
        canClaim();
        host.authorize(actor, classId, interviewId);
        const currentProfile = host.profiles(actor, classId).find(item => item.id === selectedProfile!.id);
        need(currentProfile && currentProfile.version === selectedFeature.profileVersion && host.referencesValid(currentProfile), 'CONFLICT');
        await provider!.isv.register({ groupId, featureId: selectedFeature.featureId, wav });
      } else if (action === 'recognize' && wav) {
        const found = await provider!.isv.search({ groupId, wav, topK });
        const match = topK > 1 && found.scores.length < 2 ? { matched: false, featureId: null, reason: 'ambiguous' }
          : selectIflytekIdentityMatch({ scores: found.scores, allowedFeatureIds: candidates.map(item => item.featureId), threshold: provider!.matchThreshold, minMargin: provider!.matchMargin });
        need(!closed, 'NOT_READY');
        transact(() => {
          canClaim(); need(authorized(), 'NOT_READY');
          host.authorize(actor, classId, interviewId);
          const matched = candidates.find(item => item.featureId === match.featureId);
          const profile = matched ? host.profiles(actor, classId).find(item => item.id === matched.profileId) : undefined;
          const mapped = matched ? feature(matched.profileId) : undefined;
          const validReferences = profile && host.referencesValid(profile);
          if (profile && mapped?.state === 'active' && !validReferences) invalidateReferences(profile, mapped);
          const current = validReferences && matched && mapped?.state === 'active' && ready(mapped) && profile?.state === 'registered' && profile.version === matched.profileVersion
            && canonical(profile.identity) === canonical(matched.identity) && host.identityAllowed(actor, classId, profile.identity);
          const bound = !!(match.matched && current && host.bind(actor, classId, interviewId, versions, profile.identity, profile.id));
          op.result = { recognition: { matched: bound, reason: bound ? 'matched' : match.matched ? 'stale' : match.reason, profileId: bound ? profile?.id : null } };
        });
      } else if (action === 'remove' && selectedFeature) await provider!.isv.remove({ groupId: selectedFeature.groupId, featureId: selectedFeature.featureId });
      need(!closed, 'NOT_READY');
      transact(() => {
        const saved = operation(actor, operationId); need(saved?.state === 'running' && saved.owner.id === owner.id, 'CONFLICT');
        if (target) { const item = stream(target.id)!; need(item.pendingOperation === operationId && item.owner.id === owner.id, 'CONFLICT'); item.state = action === 'finish' ? 'completed' : 'open'; item.pendingOperation = null; saveStream(item); }
        if (selectedFeature && selectedProfile) {
          const profile = decode<StoredVoiceprint>(db.prepare('SELECT data FROM interview_voiceprints WHERE id=?').get(selectedProfile.id));
          const mapped = feature(selectedProfile.id); need(profile && mapped?.featureId === selectedFeature.featureId, 'CONFLICT');
          if (action === 'register') {
            // A teacher edit during the cloud call invalidates activation, never the saved edit.
            let authorizedToActivate = false;
            try { canClaim(); need(authorized(), 'NOT_READY'); host.authorize(actor, classId, interviewId); authorizedToActivate = true; } catch { /* Cloud result remains recorded without reactivation. */ }
            if (authorizedToActivate && host.referencesValid(profile) && profile.version === selectedFeature.profileVersion && ['awaiting_provider', 'awaiting_recollection'].includes(profile.state) && canonical(profile.identity) === canonical(selectedFeature.identity)) {
              mapped.readyAfter = new Date(host.now() + registrationWaitMs).toISOString();
              profile.registrationReadyAfter = mapped.readyAfter;
              delete profile.cleanupReview;
              profile.state = 'registered'; profile.cloudState = 'active'; profile.providerRegistered = true; profile.version++; profile.updatedAt = at(); mapped.profileVersion = profile.version; mapped.state = 'active'; saveProfile(profile);
            } else { mapped.state = 'unknown'; profile.cloudState = 'unknown'; saveProfile(profile); if (!host.referencesValid(profile)) invalidateReferences(profile, mapped); }
          } else { mapped.state = 'deleted'; profile.cloudState = 'deleted'; if (profile.version === selectedProfile.version) { profile.state = raw.retainProfile === true ? 'awaiting_recollection' : 'deleted'; profile.references = []; }
            else if (profile.state === 'delete_pending') profile.state = 'awaiting_recollection';
            profile.providerRegistered = false; profile.updatedAt = at(); saveProfile(profile); }
          saveFeature(mapped);
        }
        op.state = 'completed'; saveOperation(op);
      });
      if (action === 'recognize' && object(op.result?.recognition) && op.result.recognition.matched === true) host.changed(actor, classId, interviewId);
    } catch (error) {
      if (target) { try { connections.get(target.id)?.close(); } catch { /* Retain the unknown journal. */ } connections.delete(target.id); }
      if (!closed) transact(() => {
        // Network calls may have taken effect. This operation can only be recovered, never replayed.
        op.state = (error as { outcomeUnknown?: boolean }).outcomeUnknown === false ? 'failed' : 'unknown';
        const providerError = error as { code?: unknown; providerCode?: unknown };
        op.errorCode = typeof providerError.code === 'string' && /^(IFLYTEK_|ONLINE_INTERVIEW_|COLLECTION_)[A-Z0-9_]{1,80}$/.test(providerError.code) ? providerError.code : 'SPEECH_PROVIDER_FAILED';
        if ((typeof providerError.providerCode==='number' && Number.isSafeInteger(providerError.providerCode))
          || (typeof providerError.providerCode==='string' && /^[A-Z0-9_]{1,48}$/.test(providerError.providerCode))) op.providerCode=String(providerError.providerCode);
        saveOperation(op);
        if (target) { const item = stream(target.id)!; item.state = 'unknown'; item.errorCode = op.errorCode; saveStream(item); }
        if (selectedFeature) { const mapped = feature(selectedFeature.profileId)!; if (action === 'register') mapped.state = 'unknown'; saveFeature(mapped);
          const profile = decode<StoredVoiceprint>(db.prepare('SELECT data FROM interview_voiceprints WHERE id=?').get(selectedFeature.profileId));
          if (profile && action === 'register') { profile.cloudState = 'unknown'; if (profile.version === selectedFeature.profileVersion) { profile.state = 'registration_unknown'; profile.providerRegistered = false; } saveProfile(profile); }
        }
        if (createGroup) { const group = decode<Group>(db.prepare('SELECT data FROM interview_speech_groups WHERE id=?').get(groupId));
          if (group?.state === 'pending') db.prepare('UPDATE interview_speech_groups SET data=? WHERE id=?').run(JSON.stringify({ state: 'unknown', owner }), groupId);
        }
      });
      if (closed) throw new InterviewError('NOT_READY');
    }
    return response(actor, classId, interviewId, op.streamId, op);
  }
  return {
    available, voiceprintAvailable,
    reserveStreamAudio(durationMs) { canClaim(); need(Number.isFinite(durationMs) && durationMs > 0 && durationMs <= 200); initialize(); reserve(durationMs,0); },
    hasActiveStream(interviewId) { return hasTables() && db.prepare('SELECT data FROM interview_speech_streams WHERE interview_id=?').all(interviewId).some(row => ['prepared','opening','open','finishing'].includes(decode<Stream>(row)!.state)); },
    invalidateCorrectedSources(interviewId,turnIds) {
      if(!hasTables())return;
      for(const entry of db.prepare('SELECT data FROM interview_voiceprints').all()){
        const profile=decode<StoredVoiceprint>(entry);
        if(!profile?.references.some(ref=>ref.interviewId===interviewId && turnIds.includes(ref.turnId)))continue;
        const mapped=feature(profile.id);
        if(mapped?.state==='active')invalidateReferences(profile,mapped);
      }
    },
    maintainProfile(current, next, operation) {
      if (!current || !hasTables()) return;
      const mapped = feature(current.id); if (!mapped || mapped.state === 'deleted') return;
      if (operation === 'delete') throw new InterviewError('CLOUD_DELETE_REQUIRED');
      next.cloudState = mapped.state;
      if (operation === 'enable') {
        need(mapped.state === 'active', 'CLOUD_OUTCOME_UNKNOWN');
        need(canonical(mapped.identity) === canonical(next.identity) && host.referencesValid(next), 'NOT_READY');
        next.state = 'registered'; next.providerRegistered = true; mapped.profileVersion = next.version; saveFeature(mapped);
      } else if (['pending', 'unknown', 'delete_pending'].includes(mapped.state)) {
        // A local edit may disable a match, but cannot erase an uncertain cloud operation.
        next.state = mapped.state === 'delete_pending' ? 'delete_pending' : 'registration_unknown'; next.providerRegistered = false;
      } else if (operation === 'identity' || operation === 'recollect') {
        next.state = 'awaiting_recollection'; next.providerRegistered = false;
      }
    },
    speech(actor, input) { const task = dispatch(actor, input); pending.add(task); void task.then(() => pending.delete(task), () => pending.delete(task)); return task; },
    stopClaiming() { stopped = true; },
    async idle() { while (pending.size) await Promise.allSettled([...pending]); },
    close() {
      if (closed) return; stopped = true;
      if (hasTables()) transact(() => {
        for (const row of db.prepare('SELECT data FROM interview_speech_operations').all()) {
          const op = decode<Operation>(row)!; if (op.owner.id === owner.id && op.state === 'running') { op.state = 'unknown'; op.errorCode = 'SPEECH_INTERRUPTED'; saveOperation(op); }
        }
        for (const row of db.prepare('SELECT data FROM interview_speech_streams').all()) {
          const item = decode<Stream>(row)!; if (item.owner.id === owner.id && ['opening', 'open', 'finishing'].includes(item.state)) { item.state = 'unknown'; item.errorCode = 'SPEECH_INTERRUPTED'; saveStream(item); }
          else if (item.owner.id === owner.id && item.state === 'prepared') { item.state = 'failed'; item.errorCode = 'SPEECH_NOT_SENT'; item.pendingOperation = null; saveStream(item); }
        }
        for (const row of db.prepare('SELECT data FROM interview_speech_features').all()) {
          const item = decode<Feature>(row)!; if (item.owner.id === owner.id && item.state === 'pending') markRegistrationUnknown(item);
        }
        for (const row of db.prepare('SELECT id,data FROM interview_speech_groups').all()) {
          const item = decode<Group>(row)!; if (item.owner.id === owner.id && item.state === 'pending') db.prepare('UPDATE interview_speech_groups SET data=? WHERE id=?').run(JSON.stringify({ ...item, state: 'unknown' }), String(row.id));
        }
      });
      closed = true; alive.delete(owner.id);
      for (const connection of connections.values()) { try { connection.close(); } catch { /* Unknown is already persisted. */ } } connections.clear();
    },
  };
}
