import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm, realpath } from 'node:fs/promises';
import { resolve, posix, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { libraryRoot, sourceRoot, entries, sourceMap, styles } from './catalog.mjs';
import { createLibraryServer } from './serve.mjs';
const baseline=JSON.parse(await readFile(resolve(libraryRoot,'来源清单.json'),'utf8'));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
test('35 original assets, exactly two content categories',()=>{
  assert.equal(baseline.files.length,35);assert.equal(entries.length,35);
  assert.deepEqual(baseline.categories,['静态UI','动态效果']);
  assert.equal(new Set(baseline.files.map(file=>file.name)).size,35);
});
for(const file of baseline.files)test(`unchanged deployed source: ${file.name}`,async()=>{
  assert.equal(hash(await readFile(resolve(libraryRoot,file.path))),file.sha256);
  assert.equal(hash(await readFile(resolve(sourceRoot,file.name))),file.sha256);
});
test('JS imports and logo dependency close over the snapshot',async()=>{
  for(const entry of entries.filter(entry=>entry.name.endsWith('.js'))){
    const code=await readFile(resolve(libraryRoot,entry.path),'utf8');
    const imports=[...code.matchAll(/(?:from\s+|new URL\()['"](\.[^'"]+)['"]/g)].map(match=>match[1]);
    for(const dependency of imports)assert.ok(sourceMap.has(posix.normalize(posix.join(posix.dirname(entry.name),dependency))),`${entry.name} -> ${dependency}`);
    assert.doesNotMatch(code,/\bfetch\s*\(|getUserMedia\s*\(|indexedDB\.|localStorage\.|sessionStorage\.|new\s+(WebSocket|XMLHttpRequest|MediaRecorder)\s*\(/,entry.name);
  }
});
test('sample preserves the exact deployed stylesheet order',async()=>{
  const html=await readFile(resolve(libraryRoot,'preview/sample.html'),'utf8');
  assert.deepEqual([...html.matchAll(/href="\/source\/([^"\s]+\.css)"/g)].map(match=>match[1]),styles);
});
test('export restores dependencies without modifying originals or overwriting an existing directory',async()=>{
  const tempParent=await realpath(tmpdir());
  const temp=await mkdtemp(resolve(tempParent,'kdl-ui-library-test-'));
  const target=resolve(temp,'export');
  try{
    const run=promisify(execFile);
    await run(process.execPath,[resolve(libraryRoot,'scripts/export.mjs'),`--out=${target}`]);
    for(const file of baseline.files)assert.equal(hash(await readFile(resolve(target,file.name))),file.sha256);
    assert.equal(await readFile(resolve(target,'ui.css'),'utf8'),styles.map(name=>`@import url('./${name}');`).join('\n')+'\n');
    await assert.rejects(run(process.execPath,[resolve(libraryRoot,'scripts/export.mjs'),`--out=${target}`]),/目标已存在/);
    for(const file of baseline.files)assert.equal(hash(await readFile(resolve(target,file.name))),file.sha256);
  }finally{
    // Delete only this test's resolved mkdtemp child, never a computed workspace/user root.
    const actual=await realpath(temp);
    assert.equal(dirname(actual).toLowerCase(),tempParent.toLowerCase());
    assert.ok(basename(actual).startsWith('kdl-ui-library-test-'));
    await rm(actual,{recursive:true});
  }
});
test('only allowlisted local assets served; writes, traversal and business services denied',async()=>{
  const server=createLibraryServer();await new Promise(done=>server.listen(0,'127.0.0.1',done));const base=`http://127.0.0.1:${server.address().port}`;
  try{
    for(const entry of entries){const response=await fetch(`${base}/source/${entry.name}`);assert.equal(response.status,200);assert.equal(hash(Buffer.from(await response.arrayBuffer())),baseline.files.find(file=>file.name===entry.name).sha256);}
    for(const path of ['/api/session','/source/m021-local-main.js','/source/../package.json','/%2e%2e%2fAGENTS.md','/source/%2e%2e%5cpackage.json','/来源清单.json'])assert.equal((await fetch(base+path)).status,404,path);
    assert.equal((await fetch(base,{method:'POST'})).status,405);
    const response=await fetch(base);assert.match(response.headers.get('content-security-policy'),/connect-src 'none'/);assert.match(response.headers.get('permissions-policy'),/microphone=\(\)/);
  }finally{await new Promise(done=>server.close(done));}
});
