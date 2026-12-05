import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { appRoot, hash, sourceFingerprint } from './files.mjs';
import { build } from './build.mjs';
const run=promisify(execFile),checks=[],out=resolve(appRoot,'evidence/m009-r9');
const files=(await readdir(resolve(appRoot,'tests'))).filter(n=>n.endsWith('.test.mjs')).map(n=>`tests/${n}`);
const result=await run(process.execPath,['--test',...files],{cwd:appRoot,encoding:'utf8',maxBuffer:4*1024*1024});
await writeFile(resolve(out,'node-tests.txt'),result.stdout+result.stderr);
assert.match(result.stdout,/tests 60/);assert.match(result.stdout,/fail 0/);checks.push('60项Node测试通过');
const source=await sourceFingerprint(),manifest=await build();assert.equal(manifest.sha256,source.sha256);checks.push('正式组件构建和当前源码指纹相同');
const frozen=JSON.parse((await readFile(resolve(out,'frozen-before.json'),'utf8')).trim());
for(const [path,value]of Object.entries(frozen))assert.equal(hash(await readFile(path)),value,path);
checks.push(`${Object.keys(frozen).length}份此前M008/M009证据、设计和第八轮及更早的证据未改变`);
const diff=await run('git',['diff','--check'],{cwd:appRoot,encoding:'utf8'});assert.equal(diff.stdout,'');checks.push('Git差异空白检查通过');
await writeFile(resolve(out,'project-report.json'),JSON.stringify({createdAt:new Date().toISOString(),sourceRevision:source.sha256,checks,nodeVersion:process.version,limits:['Node状态模型及静态服务测试，不构成真实录音、后端集成或手机真机证据']},null,2));
console.log(JSON.stringify({sourceRevision:source.sha256,checks}));


