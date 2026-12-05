// JSON contract values only; key order is not evidence of a data change.
/** @param {unknown} value @returns {string | undefined} */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonical(/** @type {Record<string, unknown>} */ (value)[k])}`).join(',')}}`;
  return JSON.stringify(value);
}
/** @param {unknown} a @param {unknown} b */
export const same = (a, b) => canonical(a) === canonical(b);
export class DataError extends Error {
  /** @param {string} code */
  constructor(code) { super(code); this.name = 'DataError'; this.code = code; }
}
/** @param {unknown} condition @param {string} code @returns {asserts condition} */
export function requireState(condition, code) { if (!condition) throw new DataError(code); }
/** @param {unknown} value @returns {string} */
export function identifier(value) { requireState(typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(value) && value.length <= 160, 'INVALID_IDENTIFIER'); return value; }
/** @param {unknown} value @returns {string} */
export function nonblank(value) { requireState(typeof value === 'string' && /\S/.test(value), 'TEXT_REQUIRED'); return value; }
/** @param {Parameters<typeof crypto.subtle.digest>[1]} bytes */
export async function digest(bytes) {
  return { algorithm: 'sha256', value: Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('') };
}
