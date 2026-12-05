import { browserProfileIdentity, browserProfileKey } from '../../../data/browser-participant-roster.mjs';
import { browserServerHoldKey, readBrowserServerHold, readBrowserServerHoldHistory, persistBrowserServerHold, persistBrowserServerRecovery } from '../../../data/browser-write-intent.mjs';
import type { BrowserServerHold, BrowserServerRecovery } from '../../../data/browser-write-intent.mjs';
import { originWriteFence, withLiveOriginWriteProof, assertLiveOriginWriteProof } from './origin-write-fence.ts';
import type { OriginWriteProof, OriginQuiescence } from './origin-write-fence.ts';
import { createConsistentBrowserBackup, verifyConsistentBrowserBackup } from './browser-consistent-backup.ts';
import { privateBackupHash } from './legacy-browser-storage.ts';

export const browserStopIdentityDatabase = 'kdl-browser-stop-identity-v1';
interface ProfileIdentity { schema: 'kdl.browser-stop-identity.v1'; profileId: string; origin: string; publicKey: JsonWebKey; publicKeySha256: string; nonExtractable: true }
interface StoredIdentity extends ProfileIdentity { privateKey: CryptoKey; verifyKey: CryptoKey }
interface ReleaseReceipt {
  status: 'RELEASE_AUTHORIZED'; controllerId: string; operationId: string; epoch: number; revision: number; rosterSha256: string;
  participantId: string; profileId: string; localEpoch: string; snapshotSha256: string; completionId: string; generation: number;
  targetManifestSha256: string; completionSha256: string; automaticRetry: false;
}
interface Snapshot { id: string; profileId: string; origin: string; localEpoch: string; operationId: string; rawJson: string; sha256: string; completion?: ReleaseReceipt }
interface Challenge {
  schema: 'kdl.browser-stop-challenge.v1' | 'kdl.browser-stop-challenge.v2'; controllerId: string; nonce: string; participantId: string; profileId: string; memberId: string; publicKeySha256: string;
  origin: string; dataNamespace: string; operationId: string; epoch: number; revision: number; rosterSha256: string; expiresAt: number;
  recovery?: BrowserServerRecovery;
}
export interface AuthenticatedBrowserStopStatus {
  state: 'idle' | 'preparing' | 'connecting' | 'connected' | 'release-ready' | 'completed' | 'disconnected'; hold: BrowserServerHold | null;
  code: string; localAdmissionFrozen: boolean; serverAuthority: false; automaticRetry: false;
}
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const identifier = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(value);
function fail(code: string): never { throw Object.assign(Error(code), { code, automaticRetry: false }); }
const codeOf = (error: unknown) => object(error) && typeof error.code === 'string' ? error.code : 'BROWSER_STOP_CONNECTION_UNKNOWN';
const requested = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error ?? Error('BROWSER_STOP_STORAGE_FAILED')); });
const completed = (tx: IDBTransaction) => new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error ?? Error('BROWSER_STOP_STORAGE_ABORTED')); tx.onerror = () => {}; });
function exact(value: unknown, keys: string[]): asserts value is Record<string, unknown> { if (!object(value) || Object.keys(value).sort().join(',') !== keys.sort().join(',')) fail('BROWSER_STOP_RESPONSE_INVALID'); }
const encode64 = (bytes: Uint8Array<ArrayBuffer>) => { let text = ''; for (const byte of bytes) text += String.fromCharCode(byte); return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
async function open(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => { const request = factory.open(browserStopIdentityDatabase, 2); let blocked = false;
    request.onupgradeneeded = () => { for (const [name, keyPath] of [['identities','profileId'],['snapshots','id'],['completions','id']]) if (!request.result.objectStoreNames.contains(name!)) request.result.createObjectStore(name!, { keyPath: keyPath! }); };
    request.onblocked = () => { blocked = true; reject(Error('BROWSER_STOP_IDENTITY_BLOCKED')); }; request.onerror = () => reject(request.error);
    request.onsuccess = () => { const db = request.result; if (blocked) { db.close(); return; } db.onversionchange = () => db.close(); resolve(db); };
  });
}
async function stored<T>(factory: IDBFactory, table: string, key: IDBValidKey): Promise<T | null> {
  if (!(await factory.databases()).some(db => db.name === browserStopIdentityDatabase)) return null;
  const db = await open(factory); try { const tx = db.transaction(table, 'readonly'), done = completed(tx); done.catch(() => {}); const value = await requested(tx.objectStore(table).get(key)); await done; return value as T | undefined ?? null; } finally { db.close(); }
}
async function add(factory: IDBFactory, table: string, value: unknown): Promise<void> {
  const db = await open(factory); try { const tx = db.transaction(table, 'readwrite', { durability: 'strict' }), done = completed(tx); done.catch(() => {}); tx.objectStore(table).add(value); await done; } finally { db.close(); }
}
async function saveCompletion(factory: IDBFactory, hold: BrowserServerHold, receipt: ReleaseReceipt): Promise<void> {
  const key = JSON.stringify([hold.profileId,hold.localEpoch,hold.controllerId,hold.operationId,hold.epoch,hold.revision,hold.rosterSha256,hold.snapshotSha256]), db = await open(factory);
  try {
    const tx = db.transaction('completions', 'readwrite', { durability: 'strict' }), done = completed(tx); done.catch(() => {});
    const table = tx.objectStore('completions'), saved = await requested(table.get(key)) as { id: string; receipt: ReleaseReceipt } | undefined;
    if (saved && JSON.stringify(saved.receipt) !== JSON.stringify(receipt)) { tx.abort(); await done.catch(() => {}); fail('BROWSER_STOP_COMPLETION_CHANGED'); }
    table.put({ id: key, receipt }); await done;
  } finally { db.close(); }
  const saved = await stored<{ receipt: ReleaseReceipt }>(factory, 'completions', key);
  if (JSON.stringify(saved?.receipt) !== JSON.stringify(receipt)) fail('BROWSER_STOP_COMPLETION_UNCONFIRMED');
}
function publicIdentity(row: StoredIdentity): ProfileIdentity { return { schema: row.schema, profileId: row.profileId, origin: row.origin, publicKey: structuredClone(row.publicKey), publicKeySha256: row.publicKeySha256, nonExtractable: true }; }
async function validateIdentity(row: StoredIdentity, profileId: string, origin: string): Promise<void> {
  if (!row || row.schema !== 'kdl.browser-stop-identity.v1' || row.profileId !== profileId || row.origin !== origin || row.nonExtractable !== true
    || !(row.privateKey instanceof CryptoKey) || row.privateKey.extractable || row.privateKey.type !== 'private' || row.privateKey.algorithm.name !== 'ECDSA' || !row.privateKey.usages.includes('sign')
    || !(row.verifyKey instanceof CryptoKey) || row.verifyKey.type !== 'public' || !digest(row.publicKeySha256)) fail('BROWSER_STOP_IDENTITY_INVALID');
  const spki = await crypto.subtle.exportKey('spki', row.verifyKey), jwk = await crypto.subtle.exportKey('jwk', row.verifyKey);
  if (await privateBackupHash(new Uint8Array(spki)) !== row.publicKeySha256 || JSON.stringify(jwk) !== JSON.stringify(row.publicKey)) fail('BROWSER_STOP_KEY_MISMATCH');
  const sample = crypto.getRandomValues(new Uint8Array(32)), signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, row.privateKey, sample);
  if (!await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, row.verifyKey, signature, sample)) fail('BROWSER_STOP_KEY_MISMATCH');
}
function checkChallenge(value: unknown, identity: ProfileIdentity, participantId: string, origin: string, recovery: boolean): asserts value is Challenge {
  exact(value, ['schema','controllerId','nonce','participantId','profileId','memberId','publicKeySha256','origin','dataNamespace','operationId','epoch','revision','rosterSha256','expiresAt', ...(recovery ? ['recovery'] : [])]);
  if (value.schema !== (recovery ? 'kdl.browser-stop-challenge.v2' : 'kdl.browser-stop-challenge.v1') || value.origin !== origin || value.profileId !== identity.profileId || value.participantId !== participantId
    || value.publicKeySha256 !== identity.publicKeySha256 || typeof value.controllerId !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(value.controllerId)
    || typeof value.nonce !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value.nonce) || !['memberId','dataNamespace','operationId'].every(key => identifier(value[key]))
    || !digest(value.rosterSha256) || !Number.isSafeInteger(value.epoch) || Number(value.epoch) < 0 || !Number.isSafeInteger(value.revision) || Number(value.revision) < 0
    || typeof value.expiresAt !== 'number' || !Number.isFinite(value.expiresAt) || value.expiresAt <= Date.now()) fail('BROWSER_STOP_CHALLENGE_INVALID');
}

