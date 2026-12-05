import { isAbsolute, resolve, relative, sep, parse } from 'node:path';
import { readFile, stat } from 'node:fs/promises';
import { isIP } from 'node:net';
import { X509Certificate, createPrivateKey } from 'node:crypto';
import { createSecureContext } from 'node:tls';
import { asrConfiguration } from './asr.mjs';
import { ensureNoLinks } from '../scripts/files.mjs';

// This configuration prepares an isolated deployment rehearsal. Public release
// remains a separate step: the only permitted listener is IPv4 loopback.
/** @param {string} code @returns {never} */
function invalid(code) { const error = /** @type {Error & {code: string}} */ (new Error(code)); error.code = code; throw error; }
/** @param {unknown} value @returns {string} */
function absolute(value) {
  if (typeof value !== 'string' || !value || /[\0\r\n]/.test(value) || !isAbsolute(value)) invalid('DEPLOYMENT_PATH_INVALID');
  return resolve(value);
}
/** @param {string} root @param {string} target */
function within(root, target) {
  const suffix = relative(root, target);
  return suffix === '' || !isAbsolute(suffix) && suffix !== '..' && !suffix.startsWith('..' + sep);
}

/** @param {import('../backend/types/deployment-entry.ts').DeploymentEnvironment} [env]
 * @param {{asr?: import('../backend/types/asr-providers.ts').AsrConfiguration}} [options]
 * @returns {Readonly<import('../backend/types/deployment-entry.ts').DeploymentConfiguration>} */
