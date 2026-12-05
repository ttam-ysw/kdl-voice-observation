import { readFile, mkdir, copyFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import assert from 'node:assert/strict';
import { appRoot, frontendRoot, distRoot, hash, validateManifest } from './files.mjs';
const target = resolve(appRoot, 'revisions/m011-r1/dist');
const manifest = validateManifest(JSON.parse(await readFile(resolve(distRoot, 'build-manifest.json'), 'utf8')));
assert.equal(manifest.sha256, '83ce2d3cb1d0aef3c8778fe93b3177fb6e9fd6684007bbf1263d5355e467c9cd');
for (const [name, sha] of Object.entries(manifest.files)) {
  const source = resolve(frontendRoot, name), destination = resolve(target, name);
  assert.equal(hash(await readFile(source)), sha, name);
  const existing = await readFile(destination).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
  if (existing) assert.equal(hash(existing), sha, name);
  else { await mkdir(dirname(destination), { recursive: true }); await copyFile(source, destination); }
}
await copyFile(resolve(distRoot, 'build-manifest.json'), resolve(target, 'build-manifest.json'));
console.log(JSON.stringify({ frozen: target, files: Object.keys(manifest.files).length, sha256: manifest.sha256 }));