/** Explicit maintenance-only client. Importing or constructing it makes no
 * request and opens no database. Its reports never become server authority. */
export function createAuthenticatedBrowserStop({ factory = globalThis.indexedDB, storage = globalThis.localStorage, locks = globalThis.navigator?.locks,
  origin = globalThis.location?.origin ?? 'unavailable', fetcher = globalThis.fetch.bind(globalThis) }:
  { factory?: IDBFactory; storage?: Storage; locks?: Pick<LockManager, 'request' | 'query'> | null; origin?: string; fetcher?: typeof fetch } = {}) {
  let state: AuthenticatedBrowserStopStatus['state'] = 'idle', code = '', running: Promise<void> | undefined, abort: AbortController | undefined;
  let localSession: OriginQuiescence | undefined;
  // Only the original live response can create this permission. A persisted
  // completion is a description, and cannot recreate a permission after reload.
  let releasePermit: { hold: BrowserServerHold; marker: string; receipt: ReleaseReceipt; proof: OriginWriteProof } | undefined, releaseRequested = false;
  const listeners = new Set<() => void>(); const notify = () => { for (const listener of listeners) listener(); };
  function status(): AuthenticatedBrowserStopStatus { const hold = readBrowserServerHold(storage, origin); return { state, hold, code, localAdmissionFrozen: !!hold || originWriteFence().frozen, serverAuthority: false, automaticRetry: false }; }
  async function identity(create: boolean): Promise<StoredIdentity> {
    if (!factory || !storage || !locks?.request) fail('BROWSER_STOP_PLATFORM_UNAVAILABLE');
    const hold = readBrowserServerHold(storage, origin), previousProfile = storage.getItem(browserProfileKey);
    if (hold && previousProfile !== hold.profileId) fail('BROWSER_STOP_PROFILE_CHANGED');
    const profileId = previousProfile ?? (create ? await browserProfileIdentity({ storage, locks, origin }) : fail('BROWSER_STOP_IDENTITY_REQUIRED'));
    return locks.request('kdl-browser-stop-identity-v1:' + profileId, { mode: 'exclusive' }, async () => {
      let row = await stored<StoredIdentity>(factory, 'identities', profileId);
      if (!row) {
        if (!create || hold) fail('BROWSER_STOP_IDENTITY_REQUIRED');
        const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign','verify']);
        row = { schema: 'kdl.browser-stop-identity.v1', profileId, origin, publicKey: await crypto.subtle.exportKey('jwk', pair.publicKey),
          publicKeySha256: await privateBackupHash(new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey))), nonExtractable: true, privateKey: pair.privateKey, verifyKey: pair.publicKey };
        await add(factory, 'identities', row); row = await stored<StoredIdentity>(factory, 'identities', profileId); if (!row) fail('BROWSER_STOP_IDENTITY_UNCONFIRMED');
      }
      await validateIdentity(row, profileId, origin); return row;
    });
  }
  async function prepareIdentity(): Promise<ProfileIdentity> { return publicIdentity(await identity(true)); }
  async function snapshot(proof: OriginWriteProof, row: StoredIdentity, challenge: Challenge, previous: BrowserServerHold | null): Promise<Snapshot> {
    const originalOperation = previous ? readBrowserServerHoldHistory(storage, origin)[0]!.operationId : challenge.operationId;
    const id = JSON.stringify([row.profileId, proof.epoch, originalOperation]), saved = await stored<Snapshot>(factory, 'snapshots', id);
    if (previous) {
      if (!saved || saved.sha256 !== previous.snapshotSha256 || saved.profileId !== row.profileId || saved.origin !== origin || saved.localEpoch !== proof.epoch || saved.operationId !== originalOperation
        || await privateBackupHash(new TextEncoder().encode(saved.rawJson)) !== saved.sha256) fail('BROWSER_STOP_ORIGINAL_SNAPSHOT_REQUIRED');
      await verifyConsistentBrowserBackup(JSON.parse(saved.rawJson)); return saved;
    }
    if (saved) {
      if (saved.profileId !== row.profileId || saved.origin !== origin || saved.localEpoch !== proof.epoch || saved.operationId !== challenge.operationId
        || await privateBackupHash(new TextEncoder().encode(saved.rawJson)) !== saved.sha256) fail('BROWSER_STOP_ORIGINAL_SNAPSHOT_REQUIRED');
      await verifyConsistentBrowserBackup(JSON.parse(saved.rawJson)); return saved;
    }
    const backup = await createConsistentBrowserBackup({ proof, factory, storage }), rawJson = JSON.stringify(backup);
    const value: Snapshot = { id, profileId: row.profileId, origin, localEpoch: proof.epoch, operationId: challenge.operationId, rawJson, sha256: await privateBackupHash(new TextEncoder().encode(rawJson)) };
    await add(factory, 'snapshots', value); const confirmed = await stored<Snapshot>(factory, 'snapshots', id);
    if (!confirmed || JSON.stringify(confirmed) !== JSON.stringify(value)) fail('BROWSER_STOP_SNAPSHOT_UNCONFIRMED'); return value;
  }
  async function connect(options: { controlOrigin: string; participantId: string; reconcileExisting?: boolean; recoverRound?: boolean }): Promise<AuthenticatedBrowserStopStatus> {
    if (running) fail('BROWSER_STOP_ALREADY_CONNECTING');
    const target = new URL(options.controlOrigin), application = new URL(origin);
    if (target.protocol !== 'https:' || target.origin !== options.controlOrigin || target.username || target.password || target.hostname !== application.hostname || target.origin === origin || !target.port
      || !identifier(options.participantId)) fail('BROWSER_STOP_CONTROL_ORIGIN_INVALID');
    const previous = readBrowserServerHold(storage, origin);
    if (options.recoverRound && !previous) fail('BROWSER_STOP_RECOVERY_REQUIRES_ORIGINAL_HOLD');
    if (previous && !options.reconcileExisting) fail('BROWSER_STOP_RECONCILIATION_REQUIRED');
    if (previous && (previous.controlOrigin !== options.controlOrigin || previous.participantId !== options.participantId)) fail('BROWSER_STOP_BINDING_CHANGED');
    let resolve!: (status: AuthenticatedBrowserStopStatus) => void, reject!: (error: unknown) => void;
    const ready = new Promise<AuthenticatedBrowserStopStatus>((yes, no) => { resolve = yes; reject = no; });
    abort = new AbortController(); releasePermit = undefined; releaseRequested = false; state = 'preparing'; code = ''; notify();
    const work = async () => {
      const row = await identity(false), local = await originWriteFence().begin(), proof = await local.prove(); localSession = local;
      return withLiveOriginWriteProof(proof, async () => {
        const init = (value: unknown): RequestInit => ({ method: 'POST', credentials: 'include', redirect: 'error', cache: 'no-store', signal: abort!.signal,
          headers: { 'content-type': 'application/json', 'x-kdl-maintenance': '1' }, body: JSON.stringify(value) });
        const response = await fetcher(options.controlOrigin + (options.recoverRound ? '/maintenance/recovery-challenge' : '/maintenance/challenge'), init({ participantId: options.participantId }));
        const challenge: unknown = await response.json(); if (!response.ok) fail(object(challenge) && object(challenge.error) && typeof challenge.error.code === 'string' ? challenge.error.code : 'BROWSER_STOP_AUTHENTICATION_FAILED');
        checkChallenge(challenge, row, options.participantId, origin, !!options.recoverRound);
        if (previous && !options.recoverRound && (previous.profileId !== row.profileId || previous.localEpoch !== proof.epoch || previous.controllerId !== challenge.controllerId || previous.memberId !== challenge.memberId
          || previous.operationId !== challenge.operationId || previous.epoch !== challenge.epoch || previous.revision !== challenge.revision || previous.rosterSha256 !== challenge.rosterSha256 || previous.dataNamespace !== challenge.dataNamespace)) fail('BROWSER_STOP_BINDING_CHANGED');
        const saved = await snapshot(proof, row, challenge, previous);
        const hold: BrowserServerHold = { schema: 'kdl.browser-server-bound-hold.v1', origin, controlOrigin: options.controlOrigin, controllerId: challenge.controllerId,
          dataNamespace: challenge.dataNamespace, localEpoch: proof.epoch, memberId: challenge.memberId, nonce: challenge.nonce, operationId: challenge.operationId, participantId: options.participantId,
          preparedAt: previous?.preparedAt ?? new Date().toISOString(), profileId: row.profileId, publicKeySha256: row.publicKeySha256, snapshotSha256: saved.sha256,
          rosterSha256: challenge.rosterSha256, epoch: challenge.epoch, revision: challenge.revision };
        if (options.recoverRound) { if (!previous || !challenge.recovery) fail('BROWSER_STOP_RECOVERY_CHALLENGE_INVALID'); persistBrowserServerRecovery(storage, previous, hold, challenge.recovery); }
        else persistBrowserServerHold(storage, hold);
        state = 'connecting'; notify();
        const signed = JSON.stringify({ challenge, localEpoch: proof.epoch, snapshotSha256: saved.sha256, durableHold: true });
        const signature = encode64(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, row.privateKey, new TextEncoder().encode(signed))));
        const stream = await fetcher(options.controlOrigin + '/maintenance/hold', init({ participantId: options.participantId, challenge, localEpoch: proof.epoch, snapshotSha256: saved.sha256, signature }));
        if (!stream.ok || !stream.body || !/application\/x-ndjson/i.test(stream.headers.get('content-type') ?? '')) fail('BROWSER_STOP_HOLD_REJECTED');
        const reader = stream.body.getReader(), decoder = new TextDecoder('utf-8', { fatal: true }); let buffer = '', connected = false;
        try { for (;;) {
          const chunk = await reader.read(); if (chunk.done) fail('BROWSER_STOP_CONNECTION_LOST'); buffer += decoder.decode(chunk.value, { stream: true });
          if (buffer.length > 8192) fail('BROWSER_STOP_RESPONSE_INVALID');
          let end; while ((end = buffer.indexOf('\n')) !== -1) { const line = buffer.slice(0, end); buffer = buffer.slice(end + 1); if (!line) continue;
            const receipt: unknown = JSON.parse(line);
            if (connected) {
              if (releasePermit) fail('BROWSER_STOP_RESPONSE_INVALID');
              exact(receipt, ['status','controllerId','operationId','epoch','revision','rosterSha256','participantId','profileId','localEpoch','snapshotSha256','completionId','generation','targetManifestSha256','completionSha256','automaticRetry']);
              if (receipt.status !== 'RELEASE_AUTHORIZED' || receipt.automaticRetry !== false || receipt.controllerId !== hold.controllerId || receipt.operationId !== hold.operationId
                || receipt.epoch !== hold.epoch || receipt.revision !== hold.revision || receipt.rosterSha256 !== hold.rosterSha256 || receipt.participantId !== hold.participantId
                || receipt.profileId !== hold.profileId || receipt.localEpoch !== hold.localEpoch || receipt.snapshotSha256 !== hold.snapshotSha256 || !identifier(receipt.completionId)
                || !Number.isSafeInteger(receipt.generation) || Number(receipt.generation) < 1 || !digest(receipt.targetManifestSha256) || !digest(receipt.completionSha256)) fail('BROWSER_STOP_COMPLETION_INVALID');
              await saveCompletion(factory, hold, receipt as unknown as ReleaseReceipt); assertLiveOriginWriteProof(proof);
              if (abort!.signal.aborted) fail('BROWSER_STOP_CONNECTION_LOST');
              const marker = storage.getItem(browserServerHoldKey);
              if (!marker || JSON.stringify(readBrowserServerHold(storage, origin)) !== JSON.stringify(hold)) fail('BROWSER_STOP_BINDING_CHANGED');
              releasePermit = { hold, marker, receipt: receipt as unknown as ReleaseReceipt, proof }; state = 'release-ready'; notify(); continue;
            }
            exact(receipt, ['status','operationId','controllerId','automaticRetry']);
            if (receipt.status !== 'HOLD_CONNECTED' || receipt.operationId !== challenge.operationId || receipt.controllerId !== challenge.controllerId || receipt.automaticRetry !== false) fail('BROWSER_STOP_RESPONSE_INVALID');
            connected = true; state = 'connected'; notify(); resolve(status());
          }
        } } catch (error) { if (!releaseRequested || !releasePermit) throw error; }
        finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
      });
    };
    running = work().catch(error => { abort?.abort(); releasePermit = undefined; state = 'disconnected'; code = codeOf(error); notify(); reject(error); }).finally(() => { running = undefined; });
    return ready;
  }
  async function finishVerification(): Promise<AuthenticatedBrowserStopStatus> {
    const permit = releasePermit;
    if (!permit || state !== 'release-ready' || !running || !localSession || releaseRequested) fail('BROWSER_STOP_LIVE_COMPLETION_REQUIRED');
    assertLiveOriginWriteProof(permit.proof);
    if (storage.getItem(browserServerHoldKey) !== permit.marker) fail('BROWSER_STOP_BINDING_CHANGED');
    releaseRequested = true; abort!.abort(); await running;
    if (releasePermit !== permit || storage.getItem(browserServerHoldKey) !== permit.marker) fail('BROWSER_STOP_LIVE_COMPLETION_REQUIRED');
    try {
      storage.removeItem(browserServerHoldKey);
      if (readBrowserServerHold(storage, origin)) fail('BROWSER_STOP_RELEASE_UNCONFIRMED');
      await localSession.release();
    } catch (error) {
      storage.setItem(browserServerHoldKey, permit.marker); releasePermit = undefined; state = 'disconnected'; code = codeOf(error); notify(); throw error;
    }
    releasePermit = undefined; localSession = undefined; state = 'completed'; code = ''; notify(); return status();
  }
  async function readSnapshot(): Promise<{ rawJson: string; sha256: string }> {
    const hold = readBrowserServerHold(storage, origin); if (!hold) fail('BROWSER_STOP_ORIGINAL_SNAPSHOT_REQUIRED');
    const original = readBrowserServerHoldHistory(storage, origin)[0]!;
    const saved = await stored<Snapshot>(factory, 'snapshots', JSON.stringify([hold.profileId, hold.localEpoch, original.operationId]));
    if (!saved || saved.sha256 !== hold.snapshotSha256 || await privateBackupHash(new TextEncoder().encode(saved.rawJson)) !== saved.sha256) fail('BROWSER_STOP_ORIGINAL_SNAPSHOT_REQUIRED');
    await verifyConsistentBrowserBackup(JSON.parse(saved.rawJson)); return { rawJson: saved.rawJson, sha256: saved.sha256 };
  }
  return Object.freeze({ prepareIdentity, connect, readSnapshot, finishVerification, status, subscribe(listener: () => void) { listeners.add(listener); return () => listeners.delete(listener); },
    disconnect() { releasePermit = undefined; abort?.abort(); } });
}
export type AuthenticatedBrowserStop = ReturnType<typeof createAuthenticatedBrowserStop>;
let sharedClient: AuthenticatedBrowserStop | undefined;
export const authenticatedBrowserStop = () => sharedClient ??= createAuthenticatedBrowserStop();
