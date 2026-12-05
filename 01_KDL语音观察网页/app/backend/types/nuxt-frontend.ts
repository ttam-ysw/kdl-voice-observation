import type { Buffer } from 'node:buffer';

export interface FrontendAsset { bytes: Buffer; type: string }

/** Explicit, public-only constructor input; never a browser authentication DTO. */
export interface NuxtFrontendRelease {
  schema: 'kdl.nuxt.frontend-release.v1';
  appShell: '/app/index.html';
  pages: readonly string[];
  pagePatterns?: readonly ('/app/classes/:classId' | '/app/classes/:classId/manage' | '/app/classes/:classId/handoff' | '/app/classes/:classId/materials' | '/app/local/:classId')[];
  rootShell: '/pairing-root.html';
  pairingShell: '/m027-connect.html';
  pairingScript: '/m025-connect.js';
}

export interface NuxtFrontendAsset extends FrontendAsset {
  headers?: { 'Content-Security-Policy': string };
}

export interface NuxtFrontendPublication {
  /** Strict registered page paths only; never an API/history wildcard. */
  allowsPage(target: string): boolean;
  /** The existing compatibility mode is the sole allowed page query. */
  allowsPageQuery(target: string): boolean;
  /** Owned paths must not fall through to an unlisted HTML asset. */
  owns(target: string): boolean;
  asset(target: string): NuxtFrontendAsset | undefined;
}

export interface NuxtFrontendPublicationOptions {
  assets: ReadonlyMap<string, FrontendAsset>;
  release: unknown;
  contentSecurityPolicy: string;
  registration?: string;
  /** A staged release may pin the independently compiled pairing program. */
  pairingScript?: string;
}

/** Explicitly tested compatibility cohort; these are release metadata, not wire fields. */
export interface FrontendCompatibility {
  schema: 'kdl.frontend.compatibility.v1';
  cohort: 'nuxt-3c-v1';
  collectionContractSha256: string;
  storageVersion: 1;
  mediaOwnerVersion: '3c-v1';
}
export interface FrontendStageManifest {
  schema: 'kdl.frontend.stage.v1';
  id: string;
  files: Record<string, string>;
  buildSha256: string;
  buildManifestSha256: string;
  release: NuxtFrontendRelease;
  compatibility: FrontendCompatibility;
  legacyFiles: Record<string, string>;
  pairingScript: string;
}
export interface ValidatedFrontendStage {
  readonly directory: string;
  readonly id: string;
  readonly manifestSha256: string;
  readonly manifest: FrontendStageManifest;
  readonly assets: ReadonlyMap<string, FrontendAsset>;
  readonly release: NuxtFrontendRelease;
  readonly compatibility: FrontendCompatibility;
}
export interface FrontendStageReference { releaseHome: string; releaseId: string; manifestSha256: string; directory: string }
export interface FrontendPublicationSnapshot extends NuxtFrontendPublication {
  readonly activeId: string;
  readonly generation: number;
  readonly buildSha256: string;
}
export interface FrontendActivationReceipt {
  readonly schema: 'kdl.frontend.activation.v1';
  readonly from: string;
  readonly to: string;
  readonly generation: number;
  readonly action: 'activate' | 'rollback';
}
export interface FrontendPublicationRegistry {
  stage(value: ValidatedFrontendStage): { stageId: string; manifestSha256: string };
  activate(options: { stageId: string; expectedActiveId: string }): FrontendActivationReceipt;
  rollback(options: { stageId: string; expectedActiveId: string }): FrontendActivationReceipt;
  snapshot(): FrontendPublicationSnapshot;
}
