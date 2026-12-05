import type { readProviderKeyFile, takeProviderKeyFromEnv } from '../m028-secret-files.mjs';
import type { SecretEnvironment, SecretProvider, SecretPathIdentity } from './secret-files.ts';
type Assert<T extends true> = T;
type IsAny<T> = 0 extends (1 & T) ? true : false;
type IsUnknown<T> = IsAny<T> extends true ? false : unknown extends T ? true : false;
type FileInputUnknown = Assert<IsUnknown<Parameters<typeof readProviderKeyFile>[0]>>;
type EnvNameUnknown = Assert<IsUnknown<Parameters<typeof takeProviderKeyFromEnv>[0]>>;
type FileResultTyped = Assert<Awaited<ReturnType<typeof readProviderKeyFile>> extends string ? true : false>;
type ConsumedKeyOptional = Assert<undefined extends ReturnType<typeof takeProviderKeyFromEnv> ? true : false>;
declare const env: SecretEnvironment, identity: SecretPathIdentity;
// @ts-expect-error Unvalidated credentials cannot be forwarded as known strings.
const unvalidatedCredential: string = env.KDL_FUSION_DEEPSEEK_KEY;
// @ts-expect-error An absent environment key cannot be treated as present.
const absentCredential: string = (null as unknown as ReturnType<typeof takeProviderKeyFromEnv>);
// @ts-expect-error The checked file identity uses BigInt statistics, never rounded numbers.
const roundedInode: number = identity.info.ino;
// @ts-expect-error Provider names are closed; arbitrary names cannot silently enable another provider.
const unknownProvider: SecretProvider = 'unconfigured-provider';
void [unvalidatedCredential, absentCredential, roundedInode, unknownProvider];
export type { FileInputUnknown, EnvNameUnknown, FileResultTyped, ConsumedKeyOptional };
