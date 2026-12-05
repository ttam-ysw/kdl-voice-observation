import type { NuxtFrontendRelease, NuxtFrontendPublication } from './nuxt-frontend.ts';
import type { TeamServerOptions } from './team-gateway.ts';
import { validateNuxtFrontendRelease, createNuxtFrontendPublication } from '../nuxt-frontend.mjs';

type Assert<T extends true> = T;
type NotAny<T> = 0 extends (1 & T) ? false : true;
type PublicationTyped = Assert<NotAny<ReturnType<typeof createNuxtFrontendPublication>>>;
type PublicationPort = Assert<ReturnType<typeof createNuxtFrontendPublication> extends NuxtFrontendPublication ? true : false>;
declare const unknownJson: unknown;
const validated: NuxtFrontendRelease = validateNuxtFrontendRelease(unknownJson);
declare const options: TeamServerOptions;
options.frontendRelease = validated;
// @ts-expect-error Unknown build metadata must pass the runtime release validator.
options.frontendRelease = unknownJson;
// @ts-expect-error A framework server bundle is never a public application shell.
const privateShell: NuxtFrontendRelease['appShell'] = '/server/index.mjs';
// @ts-expect-error Security entry scripts keep the explicit root path contract.
const wrongPairingPath: NuxtFrontendRelease['pairingScript'] = '/app/api/connect';
void privateShell;
void wrongPairingPath;
export type { PublicationTyped, PublicationPort };