export function deploymentConfiguration(env = {}, { asr = asrConfiguration(env) } = {}) {
  if (env.KDL_DEPLOYMENT_MODE !== 'predeployment') invalid('DEPLOYMENT_MODE_REQUIRED');
  if (env.NODE_TLS_REJECT_UNAUTHORIZED === '0') invalid('DEPLOYMENT_TLS_VERIFICATION_REQUIRED');
  if (env.KDL_DEPLOYMENT_HOST && env.KDL_DEPLOYMENT_HOST !== '127.0.0.1') invalid('DEPLOYMENT_LOOPBACK_REQUIRED');
  let url;
  try { url = new URL(/** @type {string} */ (env.KDL_DEPLOYMENT_ORIGIN)); } catch { invalid('DEPLOYMENT_ORIGIN_INVALID'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/'
    || !url.hostname || ![url.origin, url.origin + '/'].includes(/** @type {string} */ (env.KDL_DEPLOYMENT_ORIGIN))) invalid('DEPLOYMENT_ORIGIN_INVALID');
  const rawPort = env.KDL_DEPLOYMENT_PORT;
  if (typeof rawPort !== 'string' || !/^[1-9][0-9]{3,4}$/.test(rawPort) || Number(rawPort) < 1024 || Number(rawPort) > 65535) invalid('DEPLOYMENT_PORT_INVALID');
  const certificatePath = absolute(env.KDL_DEPLOYMENT_CERT_FILE), keyPath = absolute(env.KDL_DEPLOYMENT_KEY_FILE);
  const caPath = env.KDL_DEPLOYMENT_CA_FILE ? absolute(env.KDL_DEPLOYMENT_CA_FILE) : null;
  const stateDirectory = absolute(env.KDL_DEPLOYMENT_STATE_DIR), authorizationPath = absolute(env.KDL_DEPLOYMENT_AUTH_FILE);
  const buildDirectory = absolute(env.KDL_DEPLOYMENT_BUILD_DIR);
  // The static bundle cannot contain private state, certificates or credentials.
  // Keep state disjoint from the bundle in both directions so backup scripts
  // cannot accidentally package it with public assets.
  if (within(buildDirectory, stateDirectory) || within(stateDirectory, buildDirectory)
    || [certificatePath, keyPath, caPath, authorizationPath].filter(Boolean).some(path => within(buildDirectory, /** @type {string} */ (path)))
    || !within(stateDirectory, authorizationPath) || authorizationPath === stateDirectory
    || certificatePath === keyPath) invalid('DEPLOYMENT_PATH_ISOLATION_REQUIRED');
  if (!asr?.ready || !['doubao', 'aliyun'].includes(asr.provider)) invalid('DEPLOYMENT_ASR_NOT_READY');
  return Object.freeze({ mode: 'predeployment', origin: url.origin,
    hostname: url.hostname.replace(/^\[|\]$/g, ''), host: '127.0.0.1', port: Number(rawPort),
    certificatePath, keyPath, caPath, stateDirectory, authorizationPath, buildDirectory, asr });
}

/** @param {unknown} value @param {number} [now] @returns {Readonly<import('../backend/types/persistent-state.ts').M014AuthorizationManifest>} */
export function validateDeploymentAuthorization(value, now = Date.now()) {
  const policy = /** @type {import('../backend/types/persistent-state.ts').M014AuthorizationManifest} */ (value);
  const expires = Date.parse(policy?.expiresAt);
  // Match openM014Authorization exactly; checking here never consumes a slot.
  if (policy?.version !== 'kdl.m014.authorization.v1' || policy.authorized !== true
    || policy.scope !== 'new-fictional-session-only' || !Number.isInteger(policy.maxCalls)
    || policy.maxCalls < 1 || policy.maxCalls > 3 || policy.maxDurationMs !== 25000
    || policy.maxCostCny !== 0.1 || policy.totalBudgetCny !== 20
    || !Number.isFinite(expires) || expires <= now || expires > now + 3600000) invalid('DEPLOYMENT_AUTHORIZATION_INVALID');
  return Object.freeze({ .../** @type {import('../backend/types/persistent-state.ts').M014AuthorizationManifest} */ (value) });
}

/** @overload @param {string} path @param {false} [directory] @param {number} [maxBytes] @returns {Promise<Buffer>} */
/** @overload @param {string} path @param {true} directory @param {number} [maxBytes] @returns {Promise<undefined>} */
/** @param {string} path @param {boolean} [directory] @param {number} [maxBytes] @returns {Promise<Buffer | undefined>} */
async function checkedPath(path, directory = false, maxBytes = 65536) {
  try {
    await ensureNoLinks(parse(path).root, path);
    const info = await stat(path);
    if (directory ? !info.isDirectory() : !info.isFile() || info.size < 1 || info.size > maxBytes) invalid('DEPLOYMENT_FILE_INVALID');
    return directory ? undefined : await readFile(path);
  } catch { invalid('DEPLOYMENT_FILE_INVALID'); }
}

/** @param {Pick<import('../backend/types/deployment-entry.ts').DeploymentConfiguration, 'certificatePath' | 'keyPath' | 'caPath' | 'hostname'>} configuration
 * @param {{now?: number}} [options] @returns {Promise<import('../backend/types/deployment-entry.ts').DeploymentCertificate>} */
export async function loadDeploymentCertificate(configuration, { now = Date.now() } = {}) {
  const cert = await checkedPath(configuration.certificatePath), key = await checkedPath(configuration.keyPath);
  const ca = configuration.caPath ? await checkedPath(configuration.caPath) : undefined;
  let leaf;
  try {
    leaf = new X509Certificate(cert);
    const matchingName = isIP(configuration.hostname) ? leaf.checkIP(configuration.hostname) : leaf.checkHost(configuration.hostname);
    if (leaf.ca || !matchingName || !leaf.checkPrivateKey(createPrivateKey(key))) invalid('DEPLOYMENT_CERTIFICATE_INVALID');
    /** @type {string[]} */
    const certificates = cert.toString('utf8').match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? [];
    if (ca) certificates.push(...ca.toString('utf8').match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? []);
    for (const pem of certificates) {
      const certificate = new X509Certificate(pem);
      if (now < Date.parse(certificate.validFrom) || now >= Date.parse(certificate.validTo)) invalid('DEPLOYMENT_CERTIFICATE_INVALID');
    }
    createSecureContext({ key, cert, ...(ca ? { ca } : {}), minVersion: 'TLSv1.2' });
  } catch { key.fill(0); invalid('DEPLOYMENT_CERTIFICATE_INVALID'); }
  return { key, cert, ca, leaf };
}

/** @template [P=Readonly<import('../backend/types/persistent-state.ts').M014AuthorizationManifest>]
 * @param {import('../backend/types/deployment-entry.ts').DeploymentConfiguration} configuration
 * @param {import('../backend/types/deployment-entry.ts').DeploymentFileOptions<P>} [options]
 * @returns {Promise<{certificate: import('../backend/types/deployment-entry.ts').DeploymentCertificate, authorization: P}>} */
export async function loadDeploymentFiles(configuration, { now = Date.now(), authorizationValidator = /** @type {(value: unknown, now: number) => P} */ (validateDeploymentAuthorization) } = {}) {
  await checkedPath(configuration.buildDirectory, true);
  await checkedPath(configuration.stateDirectory, true);
  const certificate = await loadDeploymentCertificate(configuration, { now });
  let authorization;
  try { authorization = authorizationValidator(JSON.parse((await checkedPath(configuration.authorizationPath, false, 8192)).toString('utf8')), now); }
  catch { certificate.key.fill(0); invalid('DEPLOYMENT_AUTHORIZATION_INVALID'); }
  return { certificate, authorization };
}
