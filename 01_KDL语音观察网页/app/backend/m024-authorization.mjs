import { readFileSync, writeFileSync, mkdirSync, readdirSync, lstatSync } from 'node:fs';
import { resolve, isAbsolute } from 'node:path';
import { fail, ticketPattern } from './asr/contract.mjs';
import { beginCollectionWrite, withCollectionWrite } from './core/writer-maintenance.mjs';

/** @param {import('./types/persistent-state.ts').M024AuthorizationManifest} value @param {number} now
 * @param {{allowTeam?: boolean, allowExpired?: boolean}} options */
export function validateM024Authorization(value, now = Date.now(), { allowTeam = false, allowExpired = false } = {}) {
  const issued = Date.parse(value?.issuedAt), expires = Date.parse(value?.expiresAt);
  const previous = value?.previousBatches ?? [];
  const validPrevious = Array.isArray(previous) && previous.length <= 8 && previous.every((batch, index) => {
    const start = Date.parse(batch?.issuedAt), end = Date.parse(batch?.expiresAt);
    const nextStart = index + 1 < previous.length ? Date.parse(previous[index + 1]?.issuedAt) : issued;
    return batch && Object.keys(batch).sort().join(',') === 'batchId,expiresAt,issuedAt'
      && ticketPattern.test(batch.batchId) && batch.batchId !== value.batchId
      && Number.isFinite(start) && Number.isFinite(end) && start < end
      && end - start <= 7 * 86400000 && end <= nextStart
      && !previous.slice(0, index).some(prior => prior.batchId === batch.batchId);
  });
  const validQuota = value?.unlimited === true ? value.maxCalls === null
    : (value?.unlimited === undefined || value.unlimited === false)
      && Number.isInteger(value?.maxCalls) && /** @type {number} */ (value.maxCalls) >= 1 && /** @type {number} */ (value.maxCalls) <= 200;
  if (value?.version !== 'kdl.m024.authorization.v1' || value.authorized !== true
    || !(value.scope === 'fictional-deployment-validation' || allowTeam && value.scope === 'kdl-team-classroom-trial') || !ticketPattern.test(value.batchId)
    || !validQuota || !validPrevious || (previous.length && !(allowTeam && value.scope === 'kdl-team-classroom-trial'))
    || value.maxDurationMs !== 25000 || !Number.isFinite(issued) || issued > now
    || !Number.isFinite(expires) || (expires <= now && !(allowTeam && allowExpired && value.scope === 'kdl-team-classroom-trial')) || expires <= issued || expires - issued > 7 * 86400000)
    throw Error('DEPLOYMENT_AUTHORIZATION_INVALID');
  return Object.freeze({ ...value });
}

// One explicit operator-authorized batch. Restarts and rollback share the same
// immutable numbered reservations; no content, provider secrets or refunds.
/** @param {string} directory @param {{now?: () => number, allowTeam?: boolean}} options */
export function openM024Authorization(directory, { now = () => Date.now(), allowTeam = false } = {}) {
  if (!isAbsolute(directory)) throw Error('AUTHORIZATION_ABSOLUTE_PATH_REQUIRED');
  const source = validateM024Authorization(/** @type {import('./types/persistent-state.ts').M024AuthorizationManifest} */ (JSON.parse(readFileSync(resolve(directory, 'authorization.json'), 'utf8'))), now(), { allowTeam, allowExpired: allowTeam });
  const limit = source.unlimited === true ? Infinity : /** @type {number} */ (source.maxCalls);
  const folder = resolve(directory, 'dispatch'); withCollectionWrite(directory, () => mkdirSync(folder, { recursive: true, mode: 0o700 }));
  if (lstatSync(folder).isSymbolicLink()) throw Error('AUTHORIZATION_INVALID');
  /** @type {Map<string, string>} */
  const live = new Map();
  function marks() {
    const names = readdirSync(folder).sort((a, b) => parseInt(a) - parseInt(b));
    if (names.length > limit || names.some((name, i) => name !== `${i + 1}.json`)) throw Error('AUTHORIZATION_INVALID');
    const tickets = new Set();
    return names.map(name => {
      const path = resolve(folder, name), stat = lstatSync(path);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 2048) throw Error('AUTHORIZATION_INVALID');
      const value = /** @type {import('./types/persistent-state.ts').DispatchMark} */ (JSON.parse(readFileSync(path, 'utf8'))), time = Date.parse(value.reservedAt);
      const batch = value.batchId === source.batchId ? source
        : source.previousBatches?.find(prior => prior.batchId === value.batchId);
      if (!batch || !ticketPattern.test(value.ticket) || tickets.has(value.ticket)
        || !/^[a-f0-9]{64}$/.test(value.sourceSha256) || !Number.isFinite(value.durationMs)
        || value.durationMs < 800 || value.durationMs > source.maxDurationMs
        || !Number.isFinite(time) || time < Date.parse(batch.issuedAt) || time >= Date.parse(batch.expiresAt) || time > now())
        throw Error('AUTHORIZATION_INVALID');
      tickets.add(value.ticket); return value;
    });
  }
  marks();
  return { enabled: true, unlimited: source.unlimited === true, expiresAt: source.expiresAt, sessionCreatedAfter: Date.parse(source.issuedAt),
    remaining: () => now() < Date.parse(source.expiresAt) ? limit - marks().length : 0,
    /** @param {string} ticket @param {import('./types/asr-contract.ts').AsrMetadata} metadata */
    allow(ticket, metadata) {
      const releaseWrite = beginCollectionWrite(directory);
      try {
      if (!ticketPattern.test(ticket) || !/^[a-f0-9]{64}$/.test(metadata?.sourceSha256)
        || !Number.isFinite(metadata?.durationMs) || metadata.durationMs < 800 || metadata.durationMs > 25000) fail('INVALID_REQUEST');
      const identity = JSON.stringify(metadata);
      if (live.has(ticket)) { if (live.get(ticket) !== identity) fail('IDENTITY_CONFLICT'); return; }
      for (;;) {
        const used = marks();
        if (used.some(value => value.ticket === ticket)) fail('IDENTITY_CONFLICT');
        if (now() >= Date.parse(source.expiresAt) || used.length >= limit) fail('ASR_DISABLED');
        try {
          writeFileSync(resolve(folder, `${used.length + 1}.json`), JSON.stringify({ batchId: source.batchId,
            ticket, sourceSha256: metadata.sourceSha256, durationMs: metadata.durationMs,
            reservedAt: new Date(now()).toISOString() }), { flag: 'wx', mode: 0o600 });
          live.set(ticket, identity); return;
        } catch (error) { if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'EEXIST') throw error; }
      }
      } finally { releaseWrite(); }
    },
  };
}
