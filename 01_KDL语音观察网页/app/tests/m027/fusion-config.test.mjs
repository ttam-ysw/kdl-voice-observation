import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { optionalFusionBackend } from '../../scripts/start-m024-production.mjs';

test('fusion deployment stays off by default and requires a private fixed-name key', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'kdl-m027-config-'));
  try {
    assert.equal(await optionalFusionBackend({}, directory), undefined);
    await assert.rejects(optionalFusionBackend({ KDL_FUSION_BACKEND_PORT: '8765' }, directory));
    const path = join(directory, 'fusion-gateway.key');
    await writeFile(path, 'K'.repeat(64) + '\n', { mode: 0o600 });
    await assert.rejects(optionalFusionBackend({ KDL_FUSION_BACKEND_PORT: '8765' }, directory),
      /DEPLOYMENT_FUSION_KEY_INVALID/);
    await writeFile(path, 'ab'.repeat(32) + '\n');
    const backend = await optionalFusionBackend({ KDL_FUSION_BACKEND_PORT: '8765' }, directory);
    assert.equal(backend.host, '127.0.0.1');
    assert.equal(backend.port, 8765);
    assert.equal(backend.key.toString('hex'), 'ab'.repeat(32));
    for (const bad of ['0', '65536', '8765;rm', '-1'])
      await assert.rejects(optionalFusionBackend({ KDL_FUSION_BACKEND_PORT: bad }, directory),
        /DEPLOYMENT_FUSION_PORT_INVALID/);
  } finally {
    const absolute = resolve(directory), temp = resolve(tmpdir()) + sep;
    if (absolute.startsWith(temp) && absolute.includes('kdl-m027-config-'))
      await rm(absolute, { recursive: true, force: true });
  }
});
