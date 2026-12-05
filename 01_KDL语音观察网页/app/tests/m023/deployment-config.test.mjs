import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { deploymentConfiguration, loadDeploymentFiles, validateDeploymentAuthorization } from '../../config/deployment.mjs';

const readyAsr = Object.freeze({ ready: true, provider: 'doubao' });
function environment(root = join(tmpdir(), 'm023-configuration-fixture')) {
  return { KDL_DEPLOYMENT_MODE: 'predeployment', KDL_DEPLOYMENT_ORIGIN: 'https://localhost:8443', KDL_DEPLOYMENT_PORT: '8443',
    KDL_DEPLOYMENT_CERT_FILE: join(root, 'tls', 'server.crt'), KDL_DEPLOYMENT_KEY_FILE: join(root, 'tls', 'server.key'),
    KDL_DEPLOYMENT_STATE_DIR: join(root, 'state'), KDL_DEPLOYMENT_AUTH_FILE: join(root, 'state', 'authorization.json'),
    KDL_DEPLOYMENT_BUILD_DIR: join(root, 'public') };
}
const configure = env => deploymentConfiguration(env, { asr: readyAsr });

test('rehearsal requires an explicit HTTPS origin and binds only to loopback', () => {
  const configuration = configure(environment());
  assert.equal(configuration.origin, 'https://localhost:8443');
  assert.equal(configuration.host, '127.0.0.1');
  assert.equal(configuration.port, 8443);
  assert.equal(configuration.mode, 'predeployment');
  assert.equal(Object.isFrozen(configuration), true);
  for (const value of [undefined, 'http://localhost:8443', 'https://user:secret@localhost:8443', 'https://localhost:8443/path',
    'https://localhost:8443/?token=secret', 'https://localhost:8443/#secret', 'https://localhost:8443\n']) {
    assert.throws(() => configure({ ...environment(), KDL_DEPLOYMENT_ORIGIN: value }), { code: 'DEPLOYMENT_ORIGIN_INVALID' });
  }
});

test('missing production boundaries, invalid ports and disabled TLS validation fail closed', () => {
  for (const mode of [undefined, 'production', 'demo']) assert.throws(() => configure({ ...environment(), KDL_DEPLOYMENT_MODE: mode }), { code: 'DEPLOYMENT_MODE_REQUIRED' });
  for (const host of ['0.0.0.0', '192.168.1.24', '::']) assert.throws(() => configure({ ...environment(), KDL_DEPLOYMENT_HOST: host }), { code: 'DEPLOYMENT_LOOPBACK_REQUIRED' });
  for (const port of [undefined, '0', '443', '65536', '8443abc']) assert.throws(() => configure({ ...environment(), KDL_DEPLOYMENT_PORT: port }), { code: 'DEPLOYMENT_PORT_INVALID' });
  assert.throws(() => configure({ ...environment(), NODE_TLS_REJECT_UNAUTHORIZED: '0' }), { code: 'DEPLOYMENT_TLS_VERIFICATION_REQUIRED' });
});

test('private files and state are never part of the static build', () => {
  const env = environment();
  for (const key of ['KDL_DEPLOYMENT_CERT_FILE', 'KDL_DEPLOYMENT_KEY_FILE', 'KDL_DEPLOYMENT_STATE_DIR', 'KDL_DEPLOYMENT_AUTH_FILE', 'KDL_DEPLOYMENT_BUILD_DIR']) {
    for (const value of [undefined, 'relative-path']) assert.throws(() => configure({ ...env, [key]: value }), { code: 'DEPLOYMENT_PATH_INVALID' });
  }
  const invalid = [
    { KDL_DEPLOYMENT_KEY_FILE: join(env.KDL_DEPLOYMENT_BUILD_DIR, 'secret.key') },
    { KDL_DEPLOYMENT_CERT_FILE: join(env.KDL_DEPLOYMENT_BUILD_DIR, 'server.crt') },
    { KDL_DEPLOYMENT_STATE_DIR: join(env.KDL_DEPLOYMENT_BUILD_DIR, '.private') },
    { KDL_DEPLOYMENT_BUILD_DIR: join(env.KDL_DEPLOYMENT_STATE_DIR, 'public') },
    { KDL_DEPLOYMENT_AUTH_FILE: join(tmpdir(), 'unrelated-authorization.json') },
    { KDL_DEPLOYMENT_KEY_FILE: env.KDL_DEPLOYMENT_CERT_FILE },
  ];
  for (const extra of invalid) assert.throws(() => configure({ ...env, ...extra }), { code: 'DEPLOYMENT_PATH_ISOLATION_REQUIRED' });
});

test('Doubao is checked ready and the explicit Aliyun fallback remains available', () => {
  for (const provider of ['doubao', 'aliyun']) assert.equal(deploymentConfiguration(environment(), { asr: { ready: true, provider } }).asr.provider, provider);
  for (const asr of [{ ready: false, provider: 'doubao' }, { ready: true, provider: 'unknown' }, null]) {
    assert.throws(() => deploymentConfiguration(environment(), { asr }), { code: 'DEPLOYMENT_ASR_NOT_READY' });
  }
  assert.throws(() => deploymentConfiguration(environment()), { code: 'DEPLOYMENT_ASR_NOT_READY' });
});

test('only explicit finite fictional-data authorizations pass; no check reserves a slot', () => {
  const now = Date.now(), valid = { version: 'kdl.m014.authorization.v1', authorized: true, scope: 'new-fictional-session-only',
    maxCalls: 3, maxDurationMs: 25000, maxCostCny: 0.1, totalBudgetCny: 20, expiresAt: new Date(now + 1800000).toISOString() };
  assert.deepEqual(validateDeploymentAuthorization(valid, now), valid);
  for (const extra of [{ authorized: false }, { scope: 'all-data' }, { maxCalls: null }, { maxCalls: Infinity }, { maxCalls: 0 }, { maxCalls: 4 },
    { maxDurationMs: 26000 }, { maxCostCny: null }, { totalBudgetCny: null }, { expiresAt: new Date(now).toISOString() }, { expiresAt: new Date(now + 3600001).toISOString() }]) {
    assert.throws(() => validateDeploymentAuthorization({ ...valid, ...extra }, now), { code: 'DEPLOYMENT_AUTHORIZATION_INVALID' });
  }
});

test('startup rejects missing or malformed certificate files without writing state', async () => {
  const root = await mkdtemp(join(tmpdir(), 'm023-config-test-')), env = environment(root), configuration = configure(env);
  await mkdir(env.KDL_DEPLOYMENT_BUILD_DIR); await mkdir(env.KDL_DEPLOYMENT_STATE_DIR);
  await assert.rejects(loadDeploymentFiles(configuration), { code: 'DEPLOYMENT_FILE_INVALID' });
  await mkdir(join(root, 'tls'));
  await writeFile(env.KDL_DEPLOYMENT_CERT_FILE, 'not a certificate');
  await writeFile(env.KDL_DEPLOYMENT_KEY_FILE, 'synthetic-invalid-key');
  await assert.rejects(loadDeploymentFiles(configuration), { code: 'DEPLOYMENT_CERTIFICATE_INVALID' });
  assert.deepEqual(await readdir(env.KDL_DEPLOYMENT_STATE_DIR), []);
});
