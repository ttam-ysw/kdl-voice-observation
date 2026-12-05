import type { IncomingMessage } from 'node:http';
import type { Material } from '../../contracts/collection-contracts.ts';
import type { TeamServerOptions, TeamRuntime, FusionBackend } from './team-gateway.ts';
import { createTeamServer } from '../m025-server.mjs';
import { createM014Server } from '../m014-server.mjs';
import { csrfMatches, fusionRoute, validFusionBackend } from '../fusion-gateway.mjs';

type Assert<T extends true> = T;
type NotAny<T> = 0 extends (1 & T) ? false : true;
type GatewayIsTyped = Assert<NotAny<Awaited<ReturnType<typeof createTeamServer>>>>;
type GatewayMatchesPort = Assert<Awaited<ReturnType<typeof createTeamServer>> extends TeamRuntime ? true : false>;
type BrowserGatewayIsTyped = Assert<NotAny<ReturnType<typeof createM014Server>>>;
type SharedSourceIsPublic = Assert<ReturnType<NonNullable<TeamServerOptions['onlineMaterials']>['material']> extends Material ? true : false>;
type EntryRemainsMjs = Assert<typeof createTeamServer extends (options: TeamServerOptions) => Promise<TeamRuntime> ? true : false>;

declare const options: TeamServerOptions;
declare const request: IncomingMessage;
declare const json: unknown;
if (validFusionBackend(json)) {
  const internalBackend: FusionBackend = json;
  void internalBackend;
}
csrfMatches(Buffer.alloc(32), null, json);
fusionRoute(request.url, request.method);
// @ts-expect-error Node HTTPS certificates remain backend-only bytes or strings.
const invalidCertificate: TeamServerOptions['certificate'] = { key: true, cert: 'fictional' };
// @ts-expect-error A client JSON value is not an authenticated member ID.
options.onlineClassrooms?.workspace(json);
// @ts-expect-error A text version string is not a raw audio buffer.
options.onlineMaterials?.putAudio('observer', 'capture', 'audio', 'audio/webm');
// @ts-expect-error The retained gateway entry accepts only existing entry pages.
const invalidEntry: TeamServerOptions['entryPath'] = '/new-framework.html';
void invalidCertificate;
void invalidEntry;
export type { GatewayIsTyped, GatewayMatchesPort, BrowserGatewayIsTyped, SharedSourceIsPublic, EntryRemainsMjs };
