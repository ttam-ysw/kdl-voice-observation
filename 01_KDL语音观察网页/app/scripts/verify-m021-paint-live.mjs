import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { appRoot } from './files.mjs';
const manifest = JSON.parse(await readFile(resolve(appRoot, 'dist-m021-r6/build-manifest.json'), 'utf8'));
const origin = 'http://127.0.0.1:4216', files = [];
for (const [name, hash] of Object.entries(manifest.files)) {
  const response = await fetch(origin + '/' + name, { signal: AbortSignal.timeout(5000) });
  const actual = createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex');
  if (!response.ok || actual !== hash || response.headers.get('x-kdl-source-sha256') !== manifest.sha256) throw Error('Live asset mismatch: ' + name);
  files.push(name);
}
const root = await fetch(origin + '/?scenario=paint', { signal: AbortSignal.timeout(5000) });
if (!root.ok || root.headers.get('x-kdl-demo') !== 'M021-ui-r6-paint') throw Error('Wrong live Demo');
const report = { passed: true, checkedAt: new Date().toISOString(), origin, sha256: manifest.sha256, files };
await writeFile(resolve(appRoot, 'evidence/m021-r6/live-verification.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ passed: true, resources: files.length, sha256: manifest.sha256 }));
