import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto';
import type { JsonWebKey, KeyObject } from 'node:crypto';
import { createServer } from 'node:https';
import type { ServerOptions } from 'node:https';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { lstatSync, readFileSync, realpathSync, mkdirSync, openSync, writeFileSync, fsyncSync, closeSync } from 'node:fs';
import { resolve, dirname, isAbsolute, relative, sep } from 'node:path';
import { assertCurrentWriterInventoryReview, withWriterInventoryReview } from './writer-inventory.mjs';
import type { WriterInventoryReview } from './writer-inventory.mjs';
import { openMembers } from '../m025-members.mjs';
import { assertCommittedHandoff } from './runtime-handoff.mjs';
import { assertCollectionSupervisorRecoveryCurrent, assertCollectionSupervisorLeaseCurrent } from './supervisor-lease.mjs';

export interface BrowserStopBinding {
  participantId: string; profileId: string; memberId: string; publicKey: JsonWebKey; publicKeySha256: string;
}
export interface BrowserStopChallenge {
  schema: 'kdl.browser-stop-challenge.v1' | 'kdl.browser-stop-challenge.v2'; controllerId: string; nonce: string; participantId: string; profileId: string;
  memberId: string; publicKeySha256: string; origin: string; dataNamespace: string;
  operationId: string; epoch: number; revision: number; rosterSha256: string; expiresAt: number;
  recovery?: { schema: 'kdl.browser-stop-recovery.v1'; previousControllerId: string; previousOperationId: string;
    previousEpoch: number; previousRevision: number; previousRosterSha256: string; localEpoch: string; snapshotSha256: string; transitionSha256: string };
}
export interface BrowserStopParticipant {
  participantId: string; profileId: string; memberId: string; localEpoch: string; snapshotSha256: string;
  controllerId: string; publicKeySha256: string; controlStateSha256: string;
  takeoverSafe: true; controlOrigin: string;
}
interface LiveProof {
  review: WriterInventoryReview; participants: readonly BrowserStopParticipant[]; assert(): void; readers: number; signal: AbortSignal;
  closing: boolean; drained?: () => void;
}
const proofs = new WeakMap<object, LiveProof>();
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const digest = /^[a-f0-9]{64}$/;
const identifier = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/;
function fail(code: string): never { throw Object.assign(Error(code), { code }); }
function overlaps(left: string, right: string): boolean {
  const key = (path: string) => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
  const contains = (parent: string, child: string) => { const part = relative(key(parent), key(child)); return !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep); };
  return contains(left, right) || contains(right, left);
}
function safeControlPath(path: string): string {
  if (!isAbsolute(path) || /[\0\r\n]/.test(path)) fail('BROWSER_STOP_CONTROL_PATH_INVALID');
  const normalized = resolve(path), key = (value: string) => process.platform === 'win32' ? value.toLowerCase() : value;
  let current = normalized;
  for (;;) {
    try { const info = lstatSync(current); if (info.isSymbolicLink() || info.isFile() && info.nlink !== 1 || key(realpathSync(current)) !== key(current)) fail('BROWSER_STOP_CONTROL_PATH_INVALID'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    const parent = dirname(current); if (parent === current) break; current = parent;
  }
  return normalized;
}
function publicMaterial(input: JsonWebKey): { key: KeyObject; fingerprint: string } {
  if (!input || input.kty !== 'EC' || input.crv !== 'P-256' || typeof input.x !== 'string' || typeof input.y !== 'string' || input.d !== undefined)
    fail('BROWSER_STOP_KEY_INVALID');
  const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: input.x, y: input.y }, format: 'jwk' });
  return { key, fingerprint: hash(key.export({ format: 'der', type: 'spki' })) };
}
function sameReview(a: WriterInventoryReview, b: WriterInventoryReview): boolean {
  return a === b && a.operationId === b.operationId && a.epoch === b.epoch && a.rosterSha256 === b.rosterSha256;
}
export function assertBrowserStopProofCurrent(proof: unknown, review: WriterInventoryReview): readonly BrowserStopParticipant[] {
  const live = typeof proof === 'object' && proof !== null ? proofs.get(proof) : undefined;
  if (!live || !sameReview(live.review, assertCurrentWriterInventoryReview(review))) fail('BROWSER_STOP_PROOF_INVALID');
  live.assert(); return live.participants;
}
export async function withBrowserStopProofRead<T>(proof: unknown, review: WriterInventoryReview, work: () => Promise<T>): Promise<T> {
  assertBrowserStopProofCurrent(proof, review); const live = proofs.get(proof as object)!;
  if (live.closing) fail('BROWSER_STOP_PROOF_CLOSING'); live.readers++;
  try { const result = await work(); assertBrowserStopProofCurrent(proof, review); return result; }
  finally { if (--live.readers === 0) live.drained?.(); }
}
export function browserStopProofSignal(proof: unknown, review: WriterInventoryReview): AbortSignal {
  assertBrowserStopProofCurrent(proof, review); return proofs.get(proof as object)!.signal;
}

