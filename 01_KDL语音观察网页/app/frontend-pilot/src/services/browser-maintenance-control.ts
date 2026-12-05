import type { InjectionKey } from 'vue';
import { browserProfileKey } from '../../../data/browser-participant-roster.mjs';
import { readBrowserWriteIntent } from '../../../data/browser-write-intent.mjs';
import { originWriteFence, assertLiveOriginWriteProof } from './origin-write-fence.ts';
import type { OriginFenceIssue, OriginQuiescence, OriginWriteFence } from './origin-write-fence.ts';

export interface BrowserMaintenanceStatus {
  schema: 'kdl.browser-maintenance-status.v1'; origin: string; profileId: string | null; epoch: string | null;
  blocked: boolean; scope: 'owned-managed-cohort' | 'full' | 'legacy-unrecorded' | null;
  blockers: OriginFenceIssue[]; localVerified: boolean; remoteVerified: false; allDevicesStopped: false;
}
const fault = (code: string) => Object.assign(Error(code), { code });
const errorCode = (error: unknown) => error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
  ? error.code : 'ORIGIN_MAINTENANCE_STATE_UNAVAILABLE';
const browserStorage = () => { try { return globalThis.localStorage; } catch { return undefined; } };

/** Read-only boot inspection never enrolls a profile, opens an IDB, or sends a request.
 * Recovering ownership is explicit. This control deliberately exposes no resume/release. */
export function createBrowserMaintenanceControl({ storage = browserStorage(), locks = globalThis.navigator?.locks,
  origin = globalThis.location?.origin ?? 'unavailable', fence = originWriteFence }:
  { storage?: Storage; locks?: Pick<LockManager, 'request' | 'query'> | null; origin?: string; fence?: () => OriginWriteFence } = {}) {
  let session: OriginQuiescence | undefined, recovering: Promise<OriginQuiescence> | undefined, verifying: Promise<BrowserMaintenanceStatus> | undefined, verified = false;
  async function status(): Promise<BrowserMaintenanceStatus> {
    const blockers: OriginFenceIssue[] = []; let intent: ReturnType<typeof readBrowserWriteIntent> = null, profileId: string | null = null;
    if (!storage) blockers.push({ code: 'ORIGIN_MAINTENANCE_STORAGE_UNAVAILABLE' });
    try { intent = readBrowserWriteIntent(storage, origin); }
    catch (error) { blockers.push({ code: errorCode(error) }); }
    try { profileId = storage?.getItem(browserProfileKey) ?? null; if (profileId !== null && !/^profile-[a-f0-9-]{36}$/.test(profileId)) { profileId = null; blockers.push({ code: 'BROWSER_PROFILE_ID_INVALID' }); } }
    catch { blockers.push({ code: 'BROWSER_PROFILE_STORAGE_UNAVAILABLE' }); }
    if (intent) {
      if (intent.schema === 'kdl.origin-maintenance-intent.v1') blockers.push({ code: 'ORIGIN_MAINTENANCE_SCOPE_UNRECORDED' });
      if (intent.schema === 'kdl.origin-maintenance-intent.v2') {
        if (intent.scope === 'full') blockers.push({ code: 'UNVERIFIED_LEGACY_CLIENTS' });
        blockers.push(...intent.unknownParticipants.map(writer => ({ code: 'ORIGIN_PARTICIPANT_UNKNOWN', writer })));
      }
      if (!locks?.query || !locks.request) blockers.push({ code: 'ORIGIN_FENCE_LOCKS_UNAVAILABLE' });
      else try {
        const native = await locks.query();
        blockers.push(...(native.held ?? []).filter(row => row.name?.startsWith('kdl-origin-writer-v1:'))
          .map(row => ({ code: 'ORIGIN_WRITER_BUSY', writer: row.name!.slice('kdl-origin-writer-v1:'.length) })));
      } catch { blockers.push({ code: 'ORIGIN_FENCE_STATE_UNAVAILABLE' }); }
      if (session) try { blockers.push(...await session.inspect()); } catch (error) { blockers.push({ code: errorCode(error) }); }
    } else if (session) blockers.push({ code: 'ORIGIN_MAINTENANCE_INTENT_CHANGED' });
    const unique = blockers.filter((row, index, rows) => rows.findIndex(candidate => candidate.code === row.code && candidate.writer === row.writer) === index);
    return { schema: 'kdl.browser-maintenance-status.v1', origin, profileId, epoch: intent?.epoch ?? null,
      blocked: !!intent || unique.length > 0, scope: intent?.schema === 'kdl.origin-maintenance-intent.v2' ? intent.scope : intent ? 'legacy-unrecorded' : null,
      blockers: unique, localVerified: !!intent && verified && unique.length === 0, remoteVerified: false, allDevicesStopped: false };
  }
  async function recoverOriginalMaintenance() {
    if (!readBrowserWriteIntent(storage, origin)) throw fault('ORIGIN_MAINTENANCE_INTENT_REQUIRED');
    if (!session) {
      recovering ??= fence().begin();
      try { session = await recovering; } finally { recovering = undefined; }
    }
    verified = false; return status();
  }
  function verifyLocalStop(): Promise<BrowserMaintenanceStatus> {
    if (verifying) return verifying;
    const work = async () => {
      verified = false; await recoverOriginalMaintenance();
      try { const proof = await session!.prove(); assertLiveOriginWriteProof(proof, origin); verified = true; }
      catch (error) {
        const result = await status(); if (!result.blockers.length) result.blockers.push({ code: errorCode(error) }); return result;
      }
      return status();
    };
    verifying = work().finally(() => { verifying = undefined; }); return verifying;
  }
  return Object.freeze({ status, recoverOriginalMaintenance, verifyLocalStop });
}
export type BrowserMaintenanceControl = ReturnType<typeof createBrowserMaintenanceControl>;
export const browserMaintenanceKey: InjectionKey<BrowserMaintenanceControl> = Symbol('browser-maintenance-control');
export const browserMaintenanceBootKey: InjectionKey<boolean> = Symbol('browser-maintenance-boot');
