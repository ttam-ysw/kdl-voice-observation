import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, resolve, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fail, ticketPattern } from './asr/contract.mjs';
import { assertUnmanagedLegacyWriteDirectory } from './legacy-write-admission.mjs';

// A fresh explicit manifest is single-run. Restarting never resets paid-call allowances.
/** @param {string | undefined} path @param {{now?: () => number, resumeUnused?: boolean, resumeRemaining?: boolean, continueLastSlot?: boolean}} options */
export function openM014Authorization(path, { now = () => Date.now(), resumeUnused = false, resumeRemaining = false, continueLastSlot = false } = {}) {
  if (!path) return { enabled: false, allow: () => fail('ASR_DISABLED'), remaining: () => 0 };
  if (!isAbsolute(path)) throw new Error('AUTHORIZATION_ABSOLUTE_PATH_REQUIRED');
  assertUnmanagedLegacyWriteDirectory(dirname(path));
  // Stored authorization format, subject to the original checks below. No
  // schema conversion or broader validation of historical journals is added.
  const source = /** @type {import('./types/persistent-state.ts').M014AuthorizationManifest} */ (JSON.parse(readFileSync(path, 'utf8')));
  const originalExpiry=Date.parse(source.expiresAt);
  if (source.version !== 'kdl.m014.authorization.v1' || source.authorized !== true
    || source.scope !== 'new-fictional-session-only' || !Number.isInteger(source.maxCalls)
    || source.maxCalls < 1 || source.maxCalls > 3 || source.maxDurationMs !== 25000
    || source.maxCostCny !== 0.1 || source.totalBudgetCny !== 20
    || !Number.isFinite(originalExpiry) || (!continueLastSlot && originalExpiry <= now())
    || originalExpiry > now() + 60 * 60 * 1000
    || (continueLastSlot && (originalExpiry>now() || now()-originalExpiry>3600000 || source.maxCalls!==3))) throw new Error('AUTHORIZATION_INVALID');
  const effectiveExpiry=continueLastSlot?now()+15*60*1000:originalExpiry;
  const folder = resolve(dirname(path), 'dispatch');
  mkdirSync(folder, { recursive: true });
  if([resumeUnused,resumeRemaining,continueLastSlot].filter(Boolean).length>1)throw new Error('AUTHORIZATION_INVALID');
  /** @type {Map<string, string | null>} */
  const used = new Map();
  /** @type {number | undefined} */
  let sessionCreatedAfter;
  // No audio, text, API key or cookie is written to this journal.
  if (resumeUnused === true || resumeRemaining === true || continueLastSlot === true) {
    const first = /** @type {import('./types/persistent-state.ts').StartMarker} */ (JSON.parse(readFileSync(resolve(dirname(path), 'started.json'), 'utf8')));
    const firstTime = Date.parse(first.startedAt), expiry = Date.parse(source.expiresAt);
    if (Object.keys(first).sort().join(',') !== 'id,startedAt' || !ticketPattern.test(first.id)
      || typeof first.startedAt !== 'string' || !Number.isFinite(firstTime) || firstTime > now()
      || firstTime < expiry - 3600000 || firstTime >= expiry) throw new Error('AUTHORIZATION_INVALID');
    const files=readdirSync(folder).sort();
    if(resumeRemaining || continueLastSlot){
      // Hydrate every consumed slot, including failures and unknown outcomes.
      // Old tickets are deliberately non-replayable in the new server instance.
      if(files.length<1||files.length>=source.maxCalls||files.some((name,i)=>name!==`${i+1}.json`)||(continueLastSlot&&files.length!==2))throw new Error('AUTHORIZATION_INVALID');
      for(const name of files){const mark=/** @type {import('./types/persistent-state.ts').DispatchMark} */(JSON.parse(readFileSync(resolve(folder,name),'utf8'))),time=Date.parse(mark.reservedAt);
        if(Object.keys(mark).sort().join(',')!=='durationMs,reservedAt,sourceSha256,ticket'||!ticketPattern.test(mark.ticket)||used.has(mark.ticket)
          ||typeof mark.sourceSha256!=='string'||!/^[a-f0-9]{64}$/.test(mark.sourceSha256)||!Number.isFinite(mark.durationMs)||mark.durationMs<800||mark.durationMs>25000
          ||typeof mark.reservedAt!=='string'||!Number.isFinite(time)||time<firstTime||time>=expiry||time>now())throw new Error('AUTHORIZATION_INVALID');
        used.set(mark.ticket,null);
      }
      if(continueLastSlot){
        // A separate short connection window for the already-authorized third
        // slot after offline debugging. Never rewrite the original manifest or
        // refund slots; both generations compete for the same exclusive 3.json.
        writeFileSync(resolve(dirname(path),'continued-last-slot.json'),JSON.stringify({firstStartId:first.id,continuedAt:new Date(now()).toISOString(),
          reason:'offline-diagnostic-time-window',retainedDispatches:2,remaining:1,originalExpiresAt:source.expiresAt,expiresAt:new Date(effectiveExpiry).toISOString()}),{flag:'wx'});
      }else writeFileSync(resolve(dirname(path),'resumed-remaining.json'),JSON.stringify({firstStartId:first.id,resumedAt:new Date(now()).toISOString(),
        reason:'pcm-timestamp-repair',retainedDispatches:used.size,remaining:source.maxCalls-used.size,expiresAt:source.expiresAt}),{flag:'wx'});
    }else{
    if (files.length !== 0) throw new Error('AUTHORIZATION_HAS_DISPATCHES');
    // A single recovery of a wholly unused batch; retain the original expiry,
    // start marker and dispatch files. Every later upload still reserves with wx.
    writeFileSync(resolve(dirname(path), 'resumed-unused.json'), JSON.stringify({ firstStartId: first.id,
      resumedAt: new Date(now()).toISOString(), reason: 'mime-syntax-repair', dispatchesAtResume: 0 }), { flag: 'wx' });
    }
    sessionCreatedAfter = firstTime;
  } else {
    writeFileSync(resolve(dirname(path), 'started.json'), JSON.stringify({ id: randomUUID(), startedAt: new Date(now()).toISOString() }), { flag: 'wx' });
  }
  return {
    enabled: true,
    expiresAt: new Date(effectiveExpiry).toISOString(),
    ...(sessionCreatedAfter === undefined ? {} : { sessionCreatedAfter }),
    remaining: () => now() < effectiveExpiry ? source.maxCalls - used.size : 0,
    /** @param {string} ticket @param {import('./types/asr-contract.ts').AsrMetadata} metadata */
    allow(ticket, metadata) {
      assertUnmanagedLegacyWriteDirectory(dirname(path));
      const identity = JSON.stringify(metadata);
      if (used.has(ticket)) { if (used.get(ticket) !== identity) fail('IDENTITY_CONFLICT'); return; }
      if (now() >= effectiveExpiry || used.size >= source.maxCalls) fail('ASR_DISABLED');
      // Reserve a full worst-case slot before submission; failures are never refunded.
      writeFileSync(resolve(folder, `${used.size + 1}.json`), JSON.stringify({ ticket, sourceSha256: metadata.sourceSha256,
        durationMs: metadata.durationMs, reservedAt: new Date(now()).toISOString() }), { flag: 'wx' });
      used.set(ticket, identity);
    },
  };
}
