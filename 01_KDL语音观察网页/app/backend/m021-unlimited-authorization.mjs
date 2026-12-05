import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fail, ticketPattern } from './asr/contract.mjs';
import { assertUnmanagedLegacyWriteDirectory } from './legacy-write-admission.mjs';

// Explicit local authorization; unlimited dispatch count still keeps a durable
// per-request audit and prevents replay across gateways or service restarts.
/** @param {string} directory @param {{now?: () => number}} options */
export function openM021UnlimitedAuthorization(directory, { now = () => Date.now() } = {}) {
  assertUnmanagedLegacyWriteDirectory(directory);
  const source = /** @type {import('./types/persistent-state.ts').M021AuthorizationManifest} */ (JSON.parse(readFileSync(resolve(directory, 'authorization.json'), 'utf8')));
  if (source.version !== 'm021-unlimited-v1' || source.authorized !== true
    || source.maxCalls !== null || source.maxCostCny !== null
    || source.maxDurationMs !== 25000 || source.scope !== 'new-fictional-session-only'
    || source.userAuthorization !== '两百条用完了，我直接开启不限量测试。允许授权') throw Error('AUTHORIZATION_INVALID');
  const folder = resolve(directory, 'dispatch');
  mkdirSync(folder, { recursive: true });
  /** @type {Map<string, string>} */
  const live = new Map();
  return {
    enabled: true, unlimited: true, remaining: () => Infinity,
    /** @param {string} ticket @param {import('./types/asr-contract.ts').AsrMetadata} metadata */
    allow(ticket, metadata) {
      assertUnmanagedLegacyWriteDirectory(directory);
      if (!ticketPattern.test(ticket) || !/^[a-f0-9]{64}$/.test(metadata?.sourceSha256)
        || !Number.isFinite(metadata?.durationMs) || metadata.durationMs < 800 || metadata.durationMs > 25000) fail('INVALID_REQUEST');
      const identity = JSON.stringify(metadata);
      if (live.has(ticket)) { if (live.get(ticket) !== identity) fail('IDENTITY_CONFLICT'); return; }
      try {
        writeFileSync(resolve(folder, ticket + '.json'), JSON.stringify({ ticket, sourceSha256: metadata.sourceSha256,
          durationMs: metadata.durationMs, reservedAt: new Date(now()).toISOString() }), { flag: 'wx' });
      } catch (error) { if (/** @type {NodeJS.ErrnoException} */ (error).code === 'EEXIST') fail('IDENTITY_CONFLICT'); throw error; }
      live.set(ticket, identity);
    },
  };
}
