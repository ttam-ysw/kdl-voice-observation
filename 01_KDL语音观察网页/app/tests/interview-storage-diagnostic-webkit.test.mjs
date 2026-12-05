import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { dirname, resolve, extname, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const beforeRelative = 'evidence/nuxt-interview-2d-20261016/source-before.json';
const beforeHash = '8c26eb53732ac82bf5c90ab32c455bad1b47b641f82594a93eaa79a7a7d45254';
const fixed = {
  'storage/interview-store.mjs': '639d72991c7b75aa2e95ebb4e82c54d196a69a41d3cae24db25fd4106e7bc0ec',
  'fusion/interview-session.mjs': '4a322b99b11161ee220376b722e54a0979918355b6b54253b135345bddfc27fd',
};
const fixture = '/tests/fixtures/nuxt-interview-storage.mjs';
const hash = value => createHash('sha256').update(value).digest('hex');
const typeFiles = ['frontend-pilot/src/services/interview-types.ts', 'frontend-pilot/src/services/interview-domain.d.ts',
  'frontend-pilot/src/services/interview-repository.ts', 'frontend-pilot/src/services/observation-legacy.d.ts', 'frontend-pilot/src/services/interview-strategy-legacy.d.ts'];

test('independent interview repository and public types pass strict TypeScript checking', { timeout: 30000 }, () => {
  execFileSync(process.execPath, [resolve(root, 'node_modules/typescript/bin/tsc'), '--strict', '--noEmit', '--target', 'ES2023', '--module', 'NodeNext', '--moduleResolution', 'NodeNext',
    '--allowImportingTsExtensions', '--lib', 'ES2023,DOM,DOM.Iterable', '--types', 'node,vite/client', '--skipLibCheck', ...typeFiles], { cwd: root, encoding: 'utf8', stdio: 'pipe' });
});

// This forensic matrix deliberately includes failing old WebKit algorithms.
// Opt in with the documented persistent ASCII profile/TEMP environment.
test('WebKit diagnostic matrix and current interview repository compatibility', { timeout: 180000, skip: process.env.KDL_WEBKIT_PERSISTENT !== '1' }, async t => {
  const beforeFile = resolve(root, process.env.KDL_NUXT_INTERVIEW_SOURCE_BEFORE || beforeRelative), beforeBytes = await readFile(beforeFile);
  assert.equal(hash(beforeBytes), beforeHash, 'fixed pre-migration bytes cannot be replaced by current source');
  const before = JSON.parse(beforeBytes);
  const output = resolve(root, process.env.KDL_NUXT_INTERVIEW_STORAGE_EVIDENCE || 'evidence/interview-deep-20261024/webkit-storage-' + new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(output, { recursive: true });
  const report = { scope: 'NUXT_2D_INDEPENDENT_INTERVIEW_REPOSITORY', sourceBefore: beforeRelative, sourceBeforeSha256: beforeHash,
    checkedAt: new Date().toISOString(), fixedLegacySources: {}, currentSources: {}, checks: [], errors: [], external: [], serverErrors: [] };
  const sources = new Map(), current = new Map();
  async function load(url) {
    if (sources.has(url)) return;
    assert.ok(url.startsWith('/') && !url.includes('..'), 'explicit local source closure required');
    const legacy = url.startsWith('/legacy/'), name = url.slice(legacy ? 8 : 1);
    let bytes;
    if (legacy) {
      const oracle = before.files[name]; assert.ok(oracle && fixed[name], 'missing fixed oracle dependency: ' + name);
      assert.equal(oracle.sha256, fixed[name]); bytes = Buffer.from(oracle.base64, 'base64'); assert.equal(hash(bytes), fixed[name]);
      report.fixedLegacySources[name] = hash(bytes);
    } else {
      bytes = await readFile(resolve(root, name)); current.set(name, bytes); report.currentSources[name] = hash(bytes);
      if (name === 'fusion/interview-session.mjs') assert.equal(hash(bytes), fixed[name], 'shared pure validators must remain unchanged');
    }
    const source = bytes.toString('utf8'); sources.set(url, source);
    const parsed = ts.createSourceFile(name, source, ts.ScriptTarget.ES2023, true, name.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS);
    for (const statement of parsed.statements) {
      const imported = ts.isImportDeclaration(statement) && !statement.importClause?.isTypeOnly;
      const exported = ts.isExportDeclaration(statement) && !statement.isTypeOnly;
      if ((!imported && !exported) || !statement.moduleSpecifier || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
      const dependency = statement.moduleSpecifier.text;
      assert.ok(dependency.startsWith('.') || dependency.startsWith('/'), 'browser fixture cannot load external/package dependency: ' + dependency);
      await load(dependency.startsWith('/') ? dependency : posix.resolve(posix.dirname(url), dependency));
    }
  }
  await load(fixture);
  assert.ok(!report.currentSources['storage/interview-store.mjs'], 'new repository must own its IDB requests independently of the old store');
  report.testSourceSha256 = hash(await readFile(fileURLToPath(import.meta.url)));
  const server = createServer((req, res) => {
    try {
      const pathname = new URL(req.url, 'http://fictional.invalid').pathname;
      if (pathname === '/') { res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' }); res.end('<!doctype html><title>Fictional Nuxt interview storage</title>'); return; }
      const source = sources.get(pathname);
      if (source === undefined) { report.serverErrors.push('UNREGISTERED_SOURCE:' + pathname); res.writeHead(404); res.end(); return; }
      const code = extname(pathname) === '.ts' ? ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true } }).outputText : source;
      res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' }); res.end(code);
    } catch (error) { report.serverErrors.push(error.message); res.writeHead(500); res.end(); }
  });
  await new Promise((done, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', done); }); t.after(() => new Promise(done => server.close(done)));
  const require = createRequire(import.meta.url), modules = process.env.KDL_TEST_MODULES || 'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
  const { webkit } = require(resolve(modules, 'playwright'));
  const browser = await webkit.launch({ headless: true }); t.after(() => browser.close());
  const context = process.env.KDL_WEBKIT_PERSISTENT === '1'
    ? await webkit.launchPersistentContext(resolve('../../.tmp-interview-webkit-profiles', 'profile-' + Date.now()), { headless: true, serviceWorkers: 'block' })
    : await browser.newContext({ serviceWorkers: 'block' }); t.after(() => context.close());
  report.persistent=process.env.KDL_WEBKIT_PERSISTENT === '1';
  const origin = 'http://127.0.0.1:' + server.address().port;
  await context.route('**/*', route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin === origin && req.method() === 'GET') return route.continue();
    report.external.push({ origin: url.origin, path: url.pathname, method: req.method() }); return route.abort();
  });
  const page = await context.newPage(); page.on('pageerror', error => report.errors.push(error.message));
  await page.addInitScript(() => {
    window.storageDiagnostics=[];
    const note=row=>{window.storageDiagnostics.push(row);};
    for(const method of ['get','put','add','getAll','getAllKeys']){
      const original=IDBObjectStore.prototype[method];
      IDBObjectStore.prototype[method]=function(...args){
        const value=args[0], detail={store:this.name,method,key:Array.isArray(value)?value:typeof value==='string'?value:null,
          id:value?.id,sequence:value?.sequence,revision:value?.revision,hasBlob:value?.blob instanceof Blob};
        note({...detail,event:'request'});
        try { const request=original.apply(this,args); request.addEventListener('success',()=>note({...detail,event:'success'}));request.addEventListener('error',()=>note({...detail,event:'error',error:request.error?.name,message:request.error?.message}));return request; }
        catch(error){note({...detail,event:'throw',error:error.name,message:error.message});throw error;}
      };
    }
  });
  try {
    await page.goto(origin); report.browser = await page.evaluate(() => navigator.userAgent);
    report.blobProbe=await page.evaluate(async()=>{
      const db=await new Promise((resolve,reject)=>{const request=indexedDB.open('fictional-blob-probe',1);request.onupgradeneeded=()=>request.result.createObjectStore('values',{keyPath:'id'});request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
      const results=[];
      async function save(value){await new Promise((resolve,reject)=>{const tx=db.transaction(['values'],'readwrite');const request=tx.objectStore('values').put(value);let failure;request.onerror=()=>{failure=request.error;};tx.oncomplete=resolve;tx.onabort=()=>reject(failure??tx.error);});}
      for(const size of [2048,51976,56666,64044,128088])for(const type of ['blob','file','rehydrated-blob','buffer','bytes']){
        const original=new Blob([new Uint8Array(size)],{type:'audio/webm; codecs=opus'});
        const audio=type==='blob'?original:type==='file'?new File([original],'fictional.webm',{type:original.type}):type==='rehydrated-blob'?new Blob([await original.arrayBuffer()],{type:original.type}):type==='buffer'?await original.arrayBuffer():new Uint8Array(size);
        try{await save({id:type+'-'+size,audio});results.push({size,type,ok:true});}catch(error){results.push({size,type,ok:false,name:error.name,message:error.message});}
      }
      db.close();return results;
    });
    report.concurrentProbe=await page.evaluate(async()=>{
      const {openInterviewRepository}=await import('/frontend-pilot/src/services/interview-repository.ts');
      const {createInterviewSession,interviewHash}=await import('/fusion/interview-session.mjs');
      const store=await openInterviewRepository({scope:'fictional-concurrent',name:'fictional-concurrent-blobs'});
      const at=new Date().toISOString(),session=createInterviewSession({id:'fixture',classId:'fixture-class',observerId:'fixture-observer'});
      await store.saveSession(session);await store.updateSession('fixture',s=>({...s,status:'recording',segments:[{id:'segment',state:'open',startMs:0,endMs:0,chunkCount:0,startedAt:at}]}));
      const snapshots=[],steps=[];
      try {
        for(let sequence=1;sequence<=12;sequence++){
          const blob=new Blob([new Uint8Array(sequence%2?51976:56666)],{type:'audio/webm; codecs=opus'}),sha256=await interviewHash(blob);
          const chunk={id:'native-'+sequence,interviewId:'fixture',segmentId:'segment',sequence,segmentSequence:sequence,startMs:(sequence-1)*2003,endMs:sequence*2003,capturedAt:at,mimeType:blob.type,byteLength:blob.size,sha256,blob};
          const pcm=new Blob([new Uint8Array(64044)],{type:'audio/wav'});
          await Promise.all([
            store.appendChunk('fixture',chunk),
            store.updateSession('fixture',value=>{value.iflytekSpeech??={schema:'kdl.interview.speech.local.v1',streams:[],pieces:[]};value.iflytekSpeech.pieces.push({id:'pcm-'+sequence,audio:pcm,state:'ready'});return value;}),
            store.updateSession('fixture',value=>({...value,onlineSync:{...value.onlineSync,operations:{...value.onlineSync?.operations,['native-'+sequence]:{operationId:'op-'+sequence,done:true,payload:{id:chunk.id,sha256}}}}})),
          ]);
          for(let n=0;n<5;n++)await store.updateSession('fixture',value=>{value.iflytekSpeech.pieces.at(-1).state=n%2?'sending':'sent';return structuredClone(value);});
          const current=await store.get('fixture');snapshots.push(structuredClone(current));
          const saved=await store.getChunks('fixture');
          steps.push({sequence,chunks:current.chunkCount,pcm:current.iflytekSpeech.pieces.length,nativeVerified:saved.length===sequence&&saved.at(-1).sha256===sha256,pcmVerified:(await interviewHash(current.iflytekSpeech.pieces.at(-1).audio))===(await interviewHash(pcm))});
        }
        return {ok:steps.every(s=>s.nativeVerified&&s.pcmVerified),steps,snapshots:snapshots.length};
      }catch(error){return {ok:false,steps,code:error.code,name:error.name,message:error.message};}
      finally{store.close();}
    });
    report.concurrentDiagnostics=await page.evaluate(()=>window.storageDiagnostics.filter(row=>row.event==='error'||row.event==='throw'));
    report.rewriteProbe=await page.evaluate(async()=>{
      const results=[];
      for(const mode of ['same-tx','cas-oldblob','cas-rehydrated']){
        const db=await new Promise((resolve,reject)=>{const request=indexedDB.open('fictional-rewrite-'+mode,1);request.onupgradeneeded=()=>{request.result.createObjectStore('sessions',{keyPath:'id'});request.result.createObjectStore('chunks',{keyPath:'id'});};request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
        async function read(){return await new Promise((resolve,reject)=>{const tx=db.transaction(['sessions'],'readonly'),r=tx.objectStore('sessions').get('fixture');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
        async function save(session,chunk){return await new Promise((resolve,reject)=>{const tx=db.transaction(chunk?['sessions','chunks']:['sessions'],'readwrite');let error;const r=tx.objectStore('sessions').put(session);r.onerror=()=>{error=r.error;};if(chunk){const c=tx.objectStore('chunks').add(chunk);c.onerror=()=>{error=c.error;};}tx.oncomplete=resolve;tx.onabort=()=>reject(error??tx.error);});}
        async function mutate(change,chunk){for(let attempt=0;attempt<20;attempt++){
          const prepared=mode.startsWith('cas-')?structuredClone(await read()):null;
          if(mode==='cas-rehydrated')for(const piece of prepared.iflytekSpeech.pieces)piece.audio=new Blob([await piece.audio.arrayBuffer()],{type:piece.audio.type});
          try{return await new Promise((resolve,reject)=>{const tx=db.transaction(chunk?['sessions','chunks']:['sessions'],'readwrite');let error;const table=tx.objectStore('sessions'),get=table.get('fixture');get.onerror=()=>{error=get.error;};get.onsuccess=()=>{if(prepared&&prepared.revision!==get.result.revision){error=new Error('CAS_RETRY');tx.abort();return;}const row=prepared??structuredClone(get.result);change(row);const put=table.put(row);put.onerror=()=>{error=put.error;};if(chunk){const c=tx.objectStore('chunks').add(chunk);c.onerror=()=>{error=c.error;};}};tx.oncomplete=resolve;tx.onabort=()=>reject(error??tx.error);});}catch(error){if(error.message!=='CAS_RETRY')throw error;}
        }throw new Error('CAS_EXHAUSTED');}
        async function detach(value){if(mode==='untouched')return value;for(const piece of value.iflytekSpeech.pieces){const audio=piece.audio;if(mode==='wrapper-blob')piece.audio=new Blob([audio],{type:audio.type});else{const bytes=await audio.arrayBuffer();piece.audio=mode==='rehydrated-file'?new File([bytes],piece.id+'.wav',{type:audio.type}):new Blob([bytes],{type:audio.type});}}return value;}
        let writes=0,stage='initial',pieces=0;const snapshots=[];
        try{
          await save({id:'fixture',revision:1,iflytekSpeech:{pieces:[]}});writes++;
          for(let sequence=1;sequence<=16;sequence++){
            stage='append';const pcm={id:'pcm-'+sequence,audio:new Blob([new Uint8Array(64044).fill(sequence)],{type:'audio/wav'}),state:'ready'},chunk={id:'native-'+sequence,blob:new Blob([new Uint8Array(sequence%2?51976:56666).fill(sequence)],{type:'audio/webm; codecs=opus'})};
            if(mode.startsWith('cas-'))await Promise.all([mutate(row=>{row.revision++;},chunk),mutate(row=>{row.revision++;row.iflytekSpeech.pieces.push(pcm);}),mutate(row=>{row.revision++;row.onlineSync={sequence};})]);
            else await mutate(row=>{row.revision++;row.iflytekSpeech.pieces.push(pcm);},chunk);
            writes+=mode.startsWith('cas-')?3:1;pieces=sequence;
            for(let n=0;n<12;n++){
              stage='rewrite';await mutate(next=>{next.revision++;next.iflytekSpeech.pieces.at(-1).state=n%2?'sending':'sent';snapshots.push(structuredClone(next));});writes++;
            }
          }
          stage='verify';const row=await read();let intact=true;for(let n=0;n<row.iflytekSpeech.pieces.length;n++){const audio=row.iflytekSpeech.pieces[n].audio,bytes=new Uint8Array(await audio.arrayBuffer());intact&&=audio instanceof Blob&&audio.type==='audio/wav'&&bytes.length===64044&&bytes.every(value=>value===n+1);}
          results.push({mode,ok:intact,writes,pieces,snapshots:snapshots.length});
        }catch(error){results.push({mode,ok:false,stage,writes,pieces,error:error.name,message:error.message});}
        finally{db.close();}
      }
      return results;
    });
    report.result = await page.evaluate(async path => (await import(path)).runInterviewStorageChecks(), fixture); report.checks = report.result.checks;
    const checkpoint = await page.evaluate(async path => (await import(path)).interviewStorageCheckpoint(), fixture); await page.reload();
    const recovered = await page.evaluate(async path => (await import(path)).interviewStorageCheckpoint(), fixture);
    assert.deepEqual(recovered, checkpoint); report.checks.push({ name: 'actual browser reload preserves both complete raw database checkpoints', passed: true });
    assert.ok(report.checks.length >= 50); assert.ok(report.checks.every(check => check.passed));
    assert.equal(report.external.length, 0); assert.equal(report.errors.length, 0); assert.equal(report.serverErrors.length, 0);
    for (const [name, bytes] of current) assert.equal(hash(await readFile(resolve(root, name))), hash(bytes), 'source changed during verification: ' + name);
    assert.equal(hash(await readFile(beforeFile)), beforeHash); assert.equal(hash(await readFile(fileURLToPath(import.meta.url))), report.testSourceSha256); report.passed = true;
  } catch (error) { report.passed = false; report.failure = error instanceof Error ? error.message : String(error); throw error; }
  finally { report.storageDiagnostics=await page.evaluate(()=>window.storageDiagnostics);await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2)); t.diagnostic(output); }
});
