import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';

export const HOTWORD_LIMITS = Object.freeze({ maxEntries: 5000 });
export const DEFAULT_HOTWORDS_URL = new URL('./asr-hotwords.kdl.json', import.meta.url);

/**
 * @typedef {{ version: string, count: number, vocabulary: Readonly<Record<string, number>> }} HotwordDictionary
 * @typedef {(HotwordDictionary & { enabled: true }) | { enabled: false, version: null, count: number, vocabulary: Readonly<Record<string, number>> }} HotwordConfiguration
 */

/** @param {unknown} text */
function validText(text) {
  if (typeof text !== 'string' || text !== text.trim() || text.length === 0) return false;
  return [...text].length < 10 && !/[\p{P}\p{S}]/u.test(text);
}

/** @param {unknown} value @param {string} expectedModel @returns {Readonly<HotwordDictionary>} */
export function parseHotwordDictionary(value, expectedModel) {
  // Property values remain unknown until each existing runtime check accepts them.
  const dictionary = value && typeof value === 'object' && !Array.isArray(value)
    ? /** @type {Record<string, unknown>} */ (value) : null;
  if (!dictionary || typeof dictionary.version !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}\.[1-9][0-9]*$/.test(dictionary.version)
    || dictionary.model !== expectedModel || !dictionary.hotwords || typeof dictionary.hotwords !== 'object'
    || Array.isArray(dictionary.hotwords)) throw new Error('HOTWORDS_INVALID');
  const entries = Object.entries(/** @type {Record<string, unknown>} */ (dictionary.hotwords));
  if (entries.length === 0 || entries.length > HOTWORD_LIMITS.maxEntries) throw new Error('HOTWORDS_INVALID');
  /** @type {Record<string, number>} */
  const vocabulary = {};
  for (const [text, weight] of entries) {
    if (!validText(text) || typeof weight !== 'number' || !Number.isInteger(weight) || weight < 1 || weight > 10) {
      throw new Error('HOTWORDS_INVALID');
    }
    vocabulary[text] = weight;
  }
  return Object.freeze({ version: dictionary.version, count: entries.length,
    vocabulary: Object.freeze(vocabulary) });
}

/** @param {Record<string, string | undefined>} env @param {string} expectedModel @returns {Readonly<HotwordConfiguration>} */
export function loadHotwordDictionary(env, expectedModel) {
  if (env.KDL_ASR_HOTWORDS_ENABLE === '0') return Object.freeze({ enabled: false,
    version: null, count: 0, vocabulary: Object.freeze({}) });
  const override = env.KDL_ASR_HOTWORDS_FILE;
  if (override !== undefined && (!isAbsolute(override) || override.length > 512)) throw new Error('HOTWORDS_INVALID');
  const source = override || DEFAULT_HOTWORDS_URL;
  /** @type {unknown} */
  let value;
  try { value = JSON.parse(readFileSync(source, 'utf8')); }
  catch { throw new Error('HOTWORDS_INVALID'); }
  const parsed = parseHotwordDictionary(value, expectedModel);
  return Object.freeze({ enabled: true, ...parsed });
}
