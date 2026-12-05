import { assertBrowserWriteAdmission } from './browser-write-intent.mjs';

export const browserParticipantDatabase = 'kdl-browser-participants-v1';
export const browserProfileKey = 'kdl-browser-profile-id-v1';
const fail = code => { throw Object.assign(new Error(code), { code }); };
const string = value => typeof value === 'string' && value.length > 0 && value.length <= 200 && !/[\0\r\n]/.test(value);
const now = () => new Date().toISOString();
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const request = req => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
async function open(factory) {
  if (!factory?.open) fail('BROWSER_PARTICIPANT_STORAGE_UNAVAILABLE');
  return new Promise((resolve, reject) => {
    const req = factory.open(browserParticipantDatabase, 1); let rejected = false;
    req.onupgradeneeded = () => { req.result.createObjectStore('participants', { keyPath: 'profileId' }); req.result.createObjectStore('snapshots', { keyPath: ['profileId', 'epoch'] }); };
    req.onblocked = () => { rejected = true; reject(Object.assign(Error('BROWSER_PARTICIPANT_DATABASE_BLOCKED'), { code: 'BROWSER_PARTICIPANT_DATABASE_BLOCKED' })); };
    req.onerror = () => reject(req.error);
    req.onsuccess = () => { if (rejected) { req.result.close(); return; } req.result.onversionchange = () => req.result.close(); resolve(req.result); };
  });
}
async function transaction(factory, stores, mode, work) {
  const db = await open(factory);
  try {
    const tx = db.transaction(stores, mode, mode === 'readwrite' ? { durability: 'strict' } : undefined);
    const done = new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error ?? Error('BROWSER_PARTICIPANT_WRITE_ABORTED')); tx.onerror = () => {}; }); done.catch(() => {});
    try { const result = await work(tx); await done; return result; }
    catch (error) { try { tx.abort(); } catch {} await done.catch(() => {}); throw error; }
  } finally { db.close(); }
}
/** Profile identity is independent of classroom device/capture identifiers. */
export async function browserProfileIdentity({ storage = globalThis.localStorage, locks = globalThis.navigator?.locks, origin = globalThis.location?.origin } = {}) {
  if (!storage || !string(origin)) fail('BROWSER_PROFILE_STORAGE_UNAVAILABLE');
  const get = () => {
    let id; try { id = storage.getItem(browserProfileKey); } catch { fail('BROWSER_PROFILE_STORAGE_UNAVAILABLE'); }
    if (id !== null && !/^profile-[a-f0-9-]{36}$/.test(id)) fail('BROWSER_PROFILE_ID_INVALID');
    if (!id) { id = 'profile-' + crypto.randomUUID(); try { storage.setItem(browserProfileKey, id); } catch { fail('BROWSER_PROFILE_STORAGE_UNAVAILABLE'); } if (storage.getItem(browserProfileKey) !== id) fail('BROWSER_PROFILE_ID_CHANGED'); }
    return id;
  };
  if (!locks?.request) return get();
  return locks.request('kdl-browser-profile-id-v1', { mode: 'exclusive' }, get);
}
/** No heartbeat expiry, automatic retirement, remote upload, or data deletion. */
export async function enrollBrowserParticipant({ kind, factory = globalThis.indexedDB, storage = globalThis.localStorage, locks = globalThis.navigator?.locks,
  origin = globalThis.location?.origin, instanceId = crypto.randomUUID() } = {}) {
  if (!['nuxt-managed', 'legacy-bridge'].includes(kind) || !string(origin) || !string(instanceId)) fail('BROWSER_PARTICIPANT_INVALID');
  assertBrowserWriteAdmission(storage, origin);
  const profileId = await browserProfileIdentity({ storage, locks, origin }), registeredAt = now();
  await transaction(factory, ['participants'], 'readwrite', async tx => {
    assertBrowserWriteAdmission(storage, origin);
    const table = tx.objectStore('participants'), before = await request(table.get(profileId));
    if (before && (before.schema !== 'kdl.browser-participant.v1' || before.origin !== origin || !Array.isArray(before.instances))) fail('BROWSER_PARTICIPANT_ROW_INVALID');
    const instances = before?.instances ?? [];
    if (instances.length >= 10000 && !instances.some(row => row.instanceId === instanceId)) fail('BROWSER_PARTICIPANT_CAPACITY');
    const existing = instances.find(row => row.instanceId === instanceId);
    if (existing && existing.kind !== kind) fail('BROWSER_PARTICIPANT_ID_CHANGED');
    if (!existing) instances.push({ instanceId, kind, registeredAt, protocol: 'kdl.origin-write-fence.v1', nativeLocks: !!locks?.request && !!locks?.query });
    table.put({ schema: 'kdl.browser-participant.v1', profileId, origin, firstSeenAt: before?.firstSeenAt ?? registeredAt, lastSeenAt: registeredAt, instances });
  });
  return { schema: 'kdl.browser-participant-registration.v1', profileId, origin, instanceId, kind, registeredAt,
    stopProof: false, coverage: 'this-browser-profile-only' };
}
/** An imported description can never be promoted to a live browser lock. */
export async function recordBrowserSnapshotDescription({ factory = globalThis.indexedDB, description } = {}) {
  if (!description || Object.keys(description).sort().join(',') !== 'backupSha256,epoch,firstTextCount,operationId,origin,profileId,recordedAt,schema'
    || description.schema !== 'kdl.browser-snapshot-description.v1' || !string(description.profileId) || !string(description.origin)
    || !string(description.epoch) || !string(description.operationId) || !hash(description.backupSha256)
    || !Number.isSafeInteger(description.firstTextCount) || description.firstTextCount < 0 || !Number.isFinite(Date.parse(description.recordedAt))) fail('BROWSER_SNAPSHOT_DESCRIPTION_INVALID');
  await transaction(factory, ['participants', 'snapshots'], 'readwrite', async tx => {
    const participant = await request(tx.objectStore('participants').get(description.profileId));
    if (!participant || participant.origin !== description.origin) fail('BROWSER_PARTICIPANT_UNREGISTERED');
    const table = tx.objectStore('snapshots'), old = await request(table.get([description.profileId, description.epoch]));
    if (old && JSON.stringify(old) !== JSON.stringify(description)) fail('BROWSER_SNAPSHOT_DESCRIPTION_CHANGED');
    if (!old) table.add(structuredClone(description));
  });
  return { ...structuredClone(description), liveProof: false, allDevicesStopped: false };
}
export async function describeBrowserParticipants({ factory = globalThis.indexedDB, origin = globalThis.location?.origin } = {}) {
  const rows = await transaction(factory, ['participants', 'snapshots'], 'readonly', async tx => ({
    participants: await request(tx.objectStore('participants').getAll()), snapshots: await request(tx.objectStore('snapshots').getAll()),
  }));
  if (rows.participants.some(row => row.origin !== origin)) fail('BROWSER_PARTICIPANT_ORIGIN_CHANGED');
  return { schema: 'kdl.browser-participant-inventory.v1', origin, describedAt: now(), liveProof: false, allDevicesStopped: false,
    completeness: 'known-local-profiles-only', retirementPolicy: 'never-expire-or-delete',
    participants: rows.participants.map(row => ({ ...row, status: 'unresolved-until-same-profile-current-epoch-proof',
      snapshots: rows.snapshots.filter(snapshot => snapshot.profileId === row.profileId) })),
    excluded: ['unregistered-or-previously-loaded-legacy-code', 'other-profiles-or-origins', 'offline-or-other-devices', 'backend-or-external-processes'] };
}

const enrollments = new Map();
export function ensureCurrentBrowserParticipant(kind) {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !globalThis.indexedDB || !globalThis.localStorage) return Promise.resolve(null);
  let pending = enrollments.get(kind);
  if (!pending) { pending = enrollBrowserParticipant({ kind }).catch(error => { enrollments.delete(kind); throw error; }); enrollments.set(kind, pending); }
  return pending;
}
