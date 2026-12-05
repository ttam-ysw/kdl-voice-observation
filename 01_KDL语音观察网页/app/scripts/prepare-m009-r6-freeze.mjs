import { readdir, readFile, writeFile, mkdir, lstat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot, hash } from './files.mjs';

async function filesUnder(directory) {
  if (!(await lstat(directory)).isDirectory()) return [directory];
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async entry => {
    const path = resolve(directory, entry.name);
    return entry.isDirectory() ? filesUnder(path) : [path];
  }));
  return nested.flat();
}

const output = resolve(appRoot, 'evidence/m009-r6');
const roots = [
  resolve(appRoot, 'evidence/m009-r5'),
  resolve(output, 'iteration-5-build'),
  resolve(appRoot, '../design/M008'),
  resolve(appRoot, '../design/M009'),
  resolve(appRoot, '../docs/M009-第五轮撤销恢复侧向选择框修订.md'),
];
const frozen = {};
for (const root of roots) {
  const paths = (await filesUnder(root)).sort();
  for (const path of paths) frozen[path] = hash(await readFile(path));
}
await mkdir(output, { recursive: true });
await writeFile(resolve(output, 'frozen-before.json'), JSON.stringify(frozen, null, 2) + '\n');
console.log('Frozen ' + Object.keys(frozen).length + ' prior files');
