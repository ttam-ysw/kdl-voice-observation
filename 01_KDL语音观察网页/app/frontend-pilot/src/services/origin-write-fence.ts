import { readBrowserWriteIntent, assertBrowserWriteAdmission, persistBrowserWriteIntent, clearBrowserWriteIntent } from '../../../data/browser-write-intent.mjs';
import { ensureCurrentBrowserParticipant } from '../../../data/browser-participant-roster.mjs';

const originLock = 'kdl-origin-writers-v1';
const intentLock = 'kdl-origin-maintenance-v1';
const writerPrefix = 'kdl-origin-writer-v1:';
const protocol = 'kdl.origin-write-fence.v1';

export type OriginFenceScope = 'owned-managed-cohort' | 'full';
export interface OriginFenceIssue { code: string; writer?: string; detail?: string }
export interface OriginWriteProof {
  readonly schema: 'kdl.origin-write-proof.v1'; readonly scope: 'owned-managed-cohort';
  readonly origin: string; readonly epoch: string; readonly preparedAt: string;
  readonly excluded: readonly string[];
}
export interface OriginWriterLease {
  readonly id: string; readonly supported: boolean; readonly held: boolean;
  assertWritable(): void; release(): Promise<void>;
}
export interface OriginQuiescence {
  readonly epoch: string; readonly scope: OriginFenceScope;
  inspect(): Promise<OriginFenceIssue[]>;
  prove(): Promise<OriginWriteProof>;
  release(): Promise<void>;
}
export interface OriginWriteFence {
  readonly frozen: boolean;
  register(kind: string): Promise<OriginWriterLease>;
  assertAdmission(): void;
  blocker(kind: string, inspect: () => readonly OriginFenceIssue[]): () => void;
  repository(database: string): Promise<RepositoryWriteGuard>;
  begin(options?: { scope?: OriginFenceScope; unknownParticipants?: readonly string[] }): Promise<OriginQuiescence>;
}
export interface RepositoryWriteGuard {
  transaction(db: IDBDatabase, names: string | string[], mode: IDBTransactionMode, options?: IDBTransactionOptions): IDBTransaction;
  close(db?: IDBDatabase): void;
}
export interface OriginCaptureIdentity { captureId: string; beginOperationId: string; finishOperationId: string }
/** Retain an already admitted owner when its surface closes before the original
 * server operation is reconciled. This helper neither sends nor invents receipts. */
export function createRetainedOriginCaptureWriters() {
  const entries = new Map<string, { identity: OriginCaptureIdentity; writer: OriginWriterLease }[]>();
  const equal = (a: OriginCaptureIdentity, b: OriginCaptureIdentity) => a.captureId === b.captureId
    && a.beginOperationId === b.beginOperationId && a.finishOperationId === b.finishOperationId;
  return {
    retain(key: string, identity: OriginCaptureIdentity, writer: OriginWriterLease) {
      const rows = entries.get(key) ?? [];
      if (!rows.some(row => row.writer === writer)) rows.push({ identity: { ...identity }, writer }); entries.set(key, rows);
    },
    advanceRejectedFinish(key: string, from: OriginCaptureIdentity & { finishRejected?: boolean }, to: OriginCaptureIdentity & { finishRejected?: boolean }, currentRaw: string | null) {
      if (from.finishRejected !== true || to.finishRejected !== false || from.captureId !== to.captureId
        || from.beginOperationId !== to.beginOperationId || from.finishOperationId === to.finishOperationId || !to.finishOperationId || currentRaw === null) return;
      let current: unknown; try { current = JSON.parse(currentRaw); } catch { return; }
      if (!current || typeof current !== 'object') return;
      const value = current as Record<string, unknown>;
      if (value.captureId !== to.captureId || value.beginOperationId !== to.beginOperationId || value.finishOperationId !== to.finishOperationId || value.finishRejected !== false) return;
      for (const row of entries.get(key) ?? []) if (equal(row.identity, from)) row.identity = { ...to };
    },
    async resolve(key: string, identity: OriginCaptureIdentity, currentRaw: string | null) {
      if (currentRaw !== null) {
        let current: unknown; try { current = JSON.parse(currentRaw); } catch { return; }
        if (!current || typeof current !== 'object') return;
        const value = current as Record<string, unknown>;
        if (value.state !== 'rejected' || value.captureId !== identity.captureId || value.beginOperationId !== identity.beginOperationId
          || value.finishOperationId !== identity.finishOperationId) return;
      }
      const rows = entries.get(key); if (!rows) return;
      for (const row of [...rows]) {
        if (!equal(row.identity, identity)) continue;
        await row.writer.release(); rows.splice(rows.indexOf(row), 1);
      }
      if (!rows.length) entries.delete(key);
    },
  };
}
interface ProofState { held: boolean; origin: string; epoch: string; scope: OriginFenceScope; readers: number; validate?(): void }
const proofs = new WeakMap<object, ProofState>();
const failure = (code: string, issues?: readonly OriginFenceIssue[]) => Object.assign(new Error(code), { code, ...(issues ? { issues } : {}) });
const text = (value: string) => { if (!value || value.length > 200 || /[\0\r\n]/.test(value)) throw failure('ORIGIN_WRITER_INVALID'); return value; };

