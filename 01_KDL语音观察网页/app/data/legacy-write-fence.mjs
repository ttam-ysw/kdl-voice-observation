import { assertBrowserWriteAdmission } from './browser-write-intent.mjs';
import { ensureCurrentBrowserParticipant } from './browser-participant-roster.mjs';

const fail = code => { throw Object.assign(new Error(code), { code }); };
/** Compatibility adapter for future loads. Existing unmodified pages remain unknown. */
export async function registerLegacyRepositoryWriter(database, factory = globalThis.indexedDB) {
  const browser = typeof window !== 'undefined' && typeof document !== 'undefined' && factory === globalThis.indexedDB;
  if (!browser) return { transaction: (db, names, mode, options) => db.transaction(names, mode, options), close: db => db?.close() };
  const locks = browser ? globalThis.navigator?.locks : null, storage = browser ? globalThis.localStorage : null;
  const origin = globalThis.location?.origin ?? 'unavailable';
  if (browser) { assertBrowserWriteAdmission(storage, origin); await ensureCurrentBrowserParticipant('legacy-bridge'); }
  let release, nativeDone, held = true, closed = false, active = 0;
  if (locks?.request && locks?.query) {
    await locks.request('kdl-origin-maintenance-v1', { mode: 'shared', ifAvailable: true }, async gate => {
      assertBrowserWriteAdmission(storage, origin); if (!gate) fail('ORIGIN_WRITES_FROZEN');
      await new Promise((resolve, reject) => {
        nativeDone = locks.request('kdl-origin-writers-v1', { mode: 'shared', ifAvailable: true }, async lock => {
          if (!lock) { reject(Object.assign(Error('ORIGIN_WRITES_FROZEN'), { code: 'ORIGIN_WRITES_FROZEN' })); return; }
          await locks.request('kdl-origin-writer-v1:legacy/' + database + ':' + crypto.randomUUID(), { mode: 'exclusive', ifAvailable: true }, owner => {
            if (!owner) { reject(Error('ORIGIN_WRITER_OWNED')); return; }
            resolve(); return new Promise(done => { release = done; });
          });
        }); nativeDone.catch(reject);
      });
    });
  }
  const settle = () => { if (!closed || active || !held) return; held = false; release?.(); void nativeDone?.catch(() => {}); };
  return {
    transaction(db, names, mode, options) {
      if (closed || !held) fail('ORIGIN_WRITER_CLOSED');
      const tx = db.transaction(names, mode, options); active++;
      let finished = false; const done = () => { if (finished) return; finished = true; active--; settle(); };
      tx.addEventListener('complete', done, { once: true }); tx.addEventListener('abort', done, { once: true }); return tx;
    },
    close(db) { if (closed) return; closed = true; db?.close(); settle(); },
  };
}
let legacyClientOwner;
export async function admitLegacyBrowserClient() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  assertBrowserWriteAdmission(globalThis.localStorage, globalThis.location.origin);
  await ensureCurrentBrowserParticipant('legacy-bridge');
  // A legacy controller cannot certify that all of its in-memory tails are
  // settled. Keep a document-lifetime owner even if versionchange closes a DB.
  // Never release on visibility/pagehide (which may preserve that document).
  legacyClientOwner ??= await registerLegacyRepositoryWriter('legacy-client-runtime');
}
