import type { BigIntStats } from 'node:fs';
export type SecretProvider = 'doubao' | 'deepseek' | 'jev';
// Environment values are unknown until the existing token guard succeeds.
export type SecretEnvironment = Record<string, unknown>;
export interface ProviderKeyFileOptions { provider?: unknown; forbiddenRoots?: unknown }
export interface ProviderKeyEnvironmentOptions { provider?: unknown; env?: SecretEnvironment }
export interface SecretPathIdentity { path: string; info: BigIntStats }
