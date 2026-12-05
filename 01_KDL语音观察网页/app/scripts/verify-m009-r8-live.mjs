import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { appRoot, hash, sourceFingerprint } from './files.mjs';
const source=await sourceFingerprint(),resources=[];
for (const [name,fingerprint] of Object.entries(source.files)) {
  const response=await fetch(`http://127.0.0.1:4177/${name}`);
  const bytes=Buffer.from(await response.arrayBuffer());
  assert.equal(response.status,200,name);assert.equal(hash(bytes),fingerprint,name);
  resources.push({name,status:response.status,sha256:hash(bytes)});
}
const root=await fetch('http://127.0.0.1:4177/');assert.equal(root.status,200);
assert.equal(hash(Buffer.from(await root.arrayBuffer())),source.files['index.html']);
const frozen=JSON.parse((await readFile(resolve(appRoot,'evidence/m009-r8/frozen-before.json'),'utf8')).trim());
for(const [path,value]of Object.entries(frozen))assert.equal(hash(await readFile(path)),value,path);
const report={checkedAt:new Date().toISOString(),origin:'http://127.0.0.1:4177/',sourceRevision:source.sha256,resources,frozenCount:Object.keys(frozen).length,passed:true};
await writeFile(resolve(appRoot,'evidence/m009-r8/live-report.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify({sourceRevision:source.sha256,resources:resources.length,frozen:report.frozenCount,passed:true}));

