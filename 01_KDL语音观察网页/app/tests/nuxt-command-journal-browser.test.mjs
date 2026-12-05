import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import ts from 'typescript';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const names = ['frontend-pilot/src/services/command-journal.ts','frontend-pilot/src/services/command-journal-types.ts',
  'frontend-pilot/src/services/legacy-browser-storage.ts','frontend-pilot/src/services/capture-journal.ts','tests/helpers/restore-fictional-indexeddb.ts',
  'frontend-pilot/src/services/origin-write-fence.ts','data/browser-write-intent.mjs','data/browser-participant-roster.mjs','contracts/interview-stream-contracts.ts'];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
test('native command journal survives lost HTTP receipt reload competing tabs and exact private v1/v2 recovery', { timeout: 90000 }, async t => {
  const sources = new Map(await Promise.all(names.map(async name => [name, await readFile(resolve(root,name),'utf8')])));
  const folder = resolve(root,'evidence/nuxt-command-journal-' + new Date().toISOString().replace(/[:.]/g,'-')); await mkdir(folder,{recursive:true});
  const report = { boundary:'FICTIONAL_NATIVE_CHROME_INDEXEDDB_AND_LOOPBACK_HTTP_NO_CLOUD_OR_MEDIA', sources:Object.fromEntries([...sources].map(([p,s])=>[p,sha(s)])),checks:[],errors:[],external:[],completed:false };
  const receipts = new Map(); let posts = 0;
  const server = createServer(async (req,res) => {
    const url = new URL(req.url,'http://fixture.invalid');
    if (url.pathname === '/') { res.setHeader('content-type','text/html');res.end('<!doctype html><title>Command journal fictional checks</title>');return; }
    if (url.pathname === '/api/fixture/command' && req.method === 'POST') {
      const chunks=[];for await(const chunk of req)chunks.push(chunk);const value=JSON.parse(Buffer.concat(chunks));posts++;receipts.set(value.operationId,value);
      res.setHeader('content-type','application/json');res.end('{');return;
    }
    if (url.pathname === '/api/fixture/receipts') {res.setHeader('content-type','application/json');res.end(JSON.stringify({posts,receipts:[...receipts.values()]}));return;}
    const name=url.pathname.slice(1),source=sources.get(name);
    if (source === undefined) { res.writeHead(404);res.end();return; }
    res.setHeader('content-type','text/javascript');res.end(extname(name)==='.ts'?ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.ESNext,verbatimModuleSyntax:true}}).outputText:source);
  });
  await new Promise((yes,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',yes);});t.after(()=>new Promise(yes=>server.close(yes)));
  const origin='http://127.0.0.1:'+server.address().port;
  const {chromium}=createRequire(import.meta.url)(resolve(process.env.KDL_TEST_MODULES||'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules','playwright'));
  const browser=await chromium.launch({executablePath:process.env.KDL_TEST_BROWSER||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--no-proxy-server']});t.after(()=>browser.close());
  const context=await browser.newContext({serviceWorkers:'block'});t.after(()=>context.close());
  await context.route('**/*',route=>{const req=route.request();if(new URL(req.url()).origin===origin)return route.continue();report.external.push(req.url());return route.abort();});
  const page=await context.newPage();page.on('pageerror',e=>report.errors.push(e.message));
  try {
    await page.goto(origin);
    const first=await page.evaluate(async()=>{
      const {createCommandJournal,canonicalCommand}=await import('/frontend-pilot/src/services/command-journal.ts');
      const journal=createCommandJournal(),owner={actorId:'fictional-a',role:'observer',family:'classroom',resource:'commands'},checks=[];
      const check=(name,value)=>{if(!value)throw Error(name);checks.push({name,pass:true});};
      const reject=async(name,work,code)=>{try{await work();throw Error('DID_NOT_REJECT:'+name);}catch(e){check(name,e.code===code);}};
      const indexed = createCommandJournal({name:'kdl-command-journal-capture-lookups'});
      await indexed.withOwner(owner,()=>true,async log=>{
        const first = {slot:'capture',operationId:'older',path:'/api/fixture/command',method:'POST',body:{id:'older'},policy:'ephemeral'};
        const saved = await log.confirm(await log.prepare(first),{revision:1});
        const getAll = IDBIndex.prototype.getAll;
        IDBIndex.prototype.getAll = function(...args) {
          if (this.name === 'actorId') throw Error('Recording admission must not read every historical receipt');
          return getAll.apply(this,args);
        };
        try {
          check('completed recording slot clears but original ID still resolves',!await log.find(first.slot) && (await log.findOperation(first.operationId))?.id === saved.id);
          const active = await log.prepare({...first,operationId:'new',body:{id:'new'}});
          check('indexed lookups reuse the occupied slot and original operation', (await log.find(first.slot))?.id === active.id
            && (await log.prepare({...first,operationId:'different'})).id === active.id && (await log.prepare(first)).id === saved.id);
        } finally { IDBIndex.prototype.getAll = getAll; }
      });
      const body={operationId:'original-lost-receipt',expectedRevision:7,command:'createClass',payload:{title:'虚构课堂',students:['03']}},before=structuredClone(body);
      await journal.withOwner(owner,()=>true,async log=>{
        let entry=await log.prepare({slot:'create',operationId:body.operationId,path:'/api/fixture/command',method:'POST',body,policy:'replay'});
        body.payload.title='later edit';check('full request is frozen before external mutation',entry.body.payload.title==='虚构课堂');
        const loaded=(await createCommandJournal().list(owner.actorId))[0];check('transaction committed and readable in independent connection before HTTP',canonicalCommand(loaded.body)===canonicalCommand(before));
        entry=await log.attempted(entry);try{await fetch(entry.path,{method:entry.method,headers:{'content-type':'application/json'},body:JSON.stringify(entry.body)}).then(response=>response.json());}catch{}
        // Deliberately leave attempted, as if navigation interrupted settlement.
      });
      const beforeRows=await journal.list(owner.actorId);
      await journal.withOwner(owner,()=>true,async log=>{
        const old=await log.find('create');check('occupied slot returns original immutable request and version',old.operationId===before.operationId&&old.body.expectedRevision===7);
        const restored=await log.prepare({slot:'create',operationId:'replacement-must-not-send',path:'/api/fixture/command',method:'POST',body:{...before,operationId:'replacement-must-not-send',expectedRevision:99},policy:'replay'});
        check('new operation cannot replace uncertain slot',restored.id===old.id);
        await reject('same operation different payload rejected',()=>log.prepare({slot:'create',operationId:before.operationId,path:'/api/fixture/command',method:'POST',body:{...before,expectedRevision:9},policy:'replay'}),'COMMAND_OPERATION_REUSED');
      });
      await journal.withOwner({...owner,resource:'different-resource'},()=>true,async log=>{
        const e=await log.prepare({slot:'create',operationId:'independent-resource',path:'/api/fixture/command',method:'POST',body:{operationId:'independent-resource'},policy:'replay'});check('resource scopes have independent slots',e.resource==='different-resource');await log.reject(e);
      });
      for(const field of ['csrfToken','token','authorization','cookie','apiKey','pageNonce'])await reject('credential field rejected '+field,()=>journal.withOwner(owner,()=>true,log=>log.prepare({slot:field,operationId:'secret-'+field,path:'/api/fixture/command',method:'POST',body:{nested:{[field]:'never-save'}},policy:'replay'})),'COMMAND_JOURNAL_CREDENTIAL_OR_KEY');
      for(const path of ['/api/../outside','/api/%252e%252e/outside','/api/\\evil','//evil.test/api/'])await reject('unsafe journal path rejected '+path,()=>journal.withOwner(owner,()=>true,log=>log.prepare({slot:'bad',operationId:'bad',path,method:'POST',body:{},policy:'replay'})),'COMMAND_JOURNAL_PATH');
      await reject('missing reliable cross-tab owner fails closed',()=>createCommandJournal({locks:null}).withOwner(owner,()=>true,async()=>{throw Error('must not run');}),'COMMAND_LOCKS_UNAVAILABLE');
      const abortFactory = at => { let writes=0;return {open(name,version){const req=indexedDB.open(name,version);req.addEventListener('success',()=>{const db=req.result,transaction=db.transaction.bind(db);db.transaction=(...args)=>{const tx=transaction(...args);if(args[1]==='readwrite'&&++writes===at)queueMicrotask(()=>tx.abort());return tx;};});return req;}};};
      let network=0;
      try {await createCommandJournal({name:'kdl-command-journal-abort-before-http',factory:abortFactory(1)}).withOwner(owner,()=>true,async log=>{const entry=await log.prepare({slot:'abort',operationId:'aborted-intent',path:'/api/fixture/command',method:'POST',body:{operationId:'aborted-intent'},policy:'replay'});await log.attempted(entry);network++;});}catch{}
      check('aborted native intent transaction prevents every HTTP dispatch',network===0&&(await createCommandJournal({name:'kdl-command-journal-abort-before-http'}).list(owner.actorId)).length===0);
      const receiptAbort=createCommandJournal({name:'kdl-command-journal-abort-receipt',factory:abortFactory(3)});let effects=0;
      try{await receiptAbort.withOwner(owner,()=>true,async log=>{let entry=await log.prepare({slot:'abort-receipt',operationId:'receipt-not-saved',path:'/api/fixture/command',method:'POST',body:{operationId:'receipt-not-saved'},policy:'query-only'});entry=await log.attempted(entry);effects++;await log.confirm(entry,{jobId:'one-result'});});}catch{}
      const unconfirmed=(await createCommandJournal({name:'kdl-command-journal-abort-receipt'}).list(owner.actorId))[0];
      check('aborted receipt transaction retains attempted identity and one side effect',effects===1&&unconfirmed.status==='attempted'&&unconfirmed.operationId==='receipt-not-saved');
      await reject('receipt-storage failure cannot release a paid fence',()=>createCommandJournal({name:'kdl-command-journal-abort-receipt'}).withOwner(owner,()=>true,log=>log.attempted(unconfirmed)),'COMMAND_QUERY_ONLY');
      await reject('different actor cannot see original intents',async()=>{const rows=await journal.list('fictional-b');if(rows.length)throw Error('leak');throw Object.assign(Error(),{code:'NO_LEAK'});},'NO_LEAK');
      await reject('role change cannot dispatch original-role intent',()=>journal.withOwner({...owner,role:'admin'},()=>true,log=>log.find('create')),'COMMAND_OWNER_MISMATCH');
      let current=true;await reject('late callback after identity changes cannot settle old command',()=>journal.withOwner(owner,()=>current,async log=>{const e=await log.find('create');current=false;await log.confirm(e);}),'COMMAND_SCOPE_CHANGED');
      await journal.withOwner({...owner,family:'classification'},()=>true,async log=>{
        let e=await log.prepare({slot:'paid',operationId:'one-paid-attempt',path:'/api/fixture/command',method:'POST',body:{operationId:'one-paid-attempt'},policy:'query-only',baseline:{sourceHash:'a'.repeat(64),failedJobId:'job-1'}});
        e=await log.attempted(e);e=await log.unknown(e);await reject('unknown paid command cannot be sent a second time',()=>log.attempted(e),'COMMAND_QUERY_ONLY');
      });
      const {openCaptureJournal}=await import('/frontend-pilot/src/services/capture-journal.ts');
      const capture=await openCaptureJournal();await capture.create({ownerId:owner.actorId,classId:'fictional-class',sessionId:'fictional-session',draftId:'draft',attemptId:'attempt',beginOperationId:'begin',stageOperationId:'stage',verifyOperationId:'verify',cancelOperationId:'cancel'});capture.close();
      const {createLegacyBrowserBackup,createExtendedBrowserBackup,verifyPrivateBrowserBackup}=await import('/frontend-pilot/src/services/legacy-browser-storage.ts');
      const v1=await createLegacyBrowserBackup(),v2=await createExtendedBrowserBackup();
      check('old v1 catalog remains exactly seven databases',v1.databases.length+v1.missing.length===7&&(await verifyPrivateBrowserBackup(v1)).format==='kdl.private-browser-backup.v1');
      check('v2 includes both independent recovery journals',v2.databases.some(d=>d.name==='kdl-command-journal-v1')&&v2.databases.some(d=>d.name==='kdl-short-capture-journal-v1')&&v2.databases.length+v2.missing.length===9);
      check('cross database consistency is stated accurately',v2.crossDatabaseConsistency==='not-established');
      const {restoreFictionalIndexedDB}=await import('/tests/helpers/restore-fictional-indexeddb.ts');
      const mapping=await restoreFictionalIndexedDB(v2,{fictional:true,prefix:'kdl-fictional-restore-command01-'});
      const restored=await createCommandJournal({name:mapping['kdl-command-journal-v1']}).list(owner.actorId);
      check('v2 restores original IDs bodies versions and unknown paid fence',canonicalCommand(restored)===canonicalCommand(await journal.list(owner.actorId)));
      const bad=structuredClone(v2);bad.databases.find(d=>d.name==='kdl-command-journal-v1').tables[0].rows[0].value.entries.find(([k])=>k==='fingerprint')[1].value='0'.repeat(64);
      const {privateBackupHash}=await import('/frontend-pilot/src/services/legacy-browser-storage.ts');const {sha256:_old,...payload}=bad;bad.sha256=await privateBackupHash(new TextEncoder().encode(JSON.stringify(payload)));
      await reject('journal corruption rejected even with recomputed outer checksum',()=>restoreFictionalIndexedDB(bad,{fictional:true,prefix:'kdl-fictional-restore-corrupt01-'}),'COMMAND_JOURNAL_FINGERPRINT');
      const duplicate=structuredClone(v2),saved=duplicate.databases.find(d=>d.name==='kdl-command-journal-v1');saved.tables[0].rows.push(structuredClone(saved.tables[0].rows[0]));const {sha256:_d,...dp}=duplicate;duplicate.sha256=await privateBackupHash(new TextEncoder().encode(JSON.stringify(dp)));
      await reject('duplicate journal identities rejected before any restore creation',()=>restoreFictionalIndexedDB(duplicate,{fictional:true,prefix:'kdl-fictional-restore-duplicate01-'}),'PRIVATE_BACKUP_JOURNAL_KEY');
      check('corrupt restore creates no destination databases',!(await indexedDB.databases()).some(d=>d.name.startsWith('kdl-fictional-restore-corrupt01-')));
      check('original source journal remains unchanged by private restore',canonicalCommand(beforeRows[0])===canonicalCommand((await journal.list(owner.actorId)).find(r=>r.id===beforeRows[0].id)));
      return {checks,owner,body:before};
    });
    report.checks.push(...first.checks);
    // Independent database, after legacy/v2 backup work: a legal close body
    // appears twice in the private identity (body plus its frozen baseline).
    const largeCloseHttp=[],onLargeCloseRequest=request=>{if(new URL(request.url()).pathname.startsWith('/api/'))largeCloseHttp.push(request.method()+' '+request.url());};
    page.on('request',onLargeCloseRequest);
    let largeClose;
    try { largeClose=await page.evaluate(async()=>{
      const {createCommandJournal,canonicalCommand}=await import('/frontend-pilot/src/services/command-journal.ts');
      const name='kdl-command-journal-large-close-compat',journal=createCommandJournal({name});
      const owner={actorId:'fictional-large-close',role:'admin',family:'fusion-close',resource:'class-large-fictional'};
      const sources=Array.from({length:5000},(_,i)=>({recordId:'record-'+String(i).padStart(6,'0')+'x'.repeat(100),eventId:'fe-'+i.toString(16).padStart(64,'0'),sourceRevision:1}));
      const request={slot:'class',operationId:'large-close-original-op',path:'/api/fusion/classes/class-large-fictional/close',method:'POST',
        policy:'query-only',classId:'class-large-fictional',body:{protocol:'kdl.fusion.v1',expectedSources:sources},baseline:{sources}};
      const originalBody=canonicalCommand(request.body),originalBaseline=canonicalCommand(request.baseline);
      const wireBytes=new TextEncoder().encode(JSON.stringify(request.body)).byteLength,identityBytes=new TextEncoder().encode(canonicalCommand({...owner,...request})).byteLength;
      if(wireBytes>=1600000||identityBytes<=2000000)throw Error('LARGE_CLOSE_COMPATIBILITY_FIXTURE_RANGE');
      await journal.withOwner(owner,()=>true,async log=>{
        let entry=await log.prepare(request);
        request.body.expectedSources[0].sourceRevision=999;
        const reread=(await createCommandJournal({name}).list(owner.actorId))[0];
        if(reread.operationId!=='large-close-original-op'||reread.revision!==0||reread.fingerprint!==entry.fingerprint
          ||canonicalCommand(reread.body)!==originalBody||canonicalCommand(reread.baseline)!==originalBaseline)throw Error('LARGE_CLOSE_NATIVE_READBACK_LOST');
        entry=await log.attempted(entry);await log.confirm(entry,{locallyVerified:true,httpDispatched:false});
      });
      const saved=(await createCommandJournal({name}).list(owner.actorId))[0];
      if(saved.operationId!=='large-close-original-op'||saved.status!=='confirmed'||saved.revision!==2
        ||saved.body.expectedSources[0].sourceRevision!==1||canonicalCommand(saved.body)!==originalBody||canonicalCommand(saved.baseline)!==originalBaseline)throw Error('LARGE_CLOSE_CONFIRMATION_LOST');
      return {name:'native IDB accepts a legal close request whose frozen body and baseline identity exceeds 2MB without HTTP',pass:true,
        database:name,sourceCount:sources.length,wireBytes,identityBytes,operationId:saved.operationId,status:saved.status,revision:saved.revision};
    }); } finally {page.off('request',onLargeCloseRequest);}
    assert.deepEqual(largeCloseHttp,[]);report.checks.push({...largeClose,httpRequests:largeCloseHttp.length});
    await page.reload();
    const recovered=await page.evaluate(async ({owner,body})=>{
      const {createCommandJournal,canonicalCommand}=await import('/frontend-pilot/src/services/command-journal.ts');const journal=createCommandJournal();
      const receipt=await(await fetch('/api/fixture/receipts')).json();const result=[];
      await journal.withOwner(owner,()=>true,async log=>{const entry=await log.find('create');if(entry.status!=='attempted'||canonicalCommand(entry.body)!==canonicalCommand(body))throw Error('RELOAD_IDENTITY_LOST');result.push({name:'actual page reload restores exact operation payload and original expected version',pass:true});
        if(receipt.posts!==1||receipt.receipts[0].operationId!==entry.operationId)throw Error('DUPLICATE_OR_MISSING_POST');await log.confirm(entry,{operationId:entry.operationId});result.push({name:'server committed then returned malformed JSON; reload reconciles without another POST',pass:true});
        if(await log.find('create'))throw Error('ACTIVE_SLOT_NOT_RELEASED');const rows=await log.list();if(!rows.some(r=>r.id===entry.id&&r.status==='confirmed'))throw Error('TOMBSTONE_LOST');result.push({name:'confirmed receipt remains as immutable tombstone while active slot releases',pass:true});});
      return result;
    },first);report.checks.push(...recovered);
    await page.evaluate(async owner=>{const {createCommandJournal}=await import('/frontend-pilot/src/services/command-journal.ts');globalThis.__held=false;globalThis.__heldTask=createCommandJournal().withOwner(owner,()=>true,async()=>{globalThis.__held=true;await new Promise(yes=>globalThis.__release= yes);});},first.owner);
    await page.waitForFunction(()=>globalThis.__held);
    const other=await context.newPage();await other.goto(origin);
    const conflict=await other.evaluate(async owner=>{const {createCommandJournal}=await import('/frontend-pilot/src/services/command-journal.ts');try{await createCommandJournal().withOwner(owner,()=>true,async()=>{throw Error('SECOND_OWNER_EXECUTED');});return false;}catch(e){return e.code==='COMMAND_OWNED';}},first.owner);
    assert.equal(conflict,true);report.checks.push({name:'two actual tabs cannot own the same dispatch concurrently',pass:true});
    await page.evaluate(async()=>{globalThis.__release();await globalThis.__heldTask;});await other.close();
    assert.equal(posts,1);assert.deepEqual(report.errors,[]);assert.deepEqual(report.external,[]);
    for(const [p,s]of sources)assert.equal(sha(await readFile(resolve(root,p))),sha(s),'SOURCE_CHANGED_DURING_CHECK:'+p);
    report.completed=true;
  } catch(e){report.error=e.message;report.serverPosts=posts;report.serverReceipts=[...receipts.values()];await page.screenshot({path:resolve(folder,'failure.png')}).catch(()=>{});throw e;}
  finally{await writeFile(resolve(folder,'report.json'),JSON.stringify(report,null,2));t.diagnostic(folder);}
});
