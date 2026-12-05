import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { openM014Authorization } from '../backend/m014-authorization.mjs';
import { openM020Authorization } from '../backend/m020-authorization.mjs';
import { openM021UnlimitedAuthorization } from '../backend/m021-unlimited-authorization.mjs';
import { openM027ServiceAuthorization } from '../backend/m027-service-authorization.mjs';
import { assertUnmanagedLegacyWriteDirectory } from '../backend/legacy-write-admission.mjs';
import { startDeployment } from '../scripts/start-m023-deployment.mjs';
import { startProduction } from '../scripts/start-m024-production.mjs';

const rejected = { code: 'LEGACY_WRITER_MANAGED_NAMESPACE_UNSUPPORTED' };
const markManaged = directory => writeFile(join(directory, '.collection-write-control.sqlite'), 'fictional-protocol-marker', { flag: 'wx' });
const metadata = { sourceSha256: 'a'.repeat(64), durationMs: 1200 };
const factories = [
  ['M014', async (directory, now) => {
    const path = join(directory, 'authorization.json');
    await writeFile(path, JSON.stringify({ version: 'kdl.m014.authorization.v1', authorized: true, scope: 'new-fictional-session-only',
      maxCalls: 3, maxDurationMs: 25000, maxCostCny: 0.1, totalBudgetCny: 20, expiresAt: new Date(now + 1800000).toISOString() }));
    return () => openM014Authorization(path, { now: () => now });
  }],
  ['M020', async (directory, now) => () => openM020Authorization(directory, { now: () => now })],
  ['M021', async (directory, now) => {
    await writeFile(join(directory, 'authorization.json'), JSON.stringify({ version: 'm021-unlimited-v1', authorized: true,
      maxCalls: null, maxCostCny: null, maxDurationMs: 25000, scope: 'new-fictional-session-only', userAuthorization: '两百条用完了，我直接开启不限量测试。允许授权' }));
    return () => openM021UnlimitedAuthorization(directory, { now: () => now });
  }],
  ['M027', async (directory, now) => {
    const path = join(directory, 'authorization.json');
    await writeFile(path, JSON.stringify({ schema: 'kdl.m027.asr-authorization.v1', authorized: true, dataClass: 'fictional',
      maxCalls: 3, notBefore: new Date(now - 1000).toISOString(), expiresAt: new Date(now + 1800000).toISOString() }));
    return () => openM027ServiceAuthorization(path, () => now);
  }],
];
for (const [label, factory] of factories) {
  test(`${label} historical authorization preserves unrelated default writes, original ticket and quota`, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'kdl-6c-legacy-default-fictional-')), create = await factory(directory, Date.now());
    const authorization = create(), ticket = randomUUID(), before = authorization.remaining();
    authorization.allow(ticket, metadata); authorization.allow(ticket, metadata);
    assert.equal(authorization.remaining(), Number.isFinite(before) ? before - 1 : before);
    const folder = label === 'M027' ? 'asr-dispatch' : 'dispatch', names = await readdir(join(directory, folder));
    assert.equal(names.length, 1); const receipt = JSON.parse(await readFile(join(directory, folder, names[0]), 'utf8'));
    assert.equal(receipt.ticket, ticket);
    assert.throws(() => authorization.allow(ticket, { ...metadata, sourceSha256: 'b'.repeat(64) }), { code: 'IDENTITY_CONFLICT' });
  });
  test(`${label} refuses managed namespace initialization and detects management added to an already-open authorization`, async () => {
    const managed = await mkdtemp(join(tmpdir(), 'kdl-6c-legacy-managed-fictional-')), createManaged = await factory(managed, Date.now());
    await markManaged(managed); const before = (await readdir(managed)).sort();
    assert.throws(createManaged, rejected); assert.deepEqual((await readdir(managed)).sort(), before);
    const late = await mkdtemp(join(tmpdir(), 'kdl-6c-legacy-late-fictional-')), createLate = await factory(late, Date.now()), old = createLate();
    const remaining = old.remaining(), folder = join(late, label === 'M027' ? 'asr-dispatch' : 'dispatch');
    await markManaged(late); assert.throws(() => old.allow(randomUUID(), metadata), rejected);
    assert.equal(old.remaining(), remaining); assert.deepEqual(await readdir(folder), []);
  });
}

test('ancestor management covers nested/relative paths and does not trust a stopped-looking JSON marker', async () => {
  const root = await mkdtemp(join(tmpdir(), 'kdl-6c-legacy-ancestor-fictional-'));
  await markManaged(root); await writeFile(join(root, 'collection-worker-control.json'), '{"state":"stopped","pid":0}');
  assert.throws(() => assertUnmanagedLegacyWriteDirectory(join(root, 'not-created', 'nested')), rejected);
  assert.throws(() => assertUnmanagedLegacyWriteDirectory(join(root, 'nested', '..')), rejected);
});

for (const mode of ['M023', 'M024-non-team']) test(`${mode} legacy deployment refuses a managed state before loading certificates or starting providers`, async () => {
  const root = await mkdtemp(join(tmpdir(), 'kdl-6c-legacy-entry-fictional-')), state = join(root, 'state'); await mkdir(state); await markManaged(state);
  const env = { KDL_DEPLOYMENT_MODE: mode === 'M023' ? 'predeployment' : 'controlled-production',
    KDL_DEPLOYMENT_ORIGIN: 'https://localhost:8443', KDL_DEPLOYMENT_PORT: '8443', KDL_DEPLOYMENT_STATE_DIR: state,
    KDL_DEPLOYMENT_AUTH_FILE: join(state, 'authorization.json'), KDL_DEPLOYMENT_BUILD_DIR: join(root, 'public'),
    KDL_DEPLOYMENT_CERT_FILE: join(root, 'tls', 'missing.crt'), KDL_DEPLOYMENT_KEY_FILE: join(root, 'tls', 'missing.key'),
    KDL_ASR_ENABLE: '1', KDL_ASR_PROVIDER: 'aliyun', KDL_ASR_API_KEY: 'PUBLIC_FAKE_KEY_FOR_6C_NEVER_SENT',
    KDL_ASR_CLIENT_TOKEN: 'PUBLIC_FAKE_CLIENT_FOR_6C_NEVER_SENT', KDL_ASR_FFMPEG: process.execPath, KDL_ASR_FFPROBE: process.execPath,
    KDL_ASR_HOTWORDS_ENABLE: '0' };
  const before = await readdir(state);
  await assert.rejects(mode === 'M023' ? startDeployment(env) : startProduction(env), rejected);
  assert.deepEqual(await readdir(state), before);
});
