export const browserWriteIntentKey = 'kdl-origin-maintenance-intent-v1';
export const browserServerHoldKey = 'kdl-browser-server-bound-hold-v1';
const fail = code => { throw Object.assign(new Error(code), { code }); };
const valid = value => typeof value === 'string' && value.length > 0 && value.length <= 200 && !/[\0\r\n]/.test(value);
function validateServerHold(value, origin) {
  const fields = 'controlOrigin,controllerId,dataNamespace,epoch,localEpoch,memberId,nonce,operationId,origin,participantId,preparedAt,profileId,publicKeySha256,revision,rosterSha256,schema,snapshotSha256';
  if (!value || Object.keys(value).sort().join(',') !== fields || value.schema !== 'kdl.browser-server-bound-hold.v1' || value.origin !== origin
    || !['origin','controlOrigin','controllerId','dataNamespace','localEpoch','memberId','nonce','operationId','participantId','preparedAt','profileId'].every(name => valid(value[name]))
    || !['publicKeySha256','rosterSha256','snapshotSha256'].every(name => typeof value[name] === 'string' && /^[a-f0-9]{64}$/.test(value[name]))
    || !Number.isSafeInteger(value.epoch) || value.epoch < 0 || !Number.isSafeInteger(value.revision) || value.revision < 0
    || !Number.isFinite(Date.parse(value.preparedAt))) fail('ORIGIN_SERVER_HOLD_INVALID');
  return value;
}
function validateRecovery(value, previous, next) {
  const fields = 'localEpoch,previousControllerId,previousEpoch,previousOperationId,previousRevision,previousRosterSha256,schema,snapshotSha256,transitionSha256';
  if (!value || Object.keys(value).sort().join(',') !== fields || value.schema !== 'kdl.browser-stop-recovery.v1'
    || value.previousControllerId !== previous.controllerId || value.previousOperationId !== previous.operationId || value.previousEpoch !== previous.epoch
    || value.previousRevision !== previous.revision || value.previousRosterSha256 !== previous.rosterSha256 || value.localEpoch !== previous.localEpoch
    || value.snapshotSha256 !== previous.snapshotSha256 || typeof value.transitionSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.transitionSha256)
    || !['origin','controlOrigin','dataNamespace','participantId','profileId','memberId','publicKeySha256','localEpoch','snapshotSha256'].every(name => previous[name] === next[name])) fail('ORIGIN_SERVER_RECOVERY_BINDING_CHANGED');
}
function readServerRecord(storage, origin) {
  if (!storage) return null;
  let raw; try { raw = storage.getItem(browserServerHoldKey); } catch { fail('ORIGIN_MAINTENANCE_STORAGE_UNAVAILABLE'); }
  if (raw === null) return null;
  let value; try { value = JSON.parse(raw); } catch { fail('ORIGIN_SERVER_HOLD_INVALID'); }
  if (value?.schema !== 'kdl.browser-server-bound-hold-chain.v1') { validateServerHold(value, origin); return value; }
  if (Object.keys(value).sort().join(',') !== 'holds,origin,recoveries,schema' || value.origin !== origin || !Array.isArray(value.holds) || value.holds.length < 2 || value.holds.length > 129
    || !Array.isArray(value.recoveries) || value.recoveries.length !== value.holds.length - 1) fail('ORIGIN_SERVER_HOLD_INVALID');
  for (let i = 0; i < value.holds.length; i++) { validateServerHold(value.holds[i], origin); if (i) validateRecovery(value.recoveries[i - 1], value.holds[i - 1], value.holds[i]); }
  return value;
}
export function readBrowserServerHoldHistory(storage, origin) { const value = readServerRecord(storage, origin); return value === null ? [] : value.schema === 'kdl.browser-server-bound-hold-chain.v1' ? value.holds : [value]; }
export function readBrowserServerHold(storage, origin) { return readBrowserServerHoldHistory(storage, origin).at(-1) ?? null; }
/** Persist only a deny marker; this JSON is never a server or native capability. */
export function persistBrowserServerHold(storage, hold) {
  if (!storage) fail('ORIGIN_MAINTENANCE_STORAGE_UNAVAILABLE');
  readBrowserServerHold({ getItem: () => JSON.stringify(hold) }, hold.origin);
  const old = readBrowserServerHold(storage, hold.origin);
  const binding = value => JSON.stringify(Object.fromEntries(Object.entries(value).filter(([name]) => name !== 'nonce').sort(([a], [b]) => a.localeCompare(b))));
  if (old && binding(old) !== binding(hold)) fail('ORIGIN_SERVER_HOLD_BINDING_CHANGED');
  const record = readServerRecord(storage, hold.origin);
  if (record?.schema === 'kdl.browser-server-bound-hold-chain.v1') record.holds[record.holds.length - 1] = hold;
  try { storage.setItem(browserServerHoldKey, JSON.stringify(record?.schema === 'kdl.browser-server-bound-hold-chain.v1' ? record : hold)); } catch { fail('ORIGIN_MAINTENANCE_STORAGE_UNAVAILABLE'); }
  if (JSON.stringify(readBrowserServerHold(storage, hold.origin)) !== JSON.stringify(hold)) fail('ORIGIN_MAINTENANCE_STORAGE_UNAVAILABLE');
}
/** A verified live recovery challenge may append a deny-only round. Keep the
 * complete former holds; this record never grants a release capability. */
