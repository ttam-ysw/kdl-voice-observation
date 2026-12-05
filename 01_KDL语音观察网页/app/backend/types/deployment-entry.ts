import type { X509Certificate } from 'node:crypto';
import type { AsrConfiguration } from './asr-providers.ts';
import type { M014AuthorizationManifest, M024AuthorizationManifest } from './persistent-state.ts';

// Operator-only configuration and build files. These are never browser DTOs.
export type DeploymentEnvironment = Record<string, string | undefined>;
export interface PublicBuildManifest {
  files: Record<string, string>;
  sha256: string;
  frontendSha256?: unknown;
  [metadata: string]: unknown;
}
export interface DeploymentConfiguration {
  mode: 'predeployment'; origin: string; hostname: string; host: '127.0.0.1'; port: number;
  certificatePath: string; keyPath: string; caPath: string | null;
  stateDirectory: string; authorizationPath: string; buildDirectory: string;
  asr: AsrConfiguration;
}
export interface DeploymentCertificate { key: Buffer; cert: Buffer; ca?: Buffer; leaf: X509Certificate }
export type DeploymentPolicy = M014AuthorizationManifest | M024AuthorizationManifest;
export interface DeploymentFileOptions<P = DeploymentPolicy> {
  now?: number;
  authorizationValidator?: (value: unknown, now: number) => P;
}
export interface PersistentPairing {
  batchId: string; token: string; cookie: string; expiresAt: string;
}
