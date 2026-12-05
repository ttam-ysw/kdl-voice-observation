import type { X509Certificate } from 'node:crypto';
import type { IncomingMessage, OutgoingHttpHeaders } from 'node:http';
import type { Server as HttpsServer } from 'node:https';
import type { NetworkInterfaceInfo } from 'node:os';
import type { AuthorizationPort } from './persistent-state.ts';
import type { AsrServerOptions } from './asr-http.ts';
import type { AudioDiagnostics } from './asr-audio.ts';
import type { GatewayAsset } from './team-gateway.ts';
import type { PublicBuildManifest } from './deployment-entry.ts';

/** Backend transport and local-preview ports. Never browser protocol types. */
export interface PeerBoundary { mask: number; subnet: number }
export interface LanBoundary extends PeerBoundary { address: string; netmask: string }
export type NetworkInterfaces = Record<string, NetworkInterfaceInfo[] | undefined>;
export interface PhoneRequest extends IncomingMessage { url: string }
export interface PairingCapability { token: string; cookie: string; expiresAt: string }
export interface PhoneCertificate {
  key: Buffer | string;
  cert: Buffer | string;
  boundary?: LanBoundary;
  certificateFingerprint?: string;
}
export interface LoadedLanCertificate extends PhoneCertificate {
  boundary: LanBoundary;
  key: Buffer;
  cert: Buffer;
  ca: Buffer;
  leaf: X509Certificate;
  certificateFingerprint: string;
  expiresAt: string;
}
export interface PhoneTransportPolicy {
  origin?: string;
  bindAddress?: string;
  persistentPairing?: PairingCapability;
  headers?: OutgoingHttpHeaders;
  checkBoundary(request: IncomingMessage, origin: string): void;
}
export interface PhoneServerOptions extends AsrServerOptions {
  certificate: PhoneCertificate;
  assets: ReadonlyMap<string, GatewayAsset>;
  manifest: Pick<PublicBuildManifest, 'sha256'>;
  authorization?: AuthorizationPort;
  diagnostics?: AudioDiagnostics;
  now?: () => number;
  transportPolicy?: PhoneTransportPolicy;
}
export interface DeploymentServerOptions extends Omit<PhoneServerOptions, 'transportPolicy'> {
  origin?: string;
  bindAddress?: string;
  persistentPairing?: PairingCapability;
}
export interface DeploymentTransportRuntime {
  server: HttpsServer;
  inner: ReturnType<typeof import('../m014-server.mjs').createM014Server>;
  stop(): Promise<void>;
  readonly origin: string;
  pairingUrl: string;
  expiresAt: string;
  certificateFingerprint: string | undefined;
}
export interface PhoneForwardResponse { status: number; bytes: Buffer; type: string; cookies: string[] | undefined }
export interface LanServerOptions { configPath: string; httpPort?: number; httpsPort?: number }