/** A serialized receipt is descriptive only. The native lock must still be held. */
export function assertLiveOriginWriteProof(proof: OriginWriteProof, origin = globalThis.location?.origin ?? 'unavailable'): void {
  const live = proofs.get(proof);
  if (!live?.held || live.scope !== 'owned-managed-cohort' || live.origin !== origin || live.epoch !== proof.epoch)
    throw failure('ORIGIN_WRITE_PROOF_INVALID');
  live.validate?.();
}
/** Keep the actual native interval alive across every await of a snapshot. */
export async function withLiveOriginWriteProof<T>(proof: OriginWriteProof, work: () => Promise<T>): Promise<T> {
  assertLiveOriginWriteProof(proof); const state = proofs.get(proof)!; state.readers++;
  try { const result = await work(); assertLiveOriginWriteProof(proof); return result; }
  finally { state.readers--; }
}

export function createOriginWriteFence({ locks = globalThis.navigator?.locks, origin = globalThis.location?.origin ?? 'unavailable',
  channel = typeof BroadcastChannel === 'function' && typeof window !== 'undefined' ? new BroadcastChannel(protocol) : null,
  storage = typeof window !== 'undefined' && typeof document !== 'undefined' ? globalThis.localStorage : null }:
  { locks?: Pick<LockManager, 'request' | 'query'> | null; origin?: string; channel?: Pick<BroadcastChannel, 'postMessage' | 'addEventListener'> | null; storage?: Storage | null } = {}): OriginWriteFence {
  let maintenance: OriginQuiescence | null = null, remoteFrozen = false, maintenanceUnknown: readonly string[] = [];
  const blockers = new Map<string, () => readonly OriginFenceIssue[]>(), repositories = new Set<() => void>();
  const unsupported = new Set<string>();
  const broadcast = (kind: string, epoch: string) => { try { channel?.postMessage({ protocol, origin, kind, epoch }); } catch {} };
  channel?.addEventListener('message', event => {
    const value: unknown = event.data;
    if (!value || typeof value !== 'object') return;
    const message = value as Record<string, unknown>;
    if (message.protocol !== protocol || message.origin !== origin || typeof message.epoch !== 'string') return;
    if (message.kind === 'freeze') remoteFrozen = true;
    // A notification is not ownership. A stale release cannot enable a writer
    // during another native maintenance interval; every new registration probes it.
    if (message.kind === 'release') remoteFrozen = false;
  });
  // Node browser fixtures expose window while using Node's native channel.
  // Its optional handle must not keep an otherwise settled process alive.
  if (channel && 'unref' in channel && typeof channel.unref === 'function') channel.unref();
  function issues(includeUnsupported = true): OriginFenceIssue[] {
    const result: OriginFenceIssue[] = [];
    for (const [id, inspect] of blockers) {
      try { result.push(...inspect().map(issue => ({ ...issue, writer: issue.writer ?? id }))); }
      catch { result.push({ code: 'ORIGIN_WRITER_STATE_UNKNOWN', writer: id }); }
    }
    if (includeUnsupported) for (const id of unsupported) result.push({ code: 'ORIGIN_FENCE_LOCKS_UNAVAILABLE', writer: id });
    return result;
  }
  function reevaluate() { for (const run of repositories) run(); }
  async function register(kind: string): Promise<OriginWriterLease> {
    text(kind); assertBrowserWriteAdmission(storage, origin); if (maintenance || remoteFrozen) throw failure('ORIGIN_WRITES_FROZEN');
    if (storage && origin === globalThis.location?.origin) await ensureCurrentBrowserParticipant('nuxt-managed');
    const id = kind + ':' + crypto.randomUUID(); let held = false, released = false;
    // Existing ordinary storage remains usable on unsupported engines, but such
    // a writer can never manufacture a quiescence or backup proof.
    if (!locks?.request || !locks.query) {
      unsupported.add(id);
      return { id, supported: false, get held() { return !released; }, assertWritable() { if (released) throw failure('ORIGIN_WRITER_CLOSED'); },
        async release() { released = true; unsupported.delete(id); } };
    }
    let finish: (() => void) | undefined, nativeDone: Promise<unknown> | undefined;
    await locks.request(intentLock, { mode: 'shared', ifAvailable: true }, async gate => {
      assertBrowserWriteAdmission(storage, origin); if (!gate || maintenance || remoteFrozen) throw failure('ORIGIN_WRITES_FROZEN');
      await new Promise<void>((resolve, reject) => {
        nativeDone = locks.request(originLock, { mode: 'shared', ifAvailable: true }, async lock => {
          if (!lock) { reject(failure('ORIGIN_WRITES_FROZEN')); return; }
          await locks.request(writerPrefix + id, { mode: 'exclusive', ifAvailable: true }, writer => {
            if (!writer) { reject(failure('ORIGIN_WRITER_OWNED')); return; }
            held = true; resolve(); return new Promise<void>(done => { finish = done; });
          });
        });
        void nativeDone.catch(reject);
      });
      // Release the admission gate after obtaining the lifetime shared lease.
      // Keeping this gate until close would prevent maintenance from freezing.
    });
    return { id, supported: true, get held() { return held && !released; },
      assertWritable() { if (!held || released) throw failure('ORIGIN_WRITER_CLOSED'); },
      async release() { if (released) return; released = true; held = false; finish?.(); await nativeDone; } };
  }
  const fence: OriginWriteFence = {
    get frozen() { return !!maintenance || remoteFrozen || !!readBrowserWriteIntent(storage, origin); }, register,
    assertAdmission() { assertBrowserWriteAdmission(storage, origin); if (maintenance || remoteFrozen) throw failure('ORIGIN_WRITES_FROZEN'); },
    blocker(kind, inspect) {
      const id = text(kind) + ':' + crypto.randomUUID(); blockers.set(id, inspect);
      return () => { if (inspect().length) return; blockers.delete(id); reevaluate(); };
    },
    async repository(database) {
      const lease = await register('database/' + text(database)); let closed = false, active = 0, releasing = false;
      function settle() {
        if (!closed || active || releasing || issues(false).length) return;
        releasing = true; repositories.delete(settle); void lease.release().catch(() => {});
      }
      repositories.add(settle);
      return {
        transaction(db, names, mode, options) {
          if (closed) throw failure('ORIGIN_WRITER_CLOSED'); lease.assertWritable();
          const tx = db.transaction(names, mode, options); active++;
          let finished = false; const done = () => { if (finished) return; finished = true; active--; settle(); };
          tx.addEventListener('complete', done, { once: true }); tx.addEventListener('abort', done, { once: true });
          return tx;
        },
        close(db) { if (closed) return; closed = true; db?.close(); settle(); },
      };
    },
    async begin(options = {}) {
      if (maintenance) {
        if (options.scope !== undefined && maintenance.scope !== options.scope || options.unknownParticipants !== undefined
          && JSON.stringify(options.unknownParticipants) !== JSON.stringify(maintenanceUnknown)) throw failure('ORIGIN_MAINTENANCE_SCOPE_CHANGED');
        return maintenance;
      }
      if (!locks?.request || !locks.query) throw failure('ORIGIN_FENCE_LOCKS_UNAVAILABLE');
      const previousIntent = readBrowserWriteIntent(storage, origin);
      const scope = previousIntent?.schema === 'kdl.origin-maintenance-intent.v2' ? previousIntent.scope : previousIntent ? 'owned-managed-cohort' : options.scope ?? 'owned-managed-cohort';
      const unknownParticipants = previousIntent?.schema === 'kdl.origin-maintenance-intent.v2' ? previousIntent.unknownParticipants
        : previousIntent ? ['legacy-maintenance-scope-unrecorded'] : options.unknownParticipants ?? [];
      if (previousIntent && (options.scope !== undefined && options.scope !== scope || options.unknownParticipants !== undefined
        && JSON.stringify(options.unknownParticipants) !== JSON.stringify(unknownParticipants))) throw failure('ORIGIN_MAINTENANCE_SCOPE_CHANGED');
      if (scope !== 'owned-managed-cohort' && scope !== 'full') throw failure('ORIGIN_FENCE_SCOPE_INVALID');
      const unknown = [...unknownParticipants].map(text), epoch = previousIntent?.epoch ?? crypto.randomUUID();
      if (unknown.length > 10000 || new Set(unknown).size !== unknown.length) throw failure('ORIGIN_WRITER_INVALID');
      const intent = previousIntent ?? { schema: 'kdl.origin-maintenance-intent.v2' as const, origin, epoch, preparedAt: new Date().toISOString(), scope, unknownParticipants: unknown };
      let finishGate: (() => void) | undefined, gateDone: Promise<unknown> | undefined, finishExclusive: (() => void) | undefined;
      let exclusiveDone: Promise<unknown> | undefined, released = false, proof: OriginWriteProof | undefined, proving: Promise<OriginWriteProof> | undefined;
      await new Promise<void>((resolve, reject) => {
        gateDone = locks.request(intentLock, { mode: 'exclusive', ifAvailable: true }, lock => {
          if (!lock) { reject(failure('ORIGIN_MAINTENANCE_OWNED')); return; }
          resolve(); return new Promise<void>(done => { finishGate = done; });
        }); void gateDone.catch(reject);
      });
      try { persistBrowserWriteIntent(storage, intent); }
      catch (error) { finishGate?.(); await gateDone; throw error; }
      const validate = () => { if (storage && JSON.stringify(readBrowserWriteIntent(storage, origin)) !== JSON.stringify(intent)) throw failure('ORIGIN_MAINTENANCE_INTENT_CHANGED'); };
      const state: ProofState = { held: false, origin, epoch, scope, readers: 0, validate };
      const session: OriginQuiescence = {
        epoch, scope,
        async inspect() {
          if (released) throw failure('ORIGIN_MAINTENANCE_RELEASED');
          validate();
          reevaluate(); const result = issues();
          if (scope === 'full') result.push({ code: 'UNVERIFIED_LEGACY_CLIENTS', detail: 'Legacy pages, other profiles, origins and offline devices are outside the owned cohort.' });
          result.push(...unknown.map(writer => ({ code: 'ORIGIN_PARTICIPANT_UNKNOWN', writer })));
          const snapshot = await locks.query();
          result.push(...(snapshot.held ?? []).filter(lock => lock.name?.startsWith(writerPrefix)).map(lock => ({ code: 'ORIGIN_WRITER_BUSY', writer: lock.name!.slice(writerPrefix.length) })));
          return result;
        },
        prove() {
          if (proving) return proving;
          const work = async () => {
          if (proof) { assertLiveOriginWriteProof(proof, origin); return proof; }
          const blocked = await session.inspect(); if (blocked.length) throw failure('ORIGIN_WRITERS_NOT_QUIESCENT', blocked);
          await new Promise<void>((resolve, reject) => {
            exclusiveDone = locks.request(originLock, { mode: 'exclusive', ifAvailable: true }, lock => {
              if (!lock) { reject(failure('ORIGIN_WRITERS_NOT_QUIESCENT')); return; }
              state.held = true; resolve(); return new Promise<void>(done => { finishExclusive = done; });
            }); void exclusiveDone.catch(reject);
          });
          if (released) { finishExclusive?.(); throw failure('ORIGIN_MAINTENANCE_RELEASED'); }
          proof = Object.freeze({ schema: 'kdl.origin-write-proof.v1', scope: 'owned-managed-cohort', origin, epoch,
            preparedAt: new Date().toISOString(), excluded: Object.freeze(['unregistered-legacy-pages', 'other-browser-profiles-and-origins', 'offline-or-other-devices', 'server-and-worker-writers']) });
          proofs.set(proof, state); return proof;
          };
          proving = work(); void proving.catch(() => { proving = undefined; }); return proving;
        },
        async release() {
          if (released) return;
          if (state.readers) throw failure('ORIGIN_BACKUP_READER_BUSY');
          validate();
          clearBrowserWriteIntent(storage, origin, epoch); released = true; state.held = false;
          finishExclusive?.(); await exclusiveDone; finishGate?.(); await gateDone;
          if (maintenance === session) maintenance = null; remoteFrozen = false; broadcast('release', epoch);
        },
      };
      maintenance = session; maintenanceUnknown = unknown; broadcast('freeze', epoch); return session;
    },
  };
  return fence;
}

let sharedFence: OriginWriteFence | undefined;
export function originWriteFence(): OriginWriteFence { return sharedFence ??= createOriginWriteFence(); }
export const registerRepositoryWriter = (database: string) => originWriteFence().repository(database);
export const registerOriginWriter = (kind: string) => originWriteFence().register(kind);
export const assertOriginWriteAdmission = () => originWriteFence().assertAdmission();
export const registerOriginWriteBlocker = (kind: string, inspect: () => readonly OriginFenceIssue[]) => originWriteFence().blocker(kind, inspect);
export const beginOriginQuiescence = (options?: Parameters<OriginWriteFence['begin']>[0]) => originWriteFence().begin(options);
