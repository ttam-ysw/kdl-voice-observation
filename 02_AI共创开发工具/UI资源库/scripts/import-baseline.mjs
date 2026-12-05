import { readFile, mkdir, copyFile, writeFile, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { libraryRoot, sourceRoot, sourceRelative, origin, entries } from './catalog.mjs';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const manifest = JSON.parse(await readFile(resolve(sourceRoot, 'build-manifest.json'), 'utf8'));
const provenancePath = resolve(libraryRoot, '来源清单.json');
try { await access(provenancePath); throw new Error('资源基线已存在；禁止覆盖。升级请创建独立版本并核对差异。'); }
catch (error) { if (error.code !== 'ENOENT') throw error; }
const records = [];
// Validate every selected source before writing any snapshot.
for (const entry of entries) {
  const bytes = await readFile(resolve(sourceRoot, entry.name));
  const sha256 = hash(bytes);
  if (manifest.files[entry.name] !== sha256) throw new Error(`源文件与部署清单不一致: ${entry.name}`);
  try { await access(resolve(libraryRoot, entry.path)); throw new Error(`拒绝覆盖: ${entry.path}`); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  records.push({ ...entry, sha256, bytes: bytes.length, source: `${sourceRelative}/${entry.name}`, publicUrl: `${origin}/${entry.name}` });
}
for (const entry of records) {
  await mkdir(dirname(resolve(libraryRoot, entry.path)), { recursive: true });
  await copyFile(resolve(sourceRoot, entry.name), resolve(libraryRoot, entry.path));
}
await writeFile(provenancePath, JSON.stringify({ schema: 'kdl-ui-library/v1', capturedAt: new Date().toISOString(), baseline: 'M025 deployed UI', buildSha256: manifest.sha256, sourceRoot: sourceRelative, site: origin, categories: ['静态UI', '动态效果'], files: records }, null, 2) + '\n', { flag: 'wx' });
console.log(`已保存 ${records.length} 个原始 UI 文件及 SHA256；未导入业务入口、存储、网络、录音服务或课堂数据。`);
