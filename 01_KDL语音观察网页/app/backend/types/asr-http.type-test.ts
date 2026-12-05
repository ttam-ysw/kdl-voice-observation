import type { metadataJson, readBody, createAsrHttpHandler } from '../../adapters/asr-http.mjs';
import type { createAsrServer } from '../asr-server.mjs';
import type { startLocalServer } from '../local-server.mjs';
import type { JobManager } from './asr-jobs.ts';
import type { Server, IncomingMessage, ServerResponse } from 'node:http';

type Assert<T extends true> = T;
type Assignable<From, To> = [From] extends [To] ? true : false;
type IsAny<T> = 0 extends (1 & T) ? true : false;
type IsTyped<T> = IsAny<T> extends true ? false : true;
type Parsed = ReturnType<typeof metadataJson>;
type Runtime = ReturnType<typeof createAsrServer>;

export type ParsedJsonIsTyped = Assert<IsTyped<Parsed>>;
export type ParsedJsonRemainsUnknown = Assert<Assignable<unknown, Parsed>>;
export type BodyIsRawBytes = Assert<Assignable<Awaited<ReturnType<typeof readBody>>, Buffer>>;
export type ServerUsesExistingManager = Assert<Assignable<Runtime['manager'], JobManager>>;
export type LocalEntrypointIsServer = Assert<Assignable<Awaited<ReturnType<typeof startLocalServer>>, Server>>;
export type HandlerAcceptsNodeHttp = Assert<Assignable<ReturnType<typeof createAsrHttpHandler>,
  (request: IncomingMessage, response: ServerResponse) => Promise<void>>>;

// @ts-expect-error Parsing JSON alone does not establish validated ASR metadata.
export type UnknownJsonIsNotMetadata = Assert<Assignable<Parsed, Parameters<JobManager['submit']>[1]>>;
// @ts-expect-error HTTP body readers require an existing request stream, not JSON text.
export type JsonIsNotRequest = Assert<Assignable<string, Parameters<typeof readBody>[0]>>;
// @ts-expect-error Standalone ASR service options do not accept browser-selected provider URLs.
export type ProviderEndpointIsNotHttpOption = Parameters<typeof createAsrServer>[0]['endpoint'];
