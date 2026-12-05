import { readFile, writeFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deploymentConfiguration, loadDeploymentFiles } from '../config/deployment.mjs';
import { createDeploymentServer } from '../backend/deployment-server.mjs';
import { openM014Authorization } from '../backend/m014-authorization.mjs';
import { validateManifest, ensureNoLinks, hash } from './files.mjs';
import { assertUnmanagedLegacyWriteDirectory } from '../backend/legacy-write-admission.mjs';

// Serves only explicit hash-verified public assets, never the release directory.
/** @param {string} root */
export async function deploymentAssets(root) {
  await ensureNoLinks(root, resolve(root, 'build-manifest.json'));
  const manifest = validateManifest(JSON.parse(await readFile(resolve(root, 'build-manifest.json'), 'utf8')));
  /** @type {Map<string, import('../backend/types/team-gateway.ts').GatewayAsset>} */
  const assets = new Map();
  /** @type {Record<string, string>} */
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };
  for (const [name, fingerprint] of Object.entries(manifest.files)) {
    if (/^(backend|config|scripts|evidence|tests|revisions)\//i.test(name)) throw Error('DEPLOYMENT_PRIVATE_ASSET');
    const path = resolve(root, name); await ensureNoLinks(root, path);
    const bytes = await readFile(path);
    if (hash(bytes) !== fingerprint) throw Error('DEPLOYMENT_BUILD_CHANGED');
    assets.set('/' + name, { bytes, type: `${types[extname(name)]}; charset=utf-8` });
  }
  if (!assets.has('/local-transcription.html')) throw Error('DEPLOYMENT_ENTRY_MISSING');
  return { assets, manifest };
}

/** @param {import('../backend/types/deployment-entry.ts').DeploymentEnvironment} env @param {{check?: boolean}} [options] */
export async function startDeployment(env, { check = false } = {}) {
  const configuration = deploymentConfiguration(env);
  assertUnmanagedLegacyWriteDirectory(configuration.stateDirectory);
  const { certificate } = await loadDeploymentFiles(configuration);
  const bundled = await deploymentAssets(configuration.buildDirectory);
  if (check) return { status: 'M023_CONFIGURATION_READY', buildSha256: bundled.manifest.sha256, paidCalls: 0 };
  const authorization = openM014Authorization(configuration.authorizationPath);
  const runtime = await createDeploymentServer({ ...bundled, certificate, origin: configuration.origin,
    port: configuration.port, configuration: configuration.asr, authorization });
  try {
    // Capability is an operator-only handoff, deliberately absent from stdout/logs.
    await writeFile(resolve(configuration.stateDirectory, 'pairing.json'), JSON.stringify({
      pairingUrl: runtime.pairingUrl, expiresAt: runtime.expiresAt,
    }) + '\n', { flag: 'wx', mode: 0o600 });
  } catch (error) { await runtime.stop(); throw error; }
  return { runtime, status: 'M023_PRIVATE_REHEARSAL_READY', buildSha256: bundled.manifest.sha256 };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.slice(2).some(arg => arg !== '--check')) throw Error('DEPLOYMENT_ARGUMENT_INVALID');
    const env = { ...process.env };
    for (const name of ['KDL_DOUBAO_API_KEY', 'KDL_ASR_API_KEY', 'KDL_ASR_CLIENT_TOKEN']) delete process.env[name];
    const result = await startDeployment(env, { check: process.argv.includes('--check') });
    for (const name of ['KDL_DOUBAO_API_KEY', 'KDL_ASR_API_KEY', 'KDL_ASR_CLIENT_TOKEN']) delete env[name];
    console.log(JSON.stringify({ status: result.status, buildSha256: result.buildSha256, paidCallsAtStartup: 0 }));
    if (result.runtime) {
      let stopping = false;
      for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => {
        if (stopping) return; stopping = true;
        await /** @type {NonNullable<typeof result.runtime>} */ (result.runtime).stop();
      });
    }
  } catch (error) {
    const known = /^(DEPLOYMENT_[A-Z_]+|ASR_DISABLED|CREDENTIALS_NOT_READY|CONFIGURATION_INVALID|DECODER_NOT_READY|HOTWORDS_INVALID|HOTWORDS_REMOTE_NOT_READY|AUTHORIZATION_INVALID)$/;
    console.error(JSON.stringify({ status: 'M023_NOT_STARTED', code: known.test(/** @type {Error} */ (error).message) ? /** @type {Error} */ (error).message : 'DEPLOYMENT_START_FAILED' }));
    process.exitCode = 1;
  }
}
