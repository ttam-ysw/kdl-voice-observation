import { createHash } from 'node:crypto';
import type { NuxtFrontendRelease, NuxtFrontendPublication, NuxtFrontendPublicationOptions } from '../types/nuxt-frontend.ts';

const schema = 'kdl.nuxt.frontend-release.v1';
const fixedPaths = Object.freeze({ appShell: '/app/index.html', rootShell: '/pairing-root.html', pairingShell: '/m027-connect.html', pairingScript: '/m025-connect.js' });
const registrationMarker = '<!--KDL_SITE_REGISTRATION-->';
const compatibilityQuery = '?compatibility=1';
const pagePatterns = Object.freeze(['/app/classes/:classId', '/app/classes/:classId/manage', '/app/classes/:classId/handoff', '/app/classes/:classId/materials', '/app/local/:classId']);
export function browserStopContentSecurityPolicy(base: string, appOrigin: string | undefined, controlOrigin: string | undefined): string {
  if (controlOrigin === undefined) return base;
  let app: URL, control: URL;
  try { app = new URL(appOrigin!); control = new URL(controlOrigin); }
  catch { throw Error('BROWSER_STOP_CONTROL_ORIGIN_INVALID'); }
  if (app.protocol !== 'https:' || app.origin !== appOrigin || control.protocol !== 'https:' || control.origin !== controlOrigin
    || control.hostname !== app.hostname || control.origin === app.origin || !control.port
    || control.username || control.password || !/(?:^|;)\s*connect-src\s+'self'\s*(?:;|$)/.test(base)) throw Error('BROWSER_STOP_CONTROL_ORIGIN_INVALID');
  return base.replace(/(^|;)\s*connect-src\s+'self'\s*(?=;|$)/, (_match, prefix: string) => `${prefix} connect-src 'self' ${control.origin}`);
}
export function validateNuxtFrontendRelease(value: unknown): NuxtFrontendRelease {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('NUXT_FRONTEND_RELEASE_INVALID');
  const input = value as Record<string, unknown>, keys = Object.keys(input).sort().join(',');
  if (!['appShell,pages,pairingScript,pairingShell,rootShell,schema', 'appShell,pagePatterns,pages,pairingScript,pairingShell,rootShell,schema'].includes(keys)
    || input.schema !== schema || Object.entries(fixedPaths).some(([key, path]) => input[key] !== path)
    || !Array.isArray(input.pages) || !input.pages.length || input.pages.length > 100 || !input.pages.includes('/app/')) throw Error('NUXT_FRONTEND_RELEASE_INVALID');
  for (const page of input.pages) if (typeof page !== 'string' || page.length > 180 || !/^\/app\/(?:[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*\/?){0,1}$/.test(page)) throw Error('NUXT_FRONTEND_PAGE_INVALID');
  if (new Set(input.pages).size !== input.pages.length) throw Error('NUXT_FRONTEND_PAGE_INVALID');
  if (input.pagePatterns !== undefined && (!Array.isArray(input.pagePatterns) || input.pagePatterns.some(pattern => !pagePatterns.includes(pattern))
    || new Set(input.pagePatterns).size !== input.pagePatterns.length)) throw Error('NUXT_FRONTEND_PAGE_INVALID');
  return value as NuxtFrontendRelease;
}
export function nuxtHtmlContentSecurityPolicy(html: Buffer, base: string): string {
  if (!/(?:^|;)\s*script-src\s+'self'\s*(?:;|$)/.test(base)) throw Error('NUXT_FRONTEND_CSP_INVALID');
  const hashes = new Set<string>();
  for (const match of html.toString('utf8').matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (/\bsrc\s*=/i.test(match[1]!) || !match[2]) continue;
    hashes.add(`'sha256-${createHash('sha256').update(match[2], 'utf8').digest('base64')}'`);
  }
  const imagePolicy = base.replace(/(^|;)\s*img-src\s+'self'\s*(?=;|$)/, (_match, prefix: string) => `${prefix} img-src 'self' blob:`);
  return imagePolicy.replace(/(^|;)\s*script-src\s+'self'\s*(?=;|$)/, (_match, prefix: string) => `${prefix} script-src 'self'${hashes.size ? ' ' + [...hashes].join(' ') : ''}`);
}
export function createNuxtFrontendPublication({ assets, release: value, contentSecurityPolicy, registration = '', pairingScript }: NuxtFrontendPublicationOptions): NuxtFrontendPublication {
  const release = validateNuxtFrontendRelease(value), pages = new Set(release.pages);
  const patterns = (release.pagePatterns ?? []).map(pattern => new RegExp('^' + pattern.replace(':classId', '[A-Za-z0-9][A-Za-z0-9_-]{0,159}') + '$'));
  const allowsPage = (target: string) => pages.has(target) || patterns.some(pattern => pattern.test(target));
  const allowsPageQuery = (target: string) => target.endsWith(compatibilityQuery) && allowsPage(target.slice(0, -compatibilityQuery.length));
  function required(path: string, mime: string) { const asset = assets.get(path);
    if (!asset || !Buffer.isBuffer(asset.bytes) || !asset.type.startsWith(mime)) throw Error('NUXT_FRONTEND_ASSET_MISSING'); return asset; }
  const app = required(release.appShell, 'text/html'), scriptPath = pairingScript ?? release.pairingScript;
  if (pairingScript !== undefined && !/^\/app\/_pairing\/[a-f0-9]{64}\.js$/.test(pairingScript)) throw Error('NUXT_FRONTEND_PAIRING_INVALID');
  const script = required(scriptPath, 'text/javascript');
  function pairing(path: string, mode: 'local-or-pair' | 'session-or-pair') {
    const original = required(path, 'text/html'), html = original.bytes.toString('utf8');
    if (!html.includes(`data-kdl-pairing="${mode}"`) || !html.includes(`src="${scriptPath}"`)
      || html.split(registrationMarker).length !== 2) throw Error('NUXT_FRONTEND_PAIRING_INVALID');
    const bytes = Buffer.from(html.replace(registrationMarker, () => registration), 'utf8');
    return { bytes, type: original.type, headers: { 'Content-Security-Policy': nuxtHtmlContentSecurityPolicy(bytes, contentSecurityPolicy) } };
  }
  const root = pairing(release.rootShell, 'local-or-pair'), connect = pairing(release.pairingShell, 'session-or-pair');
  const appAsset = { ...app, headers: { 'Content-Security-Policy': nuxtHtmlContentSecurityPolicy(app.bytes, contentSecurityPolicy) } };
  return { allowsPage, allowsPageQuery, owns(target) {
    return target === '/' || target === '/fusion-live.html' || target === release.rootShell || target === release.pairingShell
      || target === release.pairingScript || target === '/app' || target.startsWith('/app/');
  }, asset(target) {
    if (target === '/' || target === '/fusion-live.html' || target === release.rootShell) return root;
    if (target === release.pairingShell) return connect;
    if (target === release.pairingScript || target === scriptPath) return script;
    if (allowsPage(target) || allowsPageQuery(target)) return appAsset;
    const asset = assets.get(target); return asset && !asset.type.startsWith('text/html') ? asset : undefined;
  } };
}
