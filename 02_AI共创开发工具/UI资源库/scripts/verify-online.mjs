import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { libraryRoot, origin } from './catalog.mjs';
const baseline = JSON.parse(await readFile(resolve(libraryRoot, '来源清单.json'), 'utf8'));
const result = { checkedAt: new Date().toISOString(), site: origin, buildSha256: baseline.buildSha256, method: 'Read-only unauthenticated HTTPS GET of public UI assets; no API, cookies or classroom data', files: [] };
const head = await fetch(origin + '/', { method: 'HEAD', redirect: 'error', signal: AbortSignal.timeout(20000) });
result.httpStatus = head.status;
result.onlineBuildSha256 = head.headers.get('x-kdl-build-sha256');
result.buildMatches = head.ok && result.onlineBuildSha256 === baseline.buildSha256;
for (let offset = 0; offset < baseline.files.length; offset += 4) {
  const batch = await Promise.all(baseline.files.slice(offset, offset + 4).map(async file => {
    try {
      const response = await fetch(file.publicUrl, { redirect: 'error', signal: AbortSignal.timeout(20000) });
      const sha256 = createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex');
      return { name: file.name, httpStatus: response.status, sha256, matches: response.ok && sha256 === file.sha256 };
    } catch (error) { return { name: file.name, matches: false, error: error.message }; }
  }));
  result.files.push(...batch);
}
result.passed = result.buildMatches && result.files.every(file => file.matches);
await mkdir(resolve(libraryRoot, '验证'), { recursive: true });
await writeFile(resolve(libraryRoot, '验证/线上来源核对.json'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ passed: result.passed, buildMatches: result.buildMatches, matched: result.files.filter(file => file.matches).length, total: result.files.length }));
if (!result.passed) process.exitCode = 1;
