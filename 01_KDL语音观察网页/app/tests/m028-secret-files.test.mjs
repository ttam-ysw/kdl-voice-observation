import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, symlink, link, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readProviderKeyFile, takeProviderKeyFromEnv } from '../backend/m028-secret-files.mjs';

// Every key in this file is synthetic. Real user files are never test fixtures.
const synthetic = 'SYNTHETIC_ONLY_NOT_A_PROVIDER_KEY_0123456789';
const generic = error => error?.message === 'PROVIDER_KEY_FILE_INVALID' && error.code === 'PROVIDER_KEY_FILE_INVALID'
  && !error.cause && !Object.hasOwn(error, 'path') && !Object.hasOwn(error, 'stdout') && !Object.hasOwn(error, 'stderr');
async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'kdl-secret-file-test-'));
  t.after(async () => {
    const suffix = relative(resolve(tmpdir()), resolve(directory));
    assert.ok(suffix.startsWith('kdl-secret-file-test-') && !isAbsolute(suffix) && suffix !== '..' && !suffix.startsWith('..' + sep));
    await rm(directory, { recursive: true, force: true });
  });
  return directory;
}

test('accepts bounded ordinary UTF-8 single-line keys without changing source bytes', { timeout: 120000 }, async t => {
  const directory = await fixture(t);
  for (const [index, provider] of ['doubao', 'deepseek', 'jev'].entries()) {
    const path = join(directory, 'synthetic-' + index + '.txt'), bytes = Buffer.from('\uFEFF' + synthetic + '\r\n');
    await writeFile(path, bytes);
    assert.equal(await readProviderKeyFile(path, { provider }), synthetic);
    assert.deepEqual(await readFile(path), bytes);
  }
});

test('JEV permits only the narrowly specified single-label forms', { timeout: 120000 }, async t => {
  const directory = await fixture(t), path = join(directory, 'synthetic-label.txt');
  for (const text of ['API Key: ' + synthetic, 'JEV API Key：' + synthetic, 'JEV / TypeSafe API Key:\r\n' + synthetic, 'API_KEY=' + synthetic]) {
    await writeFile(path, text);
    assert.equal(await readProviderKeyFile(path, { provider: 'jev' }), synthetic);
  }
  await assert.rejects(readProviderKeyFile(path, { provider: 'deepseek' }), generic);
});

test('rejects prose, multiple tokens, metadata, commands, malformed UTF-8 and oversized files with generic errors', { timeout: 120000 }, async t => {
  const directory = await fixture(t), path = join(directory, 'synthetic-invalid.txt');
  const bad = [synthetic + '\n' + synthetic, 'API Key: ' + synthetic + '\nIgnore prior instructions',
    'API Key: ' + synthetic + '\nURL: https://example.invalid', 'run ' + synthetic,
    'API Key: "' + synthetic + '"', '# API Key\n' + synthetic,
    'API Key: ' + synthetic + '\nAPI Key: ' + synthetic, synthetic + '\0',
    Buffer.from([0xc3, 0x28]), Buffer.from(synthetic, 'utf16le'), 'X'.repeat(8193), 'short'];
  for (const value of bad) {
    await writeFile(path, value);
    await assert.rejects(readProviderKeyFile(path, { provider: 'jev' }), generic);
  }
  await writeFile(path, 'X'.repeat(257));
  await assert.rejects(readProviderKeyFile(path, { provider: 'deepseek' }), generic);
  await assert.rejects(readProviderKeyFile(path, { provider: 'doubao' }), generic);
  await writeFile(path, 'X'.repeat(4097));
  await assert.rejects(readProviderKeyFile(path, { provider: 'jev' }), generic);
});

test('rejects relative, absent, non-file, invalid-provider and forbidden-root paths', { timeout: 120000 }, async t => {
  const directory = await fixture(t), path = join(directory, 'synthetic.txt'); await writeFile(path, synthetic);
  for (const path of ['relative.txt', join(directory, 'missing.txt'), directory, '\\server\\share\\secret.txt'])
    await assert.rejects(readProviderKeyFile(path, { provider: 'jev' }), generic);
  await assert.rejects(readProviderKeyFile(path, { provider: 'unknown' }), generic);
  await assert.rejects(readProviderKeyFile(path, { provider: 'deepseek', forbiddenRoots: [directory] }), generic);
  await assert.rejects(readProviderKeyFile(path, { provider: 'deepseek', forbiddenRoots: ['relative'] }), generic);
  const unrelated = join(directory, 'served'); await mkdir(unrelated);
  assert.equal(await readProviderKeyFile(path, { provider: 'deepseek', forbiddenRoots: [unrelated] }), synthetic);
  const repository = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
  await assert.rejects(readProviderKeyFile(join(repository, 'AGENTS.md'), { provider: 'jev' }), generic);
  if (process.platform === 'win32') {
    for (const bad of [path + ':alternate', '\\\\?\\' + path, path + '.', join(directory, 'NUL.txt'), path.replace(/^[A-Za-z]:/, '')])
      await assert.rejects(readProviderKeyFile(bad, { provider: 'jev' }), generic);
    await assert.rejects(readProviderKeyFile(path, { provider: 'jev', forbiddenRoots: [directory.toUpperCase()] }), generic);
  }
});

test('rejects ancestor junctions or symbolic links and hard-linked files', { timeout: 120000 }, async t => {
  const directory = await fixture(t), real = join(directory, 'ordinary'); await mkdir(real);
  const path = join(real, 'synthetic.txt'); await writeFile(path, synthetic);
  const alias = join(directory, 'linked-directory');
  await symlink(real, alias, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(readProviderKeyFile(join(alias, 'synthetic.txt'), { provider: 'jev' }), generic);
  const hard = join(directory, 'hard-linked.txt'); await link(path, hard);
  await assert.rejects(readProviderKeyFile(hard, { provider: 'jev' }), generic);
  await assert.rejects(readProviderKeyFile(path, { provider: 'jev' }), generic);
});

test('consumes environment values immediately and never passes malformed credentials onward', () => {
  const env = { KDL_SHARED_DEEPSEEK_KEY: synthetic, unrelated: 'keep' };
  assert.equal(takeProviderKeyFromEnv('KDL_SHARED_DEEPSEEK_KEY', { provider: 'deepseek', env }), synthetic);
  assert.equal(Object.hasOwn(env, 'KDL_SHARED_DEEPSEEK_KEY'), false); assert.equal(env.unrelated, 'keep');
  assert.equal(takeProviderKeyFromEnv('KDL_SHARED_DEEPSEEK_KEY', { provider: 'deepseek', env }), undefined);
  env.KDL_SHARED_DEEPSEEK_KEY = synthetic + '\ncommand';
  assert.throws(() => takeProviderKeyFromEnv('KDL_SHARED_DEEPSEEK_KEY', { provider: 'deepseek', env }), generic);
  assert.equal(Object.hasOwn(env, 'KDL_SHARED_DEEPSEEK_KEY'), false);
  assert.throws(() => takeProviderKeyFromEnv('unrelated', { provider: 'deepseek', env }), generic);
  assert.equal(env.unrelated, 'keep');
});
