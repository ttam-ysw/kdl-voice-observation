import assert from 'node:assert/strict';
import { readFile, writeFile, readdir, mkdir, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { appRoot, hash, sourceFingerprint } from './files.mjs';

// Re-run the existing checks into a new evidence directory; keep R8 immutable.
const out = resolve(appRoot, 'evidence/m009-r9');
await mkdir(out);
const source = await sourceFingerprint();
assert.equal(source.sha256, 'ef6cc3b9a6b1e66471d5200f2c785b3c5fcee918e0dc488d108d34fc0b9f721f');
const frozen = JSON.parse(await readFile(resolve(appRoot, 'evidence/m009-r8/frozen-before.json'), 'utf8'));
async function freeze(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) await freeze(path);
    else frozen[path] = hash(await readFile(path));
  }
}
await freeze(resolve(appRoot, 'evidence/m009-r8'));
const r8Doc = resolve(appRoot, '../docs/M009-第八轮自适应弹层与卡片衔接.md');
frozen[r8Doc] = hash(await readFile(r8Doc));
await writeFile(resolve(out, 'frozen-before.json'), JSON.stringify(frozen, null, 2));
const startedAt = new Date().toISOString();
const run = promisify(execFile), runs = [];
for (const old of [
  'verify-m009-r8-project.mjs', 'verify-m009-r8-browser.mjs',
  'verify-m009-r8-motion.mjs', 'verify-m009-r8-recovery.mjs',
  'verify-m009-r8-surfaces.mjs', 'record-m009-r8-surfaces.mjs',
  'inspect-m009-r8-playback.mjs', 'verify-m009-r8-live.mjs',
]) {
  const name = old.replace('r8', 'r9');
  const body = (await readFile(resolve(appRoot, 'scripts', old), 'utf8'))
    .replaceAll('evidence/m009-r8', 'evidence/m009-r9')
    .replaceAll('第七轮构建未改变', '第八轮及更早的证据未改变');
  await writeFile(resolve(appRoot, 'scripts', name), body);
  console.log(`Starting ${name}`);
  const result = await run(process.execPath, [`scripts/${name}`], {
    cwd: appRoot, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
  });
  await writeFile(resolve(out, `${name}.log`), result.stdout + result.stderr);
  runs.push({ name, completedAt: new Date().toISOString() });
  console.log(result.stdout.trim());
}
for (const [path, expected] of Object.entries(frozen)) assert.equal(hash(await readFile(path)), expected, path);
assert.equal((await sourceFingerprint()).sha256, source.sha256);
await writeFile(resolve(out, 'resubmission-report.json'), JSON.stringify({
  startedAt, completedAt: new Date().toISOString(), sourceRevision: source.sha256,
  implementationChanged: false, frozenFilesUnchanged: Object.keys(frozen).length,
  previousIteration: 8, currentIteration: 9, runs,
  reason: '用户明确要求按当前版本重新提交验收；重新运行原有检查，未调整产品代码或动效参数。',
  limits: ['虚构数据的本机浏览器Demo；不是用户验收、真实业务或手机真机证据。'],
}, null, 2));
console.log('Resubmission checks complete.');
