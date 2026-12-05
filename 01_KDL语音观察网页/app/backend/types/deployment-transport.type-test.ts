import type { IncomingMessage } from 'node:http';
import type { PhoneServerOptions, DeploymentServerOptions, DeploymentTransportRuntime } from './deployment-transport.ts';
import { createDeploymentServer } from '../deployment-server.mjs';
import { createM014IphoneServer, checkPhoneBoundary, loadM014LanCertificate } from '../m014-iphone.mjs';
import { allowedPeer, ipv4, lanBoundary } from '../../scripts/serve-iphone-lan.mjs';
import { parsePort } from '../../config/development.mjs';

type Assert<T extends true> = T;
type NotAny<T> = 0 extends (1 & T) ? false : true;
type DeploymentIsTyped = Assert<NotAny<Awaited<ReturnType<typeof createDeploymentServer>>>>;
type DeploymentMatchesRuntime = Assert<Awaited<ReturnType<typeof createDeploymentServer>> extends DeploymentTransportRuntime ? true : false>;
type PhoneIsTyped = Assert<NotAny<Awaited<ReturnType<typeof createM014IphoneServer>>>>;
type PrivateCertificateRemainsBytes = Assert<Awaited<ReturnType<typeof loadM014LanCertificate>>['key'] extends Buffer ? true : false>;
declare const request: IncomingMessage;
declare const networkJson: unknown;
declare const options: PhoneServerOptions;
declare const deployment: DeploymentServerOptions;
parsePort(networkJson);
ipv4(networkJson);
allowedPeer(networkJson, { mask: -1, subnet: 0x7f000001 });
checkPhoneBoundary(request, 'https://fictional.invalid', { mask: -1, subnet: 0x7f000001 });
const validatedUrl: string = request.url;
// @ts-expect-error A socket certificate private key is not a browser JSON flag.
options.certificate.key = true;
// @ts-expect-error Pairing capabilities retain a timestamp string, not a numeric quota.
deployment.persistentPairing = { token: 'fictional', cookie: 'fictional', expiresAt: 1 };
// @ts-expect-error Diagnostic reports cannot replace their source integrity flag with a text value.
const invalidReport: Awaited<ReturnType<NonNullable<PhoneServerOptions['diagnostics']>>>['sourceUnchanged'] = 'saved';
// @ts-expect-error Arbitrary network JSON is not a selected LAN interface address.
lanBoundary(networkJson);
void validatedUrl;
void invalidReport;
export type { DeploymentIsTyped, DeploymentMatchesRuntime, PhoneIsTyped, PrivateCertificateRemainsBytes };
