// Only local preview settings. Server-side secrets never enter this module.
export const development = Object.freeze({ host: '127.0.0.1', frontendPort: 4173 });

/** @param {unknown} value @param {number} fallback */
export function parsePort(value, fallback = development.frontendPort) {
  if (value === undefined) return fallback;
  if (!/^\d{1,5}$/.test(String(value))) throw new Error('端口必须是1至65535的整数');
  const port = Number(value);
  if (port < 1 || port > 65535) throw new Error('端口必须是1至65535的整数');
  return port;
}
