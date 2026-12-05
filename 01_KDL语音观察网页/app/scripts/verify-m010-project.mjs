import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, writeFile, readdir, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { appRoot, sourceFingerprint, hash } from './files.mjs';
import { build } from './build.mjs';
const run=promisify(execFile),out=resolve(appRoot,'evidence/m010');await mkdir(out,{recursive:true});
const report={checkedAt:new Date().toISOString(),node:process.version,checks:[]};
const suites=[['app',appRoot,[...(await readdir(resolve(appRoot,'tests'))).filter(n=>n.endsWith('.test.mjs')).map(n=>`tests/${n}`),'tests/m010/data.test.mjs']],
  ['m006',resolve(appRoot,'../tests/m006'),(await readdir(resolve(appRoot,'../tests/m006'))).filter(n=>n.endsWith('.test.mjs'))]];
for(const [name,cwd,files] of suites) {
  const result=await run(process.execPath,['--test','--test-reporter=tap',...files],{cwd,encoding:'utf8',maxBuffer:8*1024*1024});
  await writeFile(resolve(out,`${name}-tests.tap`),result.stdout+result.stderr);
  assert.match(result.stdout,/# fail 0/);
  report.checks.push({name:`${name} automated tests`,pass:true,count:Number(result.stdout.match(/# tests (\d+)/)?.[1])});
}
const before=await sourceFingerprint(),manifest=await build();assert.equal(before.sha256,manifest.sha256);
report.checks.push({name:'M009 existing frontend builds without data-layer integration',pass:true,sha256:manifest.sha256});
const accepted=JSON.parse(await readFile(resolve(appRoot,'evidence/m009-r9/browser-report.json'),'utf8').catch(()=>readFile(resolve(appRoot,'evidence/m009-r9/report.json'),'utf8')));
const acceptedHash=accepted.sourceFingerprint ?? accepted.sourceRevision;
assert.equal(before.sha256,acceptedHash);
report.checks.push({name:'Frontend source matches accepted M009 revision',pass:true});
const baseline=resolve(appRoot,'../design/M009/KDL-MOTION-v3-accepted-demo.md');
assert.equal(hash(await readFile(baseline)),'5e67535ddab95d16dadf408bef5269486166ff6a80695818e01d271e07fc377a');
report.checks.push({name:'Accepted UI baseline unchanged',pass:true});
const browser=JSON.parse(await readFile(resolve(out,'browser-results.json'),'utf8'));
assert.equal(browser.result,'PASSED');
for(const [file,fingerprint] of Object.entries({...browser.dataSources,...browser.testSources})) assert.equal(hash(await readFile(resolve(appRoot,file))),fingerprint,file);
assert.equal(hash(await readFile(resolve(appRoot,'scripts/verify-m010-browser.mjs'))),browser.runnerSha256);
report.checks.push({name:'Browser evidence fingerprints match final source',pass:true});
await writeFile(resolve(out,'project-results.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));
