import { createHash } from 'node:crypto';
import { createNuxtFrontendPublication } from './frontend-release.mjs';
import { frontendStageData } from './frontend-stage.mjs';
import type { FrontendAsset, FrontendActivationReceipt, FrontendPublicationRegistry, FrontendPublicationSnapshot, ValidatedFrontendStage } from '../types/nuxt-frontend.ts';

const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const copy = (asset: FrontendAsset) => ({ bytes: Buffer.from(asset.bytes), type: asset.type });
/** Operator-only registry. No listener, watcher, database or browser refresh. */
export function createFrontendPublicationRegistry({ legacy, initial, contentSecurityPolicy, registration = '' }: {
  legacy: { assets: ReadonlyMap<string, FrontendAsset>; buildSha256: string };
  initial: ValidatedFrontendStage;
  contentSecurityPolicy: string;
  registration?: string;
}): FrontendPublicationRegistry {
  const first = frontendStageData(initial), stages = new Map<string, ValidatedFrontendStage>([[first.id, first]]);
  // Pin the old public closure, including the host's dynamic root/pairing program.
  const stable = new Map([...legacy.assets].filter(([path]) => !path.startsWith('/app/')).map(([path, asset]) => [path, copy(asset)]));
  let retained = new Map<string, FrontendAsset>(), generation = 0;
  const baselineLegacy = first.manifest.legacyFiles, compatibility = JSON.stringify(first.compatibility);
  for (const [name, expected] of Object.entries(baselineLegacy)) {
    const asset = stable.get('/' + name); if (!asset || hash(asset.bytes) !== expected) throw Error('FRONTEND_LEGACY_RESOURCE_CONFLICT');
  }
  function validate(stage: ValidatedFrontendStage) {
    if (JSON.stringify(stage.compatibility) !== compatibility) throw Error('FRONTEND_INCOMPATIBLE_RELEASE');
    if (JSON.stringify(stage.manifest.legacyFiles) !== JSON.stringify(baselineLegacy)) throw Error('FRONTEND_LEGACY_RESOURCE_CONFLICT');
    for (const [path, asset] of stage.assets) {
      if (asset.type.startsWith('text/html') || !path.startsWith('/app/')) continue;
      const old = retained.get(path); if (old && (old.type !== asset.type || hash(old.bytes) !== hash(asset.bytes))) throw Error('FRONTEND_IMMUTABLE_RESOURCE_CONFLICT');
    }
  }
  function prepare(stage: ValidatedFrontendStage, nextGeneration: number): { snapshot: FrontendPublicationSnapshot; resources: Map<string, FrontendAsset> } {
    validate(stage); const resources = new Map(retained);
    for (const [path, asset] of stage.assets) if (path.startsWith('/app/') && !asset.type.startsWith('text/html')) resources.set(path, copy(asset));
    const served = new Map<string, FrontendAsset>([...stage.assets].map(([path, asset]) => [path, copy(asset)]));
    for (const [path, asset] of stable) served.set(path, asset);
    for (const path of [stage.release.rootShell, stage.release.pairingShell]) served.set(path, stage.assets.get(path)!);
    for (const [path, asset] of resources) served.set(path, asset);
    const publication = createNuxtFrontendPublication({ assets: served, release: stage.release,
      pairingScript: stage.manifest.pairingScript, contentSecurityPolicy, registration });
    const snapshot = Object.freeze({ activeId: stage.id, generation: nextGeneration, buildSha256: stage.manifest.buildSha256,
      allowsPage: publication.allowsPage, allowsPageQuery: publication.allowsPageQuery,
      owns(target: string) { return publication.owns(target) || stable.has(target); },
      asset(target: string) {
        const asset = target === '/m025-connect.js' ? stable.get(target) ?? served.get(target)
          : publication.owns(target) ? publication.asset(target) : served.get(target);
        return asset ? { ...asset, bytes: Buffer.from(asset.bytes) } : undefined;
      } });
    return { snapshot, resources };
  }
  const prepared = prepare(first, generation); let active = prepared.snapshot; retained = prepared.resources;
  function change(stageId: string, expectedActiveId: string, action: 'activate' | 'rollback'): FrontendActivationReceipt {
    if (expectedActiveId !== active.activeId) throw Error('FRONTEND_ACTIVATION_CONFLICT');
    const stage = stages.get(stageId); if (!stage) throw Error('FRONTEND_STAGE_NOT_FOUND');
    const next = prepare(stage, generation + 1);
    const receipt = Object.freeze({ schema: 'kdl.frontend.activation.v1', from: active.activeId, to: stage.id, generation: generation + 1, action } as const);
    retained = next.resources; generation++; active = next.snapshot; return receipt;
  }
  return Object.freeze({ stage(value: ValidatedFrontendStage) { const candidate = frontendStageData(value); validate(candidate);
    const existing = stages.get(candidate.id); if (existing && existing.manifestSha256 !== candidate.manifestSha256) throw Error('FRONTEND_STAGE_ID_CONFLICT');
    prepare(candidate, generation); stages.set(candidate.id, candidate); return { stageId: candidate.id, manifestSha256: candidate.manifestSha256 };
  }, activate({ stageId, expectedActiveId }: { stageId: string; expectedActiveId: string }) { return change(stageId, expectedActiveId, 'activate'); },
  rollback({ stageId, expectedActiveId }: { stageId: string; expectedActiveId: string }) { return change(stageId, expectedActiveId, 'rollback'); },
  snapshot() { return active; } });
}
