import { cp, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';

const app = resolve(import.meta.dirname, '../../app');
const original = resolve(app, 'release-m024/filing-20260927-r3');
const candidate = resolve(app, 'release-m024/m025-renewal-20260928');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const source = JSON.parse(await readFile(resolve(original, 'release-manifest.json'), 'utf8'));
if (source.sha256 !== '89a03379e9bf764b0242a0c159f9a005159ea92d0bdf60523b87b815c629ff95')
  throw Error('BASE_RELEASE_CHANGED');
await cp(original, candidate, { recursive: true, force: false, errorOnExist: true });
const file = 'backend/m024-authorization.mjs';
const before = await readFile(resolve(original, file));
if (hash(before) !== source.files[file]) throw Error('BASE_AUTHORIZATION_CHANGED');
const changed = await readFile(resolve(app, file));
await writeFile(resolve(candidate, file), changed);
source.files[file] = hash(changed);
source.createdAt = new Date().toISOString();
source.sha256 = hash(JSON.stringify(source.files));
await writeFile(resolve(candidate, 'release-manifest.json'), JSON.stringify(source, null, 2) + '\n');
console.log(JSON.stringify({ directory: candidate, sha256: source.sha256,
  frontendSha256: source.frontendSha256, changedFile: file }));