/** Separate HTTPS control listener survives replacement of the business host.
 * A pinned profile key AND the original member cookie authenticate each hold.
 * No enrollment, retirement, business request, ASR or resume route exists here.
 * A live response is held for the entire native browser-lock interval. Losing
 * it invalidates the capability; neither TTL nor a saved report grants proof. */
export async function startBrowserStopControl(options: {
  review: WriterInventoryReview; controlOrigin: string; host?: string; tls: Pick<ServerOptions, 'key' | 'cert'>;
  memberDirectory: string; controlDirectory: string; bindings: BrowserStopBinding[];
  recovery?: { supervisorProof: unknown; previousControlDirectory: string };
  /** Reopen an already committed control listener using the actual live owner,
   * never a serialized completion or a second cold-recovery transition. */
  completion?: unknown;
}) {
  const review = assertCurrentWriterInventoryReview(options.review), url = new URL(options.controlOrigin), app = new URL(review.origin);
  if (url.protocol !== 'https:' || url.origin !== options.controlOrigin || url.username || url.password || url.hostname !== app.hostname
    || url.origin === app.origin || !url.port) fail('BROWSER_STOP_CONTROL_ORIGIN_INVALID');
  const members = openMembers(options.memberDirectory); members.check();
  const bindings = new Map<string, BrowserStopBinding & { key: KeyObject }>();
  const challenges = new Map<string, BrowserStopChallenge>();
  const holds = new Map<string, { response: ServerResponse; row: BrowserStopParticipant; abort: AbortController }>();
  const active = new Set<LiveProof>(); let closed = false;
  const sockets = new Set<Duplex>(); let closing: Promise<void> | undefined;
  let committed: unknown = options.completion;
  if (options.recovery && options.completion !== undefined) fail('BROWSER_STOP_RECOVERY_BINDING_INVALID');
  for (const binding of options.bindings) {
    const participant = review.participants.find(row => row.id === binding.participantId);
    if (!participant || !['managed-browser','legacy-client','offline-device'].includes(participant.kind)
      || !['nuxt-fence-v1','legacy-bridge-v1'].includes(participant.protocol)
      || participant.profileId !== binding.profileId || participant.origin !== review.origin || !identifier.test(binding.memberId)
      || bindings.has(binding.participantId) || !digest.test(binding.publicKeySha256)) fail('BROWSER_STOP_BINDING_INVALID');
    const material = publicMaterial(binding.publicKey);
    if (material.fingerprint !== binding.publicKeySha256) fail('BROWSER_STOP_KEY_MISMATCH');
    members.active(binding.memberId); bindings.set(binding.participantId, { ...binding, key: material.key });
  }
  const directory = safeControlPath(options.controlDirectory), stateFile = resolve(directory, 'browser-stop-control.json');
  if ([options.memberDirectory, review.stateDirectory].some(path => overlaps(path, directory))) fail('BROWSER_STOP_CONTROL_PATH_INVALID');
  mkdirSync(directory, { recursive: true, mode: 0o700 }); safeControlPath(stateFile);
  const expectedBinding = JSON.stringify({ origin: review.origin, controlOrigin: options.controlOrigin, dataNamespace: review.dataNamespace,
    stateDirectory: review.stateDirectory, operationId: review.operationId, epoch: review.epoch, revision: review.revision, rosterSha256: review.rosterSha256,
    profiles: [...bindings.values()].map(row => ({ participantId: row.participantId, profileId: row.profileId, memberId: row.memberId, publicKeySha256: row.publicKeySha256 })).sort((a,b) => a.participantId.localeCompare(b.participantId)) });
  const recoveryBinding = options.recovery ? hash(JSON.stringify({
    supervisor: assertCollectionSupervisorLeaseCurrent(options.recovery.supervisorProof),
    originalCommit: assertCollectionSupervisorRecoveryCurrent(options.recovery.supervisorProof).rawPayloadSha256,
    previousControlSha256: hash(readFileSync(safeControlPath(resolve(options.recovery.previousControlDirectory, 'browser-stop-control.json')))),
  })) : undefined;
  let saved: { schema: string; binding: string; controllerId: string; recoveryBinding?: string };
  try { saved = JSON.parse(readFileSync(stateFile,'utf8')) as typeof saved; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    if (options.completion !== undefined) fail('BROWSER_STOP_ORIGINAL_CONTROL_REQUIRED');
    saved = { schema: recoveryBinding ? 'kdl.browser-stop-control.v2' : 'kdl.browser-stop-control.v1', binding: expectedBinding,
      controllerId: randomBytes(24).toString('base64url'), ...(recoveryBinding ? { recoveryBinding } : {}) };
    const fd = openSync(stateFile,'wx',0o600); try { writeFileSync(fd,JSON.stringify(saved)+'\n'); fsyncSync(fd); } finally { closeSync(fd); }
  }
  if (!['kdl.browser-stop-control.v1','kdl.browser-stop-control.v2'].includes(saved.schema) || saved.binding !== expectedBinding || !/^[A-Za-z0-9_-]{32}$/.test(saved.controllerId)) fail('BROWSER_STOP_CONTROL_BINDING_CHANGED');
  if (saved.schema === 'kdl.browser-stop-control.v2') {
    if (!digest.test(saved.recoveryBinding ?? '')) fail('BROWSER_STOP_CONTROL_BINDING_CHANGED');
    if (!recoveryBinding && options.completion === undefined) fail('BROWSER_STOP_RECOVERY_PROOF_REQUIRED');
    if (recoveryBinding && saved.recoveryBinding !== recoveryBinding) fail('BROWSER_STOP_RECOVERY_BINDING_CHANGED');
  } else if (recoveryBinding || saved.recoveryBinding !== undefined) fail('BROWSER_STOP_RECOVERY_BINDING_CHANGED');
  const controllerId = saved.controllerId, savedHash = hash(readFileSync(stateFile));
  if (options.completion !== undefined) {
    const complete = assertCommittedHandoff(options.completion, { operationId: review.operationId, epoch: review.epoch,
      revision: review.revision, rosterSha256: review.rosterSha256, origin: review.origin, dataNamespace: review.dataNamespace });
    for (const binding of bindings.values()) {
      const old = complete.browserHolds.find(row => row.participantId === binding.participantId);
      if (!old || old.profileId !== binding.profileId || old.controllerId !== controllerId || old.publicKeySha256 !== binding.publicKeySha256
        || old.controlStateSha256 !== savedHash) fail('BROWSER_STOP_COMPLETION_BINDING_MISMATCH');
    }
  }
  const recoveries = new Map<string, NonNullable<BrowserStopChallenge['recovery']>>();
  let previousControl: { path: string; sha256: string } | undefined;
  if (options.recovery) {
    const recovered = assertCollectionSupervisorRecoveryCurrent(options.recovery.supervisorProof);
    const previousFile = safeControlPath(resolve(options.recovery.previousControlDirectory, 'browser-stop-control.json'));
    if (overlaps(options.recovery.previousControlDirectory, directory)) fail('BROWSER_STOP_RECOVERY_BINDING_INVALID');
    const bytes = readFileSync(previousFile), previous = JSON.parse(bytes.toString('utf8')) as { schema?: unknown; binding?: unknown; controllerId?: unknown };
    if (!['kdl.browser-stop-control.v1','kdl.browser-stop-control.v2'].includes(String(previous.schema)) || typeof previous.binding !== 'string' || typeof previous.controllerId !== 'string'
      || !/^[A-Za-z0-9_-]{32}$/.test(previous.controllerId)) fail('BROWSER_STOP_RECOVERY_BINDING_INVALID');
    const old = JSON.parse(previous.binding) as Record<string, unknown>, payload = recovered.payload;
    const samePath = (left: unknown, right: string) => typeof left === 'string' && (process.platform === 'win32'
      ? resolve(left).toLowerCase() === resolve(right).toLowerCase() : resolve(left) === resolve(right));
    if (old.origin !== review.origin || old.controlOrigin !== options.controlOrigin || old.dataNamespace !== review.dataNamespace
      || old.operationId !== (payload.maintenanceOperationId ?? recovered.operationId) || old.operationId === review.operationId
      || old.epoch !== payload.epoch || old.revision !== payload.revision || old.rosterSha256 !== payload.rosterSha256
      || !samePath(old.stateDirectory, recovered.sourceBinding.stateDirectory) || !samePath(review.stateDirectory, recovered.binding.stateDirectory)
      || recovered.binding.origin !== review.origin || !Array.isArray(old.profiles) || !Array.isArray(payload.browserHolds)) fail('BROWSER_STOP_RECOVERY_BINDING_INVALID');
    for (const binding of bindings.values()) {
      const pinned = old.profiles.find((value: Record<string, unknown>) => value.participantId === binding.participantId) as Record<string, unknown> | undefined;
      const hold = payload.browserHolds.find((value: Record<string, unknown>) => value.participantId === binding.participantId) as Record<string, unknown> | undefined;
      if (!pinned || !hold || pinned.profileId !== binding.profileId || hold.profileId !== binding.profileId || pinned.memberId !== binding.memberId
        || pinned.publicKeySha256 !== binding.publicKeySha256 || typeof hold.localEpoch !== 'string' || !identifier.test(hold.localEpoch)
        || hold.controllerId !== previous.controllerId || hold.publicKeySha256 !== binding.publicKeySha256 || hold.controlStateSha256 !== hash(bytes)
        || typeof hold.snapshotSha256 !== 'string' || !digest.test(hold.snapshotSha256)) fail('BROWSER_STOP_RECOVERY_BINDING_INVALID');
      const transition = { schema: 'kdl.browser-stop-recovery.v1' as const, previousControllerId: previous.controllerId,
        previousOperationId: String(old.operationId), previousEpoch: Number(old.epoch), previousRevision: Number(old.revision),
        previousRosterSha256: String(old.rosterSha256), localEpoch: hold.localEpoch, snapshotSha256: hold.snapshotSha256 };
      recoveries.set(binding.participantId, Object.freeze({ ...transition, transitionSha256: hash(JSON.stringify({ transition,
        originalCommit: recovered.rawPayloadSha256, generation: recovered.generation, nextBinding: expectedBinding, controllerId,
        participantId: binding.participantId, publicKeySha256: binding.publicKeySha256 })) }));
    }
    previousControl = { path: previousFile, sha256: hash(bytes) };
  }
  const assertRecovery = () => {
    if (!options.recovery || !previousControl) fail('BROWSER_STOP_RECOVERY_PROOF_REQUIRED');
    safeControlPath(previousControl.path);
    if (hash(readFileSync(previousControl.path)) !== previousControl.sha256) fail('BROWSER_STOP_RECOVERY_BINDING_CHANGED');
    // Before transfer only the actual previous supervisor death proof allows a
    // new round. After transfer the new live committed owner is the authority.
    assertCollectionSupervisorLeaseCurrent(options.recovery.supervisorProof);
    if (committed === undefined) assertCollectionSupervisorRecoveryCurrent(options.recovery.supervisorProof);
    else assertCommittedHandoff(committed, { operationId: review.operationId, epoch: review.epoch, revision: review.revision,
      rosterSha256: review.rosterSha256, origin: review.origin, dataNamespace: review.dataNamespace });
  };
  const assertRecoveryContinuity = () => {
    if (committed !== undefined) {
      assertCommittedHandoff(committed, { operationId: review.operationId, epoch: review.epoch, revision: review.revision,
        rosterSha256: review.rosterSha256, origin: review.origin, dataNamespace: review.dataNamespace });
    }
    if (!options.recovery || !previousControl) return;
    safeControlPath(previousControl.path);
    if (hash(readFileSync(previousControl.path)) !== previousControl.sha256) fail('BROWSER_STOP_RECOVERY_BINDING_CHANGED');
    assertCollectionSupervisorLeaseCurrent(options.recovery.supervisorProof);
  };
  const check = () => { if (closed) fail('BROWSER_STOP_CONTROL_CLOSED'); safeControlPath(stateFile);
    if (hash(readFileSync(stateFile)) !== savedHash) fail('BROWSER_STOP_CONTROL_BINDING_CHANGED'); assertCurrentWriterInventoryReview(review); };
  const invalidate = (participantId: string) => {
    const hold = holds.get(participantId); if (!hold) return;
    hold.abort.abort(); holds.delete(participantId);
    for (const live of active) if (live.participants.some(row => row.participantId === participantId)) {
      // live.assert observes the missing original response; signal stops work
      // before its next irreversible boundary.
      signals.get(live)?.abort();
    }
  };
  const signals = new WeakMap<LiveProof, AbortController>();
  const cookie = (request: IncomingMessage) => {
    const header = request.headers.cookie;
    if (typeof header !== 'string') fail('BROWSER_STOP_UNAUTHORIZED');
    const rows = header.split(';').map(row => row.trim()).filter(row => row.startsWith('kdl_team='));
    if (rows.length !== 1) fail('BROWSER_STOP_UNAUTHORIZED'); return rows[0]!.slice('kdl_team='.length);
  };
  const send = (res: ServerResponse, status: number, value: unknown) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(value)); };
  const releaseMessage = (row: BrowserStopParticipant) => {
    const completion = assertCommittedHandoff(committed, { operationId: review.operationId, epoch: review.epoch, revision: review.revision,
      rosterSha256: review.rosterSha256, origin: review.origin, dataNamespace: review.dataNamespace });
    const original = completion.browserHolds.find(item => item.participantId === row.participantId);
    if (!original || original.profileId !== row.profileId || original.localEpoch !== row.localEpoch || original.snapshotSha256 !== row.snapshotSha256)
      fail('BROWSER_STOP_COMPLETION_BINDING_MISMATCH');
    if (original.controllerId !== row.controllerId || original.publicKeySha256 !== row.publicKeySha256 || original.controlStateSha256 !== row.controlStateSha256)
      fail('BROWSER_STOP_COMPLETION_BINDING_MISMATCH');
    return { status: 'RELEASE_AUTHORIZED' as const, controllerId, operationId: review.operationId, epoch: review.epoch, revision: review.revision,
      rosterSha256: review.rosterSha256, participantId: row.participantId, profileId: row.profileId, localEpoch: row.localEpoch,
      snapshotSha256: row.snapshotSha256, completionId: completion.completionId, generation: completion.generation,
      targetManifestSha256: completion.targetManifestSha256, completionSha256: completion.completionSha256, automaticRetry: false as const };
  };
  const read = async (req: IncomingMessage) => {
    const length = req.headers['content-length'];
    if (typeof length !== 'string' || !/^[1-9][0-9]{0,5}$/.test(length) || Number(length) > 16384 || req.headers['content-type'] !== 'application/json') fail('BROWSER_STOP_REQUEST_INVALID');
    const chunks: Buffer[] = []; let count = 0;
    for await (const chunk of req) { const bytes = Buffer.from(chunk); count += bytes.length; if (count > Number(length)) fail('BROWSER_STOP_REQUEST_INVALID'); chunks.push(bytes); }
    if (count !== Number(length)) fail('BROWSER_STOP_REQUEST_INVALID');
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail('BROWSER_STOP_REQUEST_INVALID'); return value as Record<string, unknown>;
  };
  const server = createServer({ ...options.tls, minVersion: 'TLSv1.2', requestTimeout: 10000, headersTimeout: 5000 }, async (req, res) => {
    try {
      check();
      const names = req.rawHeaders.filter((_, index) => index % 2 === 0).map(name => name.toLowerCase());
      if (req.headers.host !== url.host || req.headers.origin !== review.origin || new Set(names).size !== names.length
        || names.some(name => name === 'forwarded' || name.startsWith('x-forwarded-'))
        || ['authorization','transfer-encoding','content-encoding'].some(name => req.headers[name] !== undefined)) fail('BROWSER_STOP_REQUEST_INVALID');
      if (!['/maintenance/challenge','/maintenance/recovery-challenge','/maintenance/hold'].includes(req.url ?? '')) fail('BROWSER_STOP_REQUEST_INVALID');
      res.setHeader('Access-Control-Allow-Origin', review.origin); res.setHeader('Access-Control-Allow-Credentials', 'true'); res.setHeader('Vary', 'Origin');
      if (req.method === 'OPTIONS') {
        if (req.headers['access-control-request-method'] !== 'POST' || (req.headers['access-control-request-headers'] ?? '').toString().toLowerCase() !== 'content-type,x-kdl-maintenance') fail('BROWSER_STOP_REQUEST_INVALID');
        res.writeHead(204, { 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type, X-KDL-Maintenance', 'Cache-Control': 'no-store' }); res.end(); return;
      }
      if (req.method !== 'POST' || req.headers['x-kdl-maintenance'] !== '1') fail('BROWSER_STOP_REQUEST_INVALID');
      const owner = members.authenticate(cookie(req)); members.rate(owner);
      const body = await read(req), participantId = body.participantId;
      const binding = typeof participantId === 'string' ? bindings.get(participantId) : undefined;
      if (!binding || binding.memberId !== owner) fail('BROWSER_STOP_UNAUTHORIZED');
      if (req.url === '/maintenance/challenge' || req.url === '/maintenance/recovery-challenge') {
        if (Object.keys(body).sort().join(',') !== 'participantId') fail('BROWSER_STOP_REQUEST_INVALID');
        if (holds.has(binding.participantId)) fail('BROWSER_STOP_ALREADY_HELD');
        const recovering = req.url === '/maintenance/recovery-challenge', recovery = recoveries.get(binding.participantId);
        if (recovering) { assertRecovery(); if (!recovery) fail('BROWSER_STOP_RECOVERY_BINDING_INVALID'); }
        else if (recovery) assertRecoveryContinuity();
        const challenge: BrowserStopChallenge = { schema: 'kdl.browser-stop-challenge.v1', controllerId, nonce: randomBytes(32).toString('base64url'),
          participantId: binding.participantId, profileId: binding.profileId, memberId: owner, publicKeySha256: binding.publicKeySha256,
          origin: review.origin, dataNamespace: review.dataNamespace, operationId: review.operationId, epoch: review.epoch,
          revision: review.revision, rosterSha256: review.rosterSha256, expiresAt: Date.now() + 60000 };
        if (recovering) { challenge.schema = 'kdl.browser-stop-challenge.v2'; challenge.recovery = recovery!; }
        challenges.set(binding.participantId, challenge); send(res, 200, challenge); return;
      }
      if (Object.keys(body).sort().join(',') !== 'challenge,localEpoch,participantId,signature,snapshotSha256') fail('BROWSER_STOP_REQUEST_INVALID');
      const challenge = challenges.get(binding.participantId);
      if (!challenge || Date.now() > challenge.expiresAt || JSON.stringify(body.challenge) !== JSON.stringify(challenge)) fail('BROWSER_STOP_CHALLENGE_INVALID');
      if (typeof body.localEpoch !== 'string' || !identifier.test(body.localEpoch) || typeof body.snapshotSha256 !== 'string' || !digest.test(body.snapshotSha256)
        || typeof body.signature !== 'string' || !/^[A-Za-z0-9_-]{86}$/.test(body.signature)) fail('BROWSER_STOP_REQUEST_INVALID');
      if (challenge.recovery) { assertRecovery(); if (body.localEpoch !== challenge.recovery.localEpoch || body.snapshotSha256 !== challenge.recovery.snapshotSha256)
        fail('BROWSER_STOP_RECOVERY_SNAPSHOT_CHANGED'); }
      else if (recoveries.has(binding.participantId)) assertRecoveryContinuity();
      const signed = JSON.stringify({ challenge, localEpoch: body.localEpoch, snapshotSha256: body.snapshotSha256, durableHold: true });
      if (!verify('sha256', Buffer.from(signed), { key: binding.key, dsaEncoding: 'ieee-p1363' }, Buffer.from(body.signature, 'base64url'))) fail('BROWSER_STOP_SIGNATURE_INVALID');
      if (holds.has(binding.participantId)) fail('BROWSER_STOP_ALREADY_HELD');
      challenges.delete(binding.participantId); // each nonce can establish exactly one original connection
      const abort = new AbortController();
      const row: BrowserStopParticipant = Object.freeze({ participantId: binding.participantId, profileId: binding.profileId, memberId: owner,
        localEpoch: body.localEpoch, snapshotSha256: body.snapshotSha256, takeoverSafe: true, controlOrigin: options.controlOrigin,
        controllerId, publicKeySha256: binding.publicKeySha256, controlStateSha256: savedHash });
      const release = committed === undefined ? undefined : releaseMessage(row);
      holds.set(binding.participantId, { response: res, row, abort });
      res.once('close', () => invalidate(binding.participantId));
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.write(JSON.stringify({ status: 'HOLD_CONNECTED', operationId: review.operationId, controllerId, automaticRetry: false }) + '\n');
      if (release) res.write(JSON.stringify(release) + '\n');
      // No timeout can turn a missing client into a stopped client. The listener
      // remains separate from the replaceable API and never ends a hold silently.
    } catch (error) {
      if (!res.headersSent) send(res, 409, { error: { code: typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : 'BROWSER_STOP_REQUEST_INVALID', automaticRetry: false } });
      else res.destroy();
    }
  });
  // HTTPS clients may open TCP/TLS connections before sending any HTTP request.
  // They are owned by this listener too; response.destroy() cannot reach them.
  server.on('connection', socket => {
    if (closed) { socket.destroy(); return; }
    sockets.add(socket); socket.once('close', () => sockets.delete(socket));
  });
  await new Promise<void>((done, reject) => { server.once('error', reject); server.listen(Number(url.port), options.host ?? url.hostname, () => { server.off('error', reject); done(); }); });
  return Object.freeze({
    origin: options.controlOrigin,
    status() { check(); return { connected: [...holds.keys()].sort(), expected: [...bindings.keys()].sort(), liveAuthority: false }; },
    complete(completion: unknown) {
      check();
      assertCommittedHandoff(completion, { operationId: review.operationId, epoch: review.epoch, revision: review.revision,
        rosterSha256: review.rosterSha256, origin: review.origin, dataNamespace: review.dataNamespace });
      // This closure retains the real current runtime capability. Saved JSON
      // cannot authorize a browser release, even after this listener restarts.
      const previous = committed; committed = completion;
      let releases: { response: ServerResponse; message: ReturnType<typeof releaseMessage> }[];
      try { releases = [...holds.values()].map(hold => { members.active(hold.row.memberId); return { response: hold.response, message: releaseMessage(hold.row) }; }); }
      catch (error) { committed = previous; throw error; }
      for (const release of releases) release.response.write(JSON.stringify(release.message) + '\n');
      return { status: 'COMPLETION_DELIVERED' as const, connected: releases.length, liveAuthority: false as const, automaticRetry: false as const };
    },
    async withProof<T>(work: (proof: object) => Promise<T>): Promise<T> {
      return withWriterInventoryReview(review, async () => {
        check(); const rows = review.participants.filter(row => ['managed-browser','legacy-client','offline-device'].includes(row.kind));
        if (!rows.length) fail('BROWSER_STOP_INVENTORY_EMPTY');
        const originals = rows.map(row => { const held = holds.get(row.id); if (!held) fail('BROWSER_STOP_PARTICIPANT_UNRESOLVED'); return held; });
        const signal = new AbortController();
        const live: LiveProof = { review, participants: Object.freeze(originals.map(row => row.row)), readers: 0, closing: false, signal: signal.signal, assert() {
          check(); assertRecoveryContinuity(); if (signal.signal.aborted) fail('BROWSER_STOP_CONNECTION_LOST');
          for (const hold of originals) {
            members.active(hold.row.memberId);
            if (hold.abort.signal.aborted || hold.response.destroyed || holds.get(hold.row.participantId) !== hold) fail('BROWSER_STOP_CONNECTION_LOST');
          }
        } };
        signals.set(live, signal); active.add(live); const proof = Object.freeze({ schema: 'kdl.browser-stop-live.v1' }); proofs.set(proof, live);
        try { return await withBrowserStopProofRead(proof, review, () => work(proof)); }
        finally {
          live.closing = true;
          if (live.readers) await new Promise<void>(done => { live.drained = done; });
          proofs.delete(proof); active.delete(live); signal.abort();
        }
      });
    },
    async close() {
      if (closing) return closing;
      if (active.size) fail('BROWSER_STOP_READER_BUSY'); closed = true;
      for (const [id, hold] of holds) { invalidate(id); hold.response.destroy(); }
      closing = new Promise<void>((done, reject) => {
        server.close(error => error ? reject(error) : done());
        for (const socket of sockets) socket.destroy();
      });
      await closing;
    },
  });
}
