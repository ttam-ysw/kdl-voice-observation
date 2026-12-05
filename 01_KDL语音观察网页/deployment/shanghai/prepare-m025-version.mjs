import { cp, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';

const app = resolve(import.meta.dirname, '../../app');
const base = resolve(app, 'release-m024/m025-renewal-20260928');
const candidate = resolve(app, 'release-m024/m025-v1.0.0-20260928');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const release = JSON.parse(await readFile(resolve(base, 'release-manifest.json'), 'utf8'));
if (release.sha256 !== '9e95e0a701532b2d2fde84a8cf37ef27c327e6a124aa198103272922625b5420')
  throw Error('BASE_RELEASE_CHANGED');
for (const [name, checksum] of Object.entries(release.files)) {
  if (hash(await readFile(resolve(base, name))) !== checksum) throw Error(`BASE_FILE_CHANGED:${name}`);
}
const oldCopy = await readFile(resolve(base, 'public/m025-copy.js'), 'utf8');
const newCopy = await readFile(resolve(app, 'frontend/m025-copy.js'), 'utf8');
if (oldCopy.replace("version: '录音与账本保存在当前浏览器。'", "version: 'KDL 语音观察 v1.0.0（团队版）· 原音、首次转写与账本保存在当前浏览器。'") !== newCopy)
  throw Error('VERSION_CHANGE_SCOPE_INVALID');
await cp(base, candidate, { recursive: true, force: false, errorOnExist: true });
await writeFile(resolve(candidate, 'public/m025-copy.js'), newCopy);
const publicManifest = JSON.parse(await readFile(resolve(candidate, 'public/build-manifest.json'), 'utf8'));
publicManifest.files['m025-copy.js'] = hash(newCopy);
publicManifest.sha256 = hash(JSON.stringify(publicManifest.files));
const publicManifestBytes = Buffer.from(JSON.stringify(publicManifest, null, 2) + '\n');
await writeFile(resolve(candidate, 'public/build-manifest.json'), publicManifestBytes);
release.files['public/m025-copy.js'] = hash(newCopy);
release.files['public/build-manifest.json'] = hash(publicManifestBytes);
release.frontendSha256 = publicManifest.sha256;
release.createdAt = new Date().toISOString();
release.sha256 = hash(JSON.stringify(release.files));
await writeFile(resolve(candidate, 'release-manifest.json'), JSON.stringify(release, null, 2) + '\n');
console.log(JSON.stringify({ directory: candidate, releaseSha256: release.sha256,
  frontendSha256: release.frontendSha256, changedProductFile: 'public/m025-copy.js' }));
