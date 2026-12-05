import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join, isAbsolute } from 'node:path';
import { fail } from './asr/contract.mjs';
import { assertUnmanagedLegacyWriteDirectory } from './legacy-write-admission.mjs';

// Explicit integration authorization. Unlimited dispatch requires both fields;
// every dispatch is still audited and a restart cannot replay old tickets.
/** @param {string | undefined} path @param {() => number} now */
export function openM027ServiceAuthorization(path, now = () => Date.now()) {
  if (!path) return { enabled: false, expiresAt: new Date(0).toISOString(), remaining: () => 0, allow() { fail('ASR_DISABLED'); } };
  if (!isAbsolute(path)) throw Error('AUTHORIZATION_INVALID');
  assertUnmanagedLegacyWriteDirectory(dirname(path));
  const spec = /** @type {import('./types/persistent-state.ts').M027AuthorizationManifest} */ (JSON.parse(readFileSync(path, 'utf8')));
  const unlimited = spec.unlimited === true && spec.maxCalls === null;
  const bounded = (spec.unlimited === undefined || spec.unlimited === false)
    && Number.isInteger(spec.maxCalls) && /** @type {number} */ (spec.maxCalls) >= 1 && /** @type {number} */ (spec.maxCalls) <= 100;
  if (spec.schema !== 'kdl.m027.asr-authorization.v1' || spec.authorized !== true || spec.dataClass !== 'fictional'
      || !unlimited && !bounded
      || !Number.isFinite(Date.parse(spec.expiresAt)) || !Number.isFinite(Date.parse(spec.notBefore))) throw Error('AUTHORIZATION_INVALID');
  const folder = join(dirname(path), 'asr-dispatch'); mkdirSync(folder, { recursive: true });
  /** @type {Map<string, string | null>} */
  const used = new Map();
  for (const name of readdirSync(folder)) {
    const entry = /** @type {{ticket: string}} */ (JSON.parse(readFileSync(join(folder, name), 'utf8')));
    used.set(entry.ticket, null); // A previous process cannot replay an already dispatched slot.
  }
  return { enabled: true, unlimited, expiresAt: spec.expiresAt, sessionCreatedAfter: Date.parse(spec.notBefore),
    remaining: () => now() < Date.parse(spec.expiresAt) ? unlimited ? Infinity : Math.max(0, /** @type {number} */ (spec.maxCalls) - used.size) : 0,
    /** @param {string} ticket @param {import('./types/asr-contract.ts').AsrMetadata} metadata */
    allow(ticket, metadata) {
      assertUnmanagedLegacyWriteDirectory(dirname(path));
      const identity = JSON.stringify(metadata);
      if (used.has(ticket)) { if (used.get(ticket) !== identity) fail('IDENTITY_CONFLICT'); return; }
      if (now() >= Date.parse(spec.expiresAt) || !unlimited && used.size >= /** @type {number} */ (spec.maxCalls)) fail('ASR_DISABLED');
      writeFileSync(join(folder, `${used.size + 1}.json`), JSON.stringify({ ticket, identity, at: new Date(now()).toISOString() }), { flag: 'wx' });
      used.set(ticket, identity);
    },
  };
}