export function persistBrowserServerRecovery(storage, previous, next, recovery) {
  if (!storage) fail('ORIGIN_MAINTENANCE_STORAGE_UNAVAILABLE');
  validateServerHold(previous, previous.origin); validateServerHold(next, previous.origin); validateRecovery(recovery, previous, next);
  const record = readServerRecord(storage, previous.origin), holds = readBrowserServerHoldHistory(storage, previous.origin);
  if (JSON.stringify(holds.at(-1)) !== JSON.stringify(previous) || holds.length >= 129) fail('ORIGIN_SERVER_RECOVERY_BINDING_CHANGED');
  const value = { schema: 'kdl.browser-server-bound-hold-chain.v1', origin: previous.origin, holds: [...holds, next], recoveries: [...(record?.schema === 'kdl.browser-server-bound-hold-chain.v1' ? record.recoveries : []), recovery] };
  try { storage.setItem(browserServerHoldKey, JSON.stringify(value)); } catch { fail('ORIGIN_MAINTENANCE_STORAGE_UNAVAILABLE'); }
  if (JSON.stringify(readServerRecord(storage, previous.origin)) !== JSON.stringify(value)) fail('ORIGIN_MAINTENANCE_STORAGE_UNAVAILABLE');
}
/** A persisted intent only denies admission. It never proves ownership. */
export function readBrowserWriteIntent(storage, origin) {
  if (!storage) return null;
  const hold = readBrowserServerHold(storage, origin);
  let raw; try { raw = storage.getItem(browserWriteIntentKey); } catch { fail('ORIGIN_MAINTENANCE_STORAGE_UNAVAILABLE'); }
  if (raw === null) { if (hold) fail('ORIGIN_SERVER_HOLD_PENDING'); return null; }
  let value; try { value = JSON.parse(raw); } catch { fail('ORIGIN_MAINTENANCE_INTENT_INVALID'); }
  const legacy = value?.schema === 'kdl.origin-maintenance-intent.v1';
  if (!value || Object.keys(value).sort().join(',') !== (legacy ? 'epoch,origin,preparedAt,schema' : 'epoch,origin,preparedAt,schema,scope,unknownParticipants')
    || !legacy && value.schema !== 'kdl.origin-maintenance-intent.v2' || value.origin !== origin || !valid(value.epoch)
    || !valid(value.preparedAt) || !Number.isFinite(Date.parse(value.preparedAt))
    || !legacy && (!['owned-managed-cohort', 'full'].includes(value.scope) || !Array.isArray(value.unknownParticipants)
      || value.unknownParticipants.length > 10000 || value.unknownParticipants.some(item => !valid(item))
      || new Set(value.unknownParticipants).size !== value.unknownParticipants.length)) fail('ORIGIN_MAINTENANCE_INTENT_INVALID');
  if (hold && hold.localEpoch !== value.epoch) fail('ORIGIN_SERVER_HOLD_BINDING_CHANGED');
  return value;
}
export function assertBrowserWriteAdmission(storage, origin) {
  if (readBrowserWriteIntent(storage, origin)) fail('ORIGIN_WRITES_FROZEN');
}
export function persistBrowserWriteIntent(storage, intent) {
  if (!storage) return;
  const existing = readBrowserWriteIntent(storage, intent.origin);
  if (existing && JSON.stringify(existing) !== JSON.stringify(intent)) fail('ORIGIN_MAINTENANCE_OWNED');
  try { storage.setItem(browserWriteIntentKey, JSON.stringify(intent)); }
  catch { fail('ORIGIN_MAINTENANCE_STORAGE_UNAVAILABLE'); }
  if (readBrowserWriteIntent(storage, intent.origin)?.epoch !== intent.epoch) fail('ORIGIN_MAINTENANCE_STORAGE_UNAVAILABLE');
}
export function clearBrowserWriteIntent(storage, origin, epoch) {
  if (!storage) return;
  if (readBrowserServerHold(storage, origin)) fail('ORIGIN_SERVER_HOLD_PENDING');
  if (readBrowserWriteIntent(storage, origin)?.epoch !== epoch) fail('ORIGIN_MAINTENANCE_INTENT_CHANGED');
  try { storage.removeItem(browserWriteIntentKey); }
  catch { fail('ORIGIN_MAINTENANCE_STORAGE_UNAVAILABLE'); }
  if (readBrowserWriteIntent(storage, origin)) fail('ORIGIN_MAINTENANCE_STORAGE_UNAVAILABLE');
}
