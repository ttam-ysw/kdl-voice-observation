import { mkdir, copyFile, readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import assert from 'node:assert/strict';
import { appRoot, frontendRoot, distRoot, hash, sourceFingerprint, ensureNoLinks } from './files.mjs';

const manifest = await sourceFingerprint();
assert.equal(manifest.sha256, '52a359c4458fd2ad31dde9e90ce6f32883de45a50f467452736e35ee0f2598c0');
const targetRoot = resolve(appRoot, 'revisions/m011-ui-accepted');
for (const [name, sha] of Object.entries(manifest.files)) {
  for (const [label, source] of [['frontend', frontendRoot], ['dist', distRoot]]) {
    const from = resolve(source, name), target = resolve(targetRoot, label, name);
    await ensureNoLinks(appRoot, from); await ensureNoLinks(appRoot, target, { allowMissing: true });
    assert.equal(hash(await readFile(from)), sha, name);
    await mkdir(dirname(target), { recursive: true });
    try { await copyFile(from, target, 1); } catch (e) { if (e.code !== 'EEXIST') throw e; }
    assert.equal(hash(await readFile(target)), sha, name);
  }
}
await writeFile(resolve(targetRoot, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ preserved: targetRoot, sourceSha256: manifest.sha256, files: Object.keys(manifest.files).length }));
