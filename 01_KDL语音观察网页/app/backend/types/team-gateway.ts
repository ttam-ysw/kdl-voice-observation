import type { IncomingMessage, OutgoingHttpHeaders } from 'node:http';
import type { Server as HttpsServer } from 'node:https';
import type { AsrServerOptions, AsrBrowserGrant } from './asr-http.ts';
import type { AsrConfiguration } from './asr-providers.ts';
import type { AuthorizationPort, MembersPort } from './persistent-state.ts';
import type { OnlineStorePort, SharedStorePort, InterviewStorePort } from './collection-api.ts';
import type { EvidenceStorePort } from './evidence-store.ts';
import type { GuidanceStorePort } from './guidance-store.ts';
import type { NuxtFrontendRelease } from './nuxt-frontend.ts';
import type { ValidatedFrontendStage, FrontendPublicationRegistry } from './nuxt-frontend.ts';

/** Backend-only transport ports. Certificates and member credentials never enter browser contracts. */
export interface GatewayAsset { bytes: Buffer; type: string }
export interface GatewayManifest { sha256: string }
// The legacy RegExp guard coerces sessionId instead of asserting typeof string.
// Keep that original acceptance behavior visible rather than claim deep validation.
export type BrowserGrant = AsrBrowserGrant;
export interface M014ServerOptions extends AsrServerOptions {
  firstTextAck?: import('./asr-first-text-ack.ts').AsrFirstTextAck;
  assets: ReadonlyMap<string, GatewayAsset>;
  manifest: GatewayManifest;
  authorization: AuthorizationPort;
  identifyMember?: (request: IncomingMessage) => string;
  now?: () => number;
  /** Trusted embedded artifact; original local/loopback transport still admits requests. */
  classroomNitro?: import('../nitro/bridge.mjs').ClassroomNitroRuntime;
}
export interface FusionBackend { host: '127.0.0.1'; port: number; key: Buffer }
export type FusionRoute = 'session' | 'config' | 'classes' | 'events' | 'changes' | 'record'
  | 'split' | 'review' | 'close' | 'observers' | 'join' | 'sources' | 'classDetails';
export interface GatewayForwardResponse { status: number; bytes: Buffer }
// Existing gateway capability flags are filled after workspace dispatch. The
// browser's public Workspace type currently declares the base store flags only.
export interface GatewayCapabilityProjection { capabilities: Record<string, boolean> }
export interface FusionForwardRequest { member: string; target: string; method: string; body?: Buffer; now?: () => number }
export interface TeamServerOptions extends Omit<M014ServerOptions, 'identifyMember'> {
  /** Process-owned admission fence; never supplied by a browser. */
  writeAdmission?: () => void;
  /** Explicit trusted artifact; never selected from an HTTP header. */
  classroomNitro?: import('../nitro/bridge.mjs').ClassroomNitroRuntime;
  configuration: AsrConfiguration;
  certificate: { key: string | Buffer; cert: string | Buffer };
  members: MembersPort;
  origin?: string;
  /** Explicit private operator configuration; only this same-host HTTPS port
   * is added to connect-src. It grants no stop or takeover authority. */
  browserStopControlOrigin?: string;
  decodeConcurrency?: number;
  onRequestAdmitted?: (event: { at: number; kind: 'submit' | 'query' }) => void;
  fusionBackend?: FusionBackend;
  onlineClassrooms?: OnlineStorePort;
  onlineMaterials?: SharedStorePort;
  onlineEvidence?: EvidenceStorePort;
  onlineInterviews?: InterviewStorePort & { refreshContext(classId: string): unknown };
  onlineGuidance?: GuidanceStorePort;
  entryPath?: '/local-transcription.html' | '/fusion-live.html';
  /** Explicit opt-in for a validated, public Nuxt CSR release. */
  frontendRelease?: NuxtFrontendRelease;
  /** Explicit operator-verified static stage; no HTTP request can supply it. */
  frontendStage?: ValidatedFrontendStage;
}
export interface TeamRuntime {
  server: HttpsServer;
  inner: ReturnType<typeof import('../m014-server.mjs').createM014Server>;
  origin: string;
  expiresAt: string | undefined;
  frontendPublications?: FrontendPublicationRegistry;
  stop(): Promise<void>;
}
export type GatewayHeaders = OutgoingHttpHeaders;
