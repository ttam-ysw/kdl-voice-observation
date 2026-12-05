import { readFile, stat } from 'node:fs/promises';
import { isAbsolute, parse, relative, resolve, sep } from 'node:path';
import { ensureNoLinks } from '../../scripts/files.mjs';
import { createIflytekRealtimeAdapter } from './iflytek-realtime.mjs';
import { createIflytekIsvAdapter } from './iflytek-isv.mjs';
import { assertCollectionAdmission } from './writer-maintenance.mjs';
import { assertCollectionRecoveryNotIsolated } from './recovery-isolation.mjs';
import type { InterviewSpeechProvider } from '../types/interview-speech.ts';

export interface IflytekRuntimeEnvironment { KDL_IFLYTEK?: string; KDL_IFLYTEK_CONFIG?: string; [key: string]: string | undefined }
export interface IflytekRuntimeOptions { publicDirectory: string; directory: string; check?: boolean; now?: () => number; canClaim?: () => boolean }
interface PrivateConfiguration {
  schema: 'kdl.iflytek.configuration.v1'; keyFile?: string; keyFiles?: { appId: string; apiKey: string; apiSecret: string };
  authorization: { id: string; approvalRef: string; expiresAt: string; maxAudioMs: number; maxVoiceprintRequests: number };
  voiceprints: { enabled: boolean; matchThreshold: number; matchMargin: number; allowStitchedSamples: boolean };
}
const fail = (code: string) => Object.assign(Error(code), { code });
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const fields = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).length === keys.length && Object.keys(value).every(key => keys.includes(key));
function within(root: string, target: string) { const suffix = relative(resolve(root), resolve(target)); return suffix === '' || !isAbsolute(suffix) && suffix !== '..' && !suffix.startsWith('..' + sep); }
async function privateJson(path: string, publicDirectory: string): Promise<unknown> {
  try {
    if (!isAbsolute(path) || within(publicDirectory, path)) throw Error();
    await ensureNoLinks(parse(path).root, path);
    const info = await stat(path); if (!info.isFile() || info.size > 8192 || info.size === 0) throw Error();
    return JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
  } catch { throw fail('IFLYTEK_PRIVATE_CONFIGURATION_INVALID'); }
}
async function privateCredential(path: string, publicDirectory: string): Promise<string> {
  try {
    if (!isAbsolute(path) || within(publicDirectory, path)) throw Error();
    await ensureNoLinks(parse(path).root, path);
    const info = await stat(path); if (!info.isFile() || info.size > 4096 || !info.size) throw Error();
    const value = (await readFile(path, 'utf8')).replace(/^\uFEFF/, '').trim();
    if (!/^[A-Za-z0-9_-]{4,160}$/.test(value)) throw Error();
    return value;
  } catch { throw fail('IFLYTEK_CREDENTIALS_INVALID'); }
}
/** Reads private settings only; it never creates allowances or connects to a provider. */
export async function openIflytekRuntime(env: IflytekRuntimeEnvironment, options: IflytekRuntimeOptions) {
  const disabled = { provider: undefined, status: { enabled: false, available: false, voiceprintAvailable: false,
    modelRoute: 'disabled', keyConfigured: false } };
  if (![undefined, '0', '1'].includes(env.KDL_IFLYTEK)) throw fail('IFLYTEK_SETTING_INVALID');
  if (env.KDL_IFLYTEK !== '1') return disabled;
  if (!options.directory || !isAbsolute(options.directory) || !env.KDL_IFLYTEK_CONFIG) throw fail('IFLYTEK_CONFIGURATION_REQUIRED');
  const now = options.now ?? Date.now;
  const raw = await privateJson(env.KDL_IFLYTEK_CONFIG, options.publicDirectory);
  if (!object(raw) || !(fields(raw, ['schema', 'keyFile', 'authorization', 'voiceprints']) || fields(raw, ['schema', 'keyFiles', 'authorization', 'voiceprints']))
    || raw.schema !== 'kdl.iflytek.configuration.v1' || !object(raw.authorization) || !object(raw.voiceprints)
    || raw.keyFile !== undefined && (typeof raw.keyFile !== 'string' || resolve(raw.keyFile) === resolve(env.KDL_IFLYTEK_CONFIG))
    || raw.keyFiles !== undefined && (!object(raw.keyFiles) || !fields(raw.keyFiles, ['appId', 'apiKey', 'apiSecret'])
      || !Object.values(raw.keyFiles).every(path => typeof path === 'string' && isAbsolute(path)))) throw fail('IFLYTEK_CONFIGURATION_INVALID');
  const a = raw.authorization, v = raw.voiceprints;
  if (!fields(a, ['id', 'approvalRef', 'expiresAt', 'maxAudioMs', 'maxVoiceprintRequests'])
    || typeof a.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(a.id)
    || typeof a.approvalRef !== 'string' || !a.approvalRef.trim() || a.approvalRef.length > 300
    || typeof a.expiresAt !== 'string' || !Number.isFinite(Date.parse(a.expiresAt)) || Date.parse(a.expiresAt) <= now()
    || !Number.isSafeInteger(a.maxAudioMs) || (a.maxAudioMs as number) <= 0
    || !Number.isSafeInteger(a.maxVoiceprintRequests) || (a.maxVoiceprintRequests as number) < 0
    || !fields(v, ['enabled', 'matchThreshold', 'matchMargin', 'allowStitchedSamples'])
    || typeof v.enabled !== 'boolean' || typeof v.allowStitchedSamples !== 'boolean'
    || typeof v.matchThreshold !== 'number' || !Number.isFinite(v.matchThreshold) || v.matchThreshold < 0 || v.matchThreshold > 1
    || typeof v.matchMargin !== 'number' || !Number.isFinite(v.matchMargin) || v.matchMargin < 0 || v.matchMargin > 1
    || v.enabled && (a.maxVoiceprintRequests as number) < 1) throw fail('IFLYTEK_CONFIGURATION_INVALID');
  const settings = raw as unknown as PrivateConfiguration;
  const key = settings.keyFiles ? Object.fromEntries(await Promise.all(Object.entries(settings.keyFiles).map(async ([name, path]) => [name, await privateCredential(path, options.publicDirectory)])))
    : await privateJson(settings.keyFile!, options.publicDirectory);
  if (!object(key) || !fields(key, ['appId', 'apiKey', 'apiSecret'])
    || !['appId', 'apiKey', 'apiSecret'].every(name => typeof key[name] === 'string' && /^[A-Za-z0-9_-]{4,160}$/.test(key[name] as string))) throw fail('IFLYTEK_CREDENTIALS_INVALID');
  const credentials = { appId: key.appId as string, apiKey: key.apiKey as string, apiSecret: key.apiSecret as string };
  const status = { enabled: true, available: true, voiceprintAvailable: settings.voiceprints.enabled,
    modelRoute: 'iflytek-rtasr-llm-v1', keyConfigured: true };
  if (options.check) return { provider: undefined, status };
  assertCollectionRecoveryNotIsolated(options.directory);
  assertCollectionAdmission(options.directory);
  const provider: InterviewSpeechProvider = {
    realtime: createIflytekRealtimeAdapter({ appId: credentials.appId, accessKeyId: credentials.apiKey, accessKeySecret: credentials.apiSecret, enabled: true, now }),
    isv: createIflytekIsvAdapter({ ...credentials, enabled: settings.voiceprints.enabled, now }),
    limits: { audioMs: settings.authorization.maxAudioMs, voiceprintRequests: settings.authorization.maxVoiceprintRequests },
    authorization: { id: settings.authorization.id, approvalRef: settings.authorization.approvalRef, expiresAt: settings.authorization.expiresAt },
    matchThreshold: settings.voiceprints.matchThreshold, matchMargin: settings.voiceprints.matchMargin,
    allowStitchedSamples: settings.voiceprints.allowStitchedSamples,
    canClaim: () => {
      try { assertCollectionAdmission(options.directory); assertCollectionRecoveryNotIsolated(options.directory);
        return now() < Date.parse(settings.authorization.expiresAt) && (options.canClaim?.() ?? true);
      } catch { return false; }
    },
  };
  return { provider, status };
}
