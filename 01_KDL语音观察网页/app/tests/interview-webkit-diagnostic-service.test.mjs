import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve, join } from 'node:path';
import { mkdir, writeFile, readFile, readdir, mkdtemp } from 'node:fs/promises';
import { randomUUID, createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { build } from 'vite';
import vue from '@vitejs/plugin-vue';
import { openOnlineClassroomStore } from '../backend/m028-online-store.mjs';
import { openInterviewStore } from '../backend/core/interview-store.mjs';
import { dispatchInterviewRequest } from '../backend/core/interview-api.mjs';
import { openMembers, changeMember } from '../backend/m025-members.mjs';

const minimumRecordingMs = Number(process.env.WEBKIT_DIAGNOSTIC_RECORDING_MS || 16000);
const bridgeHttp = process.env.WEBKIT_DIAGNOSTIC_HTTP_BRIDGE === '1';
const bridgeBlobBytes = bridgeHttp && process.env.WEBKIT_DIAGNOSTIC_BRIDGE_BLOB_BYTES === '1';
const profileOnly = process.env.WEBKIT_DIAGNOSTIC_PROFILE_ONLY === '1';
const addTiming = (groups, key, ms) => { const row = groups[key] ??= { count: 0, totalMs: 0, maxMs: 0 }; row.count++; row.totalMs += ms; row.maxMs = Math.max(row.maxMs, ms); };
test('Windows WebKit service with synthetic AV drives real IndexedDB, sync and SQLite concurrently', { timeout: minimumRecordingMs + 90000 }, async t => {
  const evidence = resolve('evidence/interview-deep-20261024/webkit-service-' + new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(evidence, { recursive: true });
  const output = join(evidence, 'built'), report = { scope: 'WEBKIT_REAL_IDB_SYNTHETIC_AV_AND_FAKE_PROVIDER_ONLY', checks: [], external: [], errors: [], requests: [], networkTimings: [], serverTimings: {}, providerTimings: {}, opened: 0, sent: 0, finished: 0 };
  report.minimumRecordingMs = minimumRecordingMs;
  report.transport = bridgeBlobBytes ? 'REAL_LOCALHOST_HTTP_VIA_TEST_BRIDGE_EXACT_BLOB_BYTES' : bridgeHttp ? 'REAL_LOCALHOST_JSON_VIA_PLAYWRIGHT_BRIDGE_NATIVE_AUDIO_PUT' : 'NATIVE_WEBKIT_HTTP';
  report.sourceDigests = {};
  for (const file of ['frontend-pilot/src/services/interview-repository.ts', 'frontend-pilot/src/services/interview-iflytek.ts', 'frontend-pilot/src/services/interview-recorder.ts', 'frontend-pilot/src/services/interview-sync.ts', 'frontend-pilot/src/local-interview.ts', 'tests/fixtures/interview-speech-browser.ts', 'tests/interview-webkit-diagnostic-service.test.mjs', 'backend/core/interview-api.mjs', 'backend/core/interview-store.mjs', 'backend/core/interview-speech.mjs'])
    report.sourceDigests[file] = createHash('sha256').update(await readFile(file)).digest('hex');
  const timingPlugin = { name: 'interview-diagnostic-spans', enforce: 'pre', transform(source, id) {
    if (!profileOnly || !id.replaceAll('\\', '/').endsWith('/services/interview-sync.ts')) return;
    const marker = "const enqueue = <T>(id: string, action: () => Promise<T>): Promise<T> => { const next = queue.then(() => withSyncOwner(JSON.stringify(['interviews', classId, memberId, id]), { locks }, active, action)); queue = next.catch(() => {}); return next; };";
    if (!source.includes(marker)) throw Error('Diagnostic queue marker changed');
    return source.replace(marker, "const enqueue = <T>(id: string, action: () => Promise<T>): Promise<T> => { const queuedAt = performance.now(); const invoke = async () => { const started = performance.now(); try { return await action(); } finally { (globalThis as any).__interviewDiag?.('syncQueueWork', 'all', performance.now() - started); } }; const next = queue.then(() => { (globalThis as any).__interviewDiag?.('syncQueueWait', 'all', performance.now() - queuedAt); return withSyncOwner(JSON.stringify(['interviews', classId, memberId, id]), { locks }, active, invoke); }); queue = next.catch(() => {}); return next; };")
      .replace('active(); const controller = new AbortController(); requests.add(controller);', 'const diagnosticStarted = performance.now(); active(); const controller = new AbortController(); requests.add(controller);')
      .replace('finally { requests.delete(controller); }', "finally { requests.delete(controller); (globalThis as any).__interviewDiag?.('httpTransport', method + ':' + String((body as any)?.action ?? path.split('?')[0]), performance.now() - diagnosticStarted); }");
  } };
  await build({ configFile: false, plugins: [timingPlugin, vue()], logLevel: 'warn', build: { outDir: output, emptyOutDir: false, minify: false, cssCodeSplit: false,
    rollupOptions: { input: resolve('tests/fixtures/interview-speech-browser.ts'), output: { entryFileNames: 'entry.js', assetFileNames: '[name][extname]' } } } });
  const directory = await mkdtemp(join(evidence, 'state-'));
  for (const actor of ['admin', 'alice']) changeMember(directory, 'create', actor);
  const online = openOnlineClassroomStore({ directory, members: openMembers(directory) }); online.initializeAdmin('admin');
  const command = (actor, command, payload) => online.execute(actor, { operationId: randomUUID(), expectedRevision: online.workspace(actor).revision, command, payload }).result;
  const roster = command('admin', 'saveRoster', { schoolName: '虚构学校', className: '虚构班', students: [{ name: '虚构甲', number: 1 }] });
  const classroom = command('admin', 'createClass', { title: '虚构实时访谈', rosterId: roster.id, studentIds: roster.students.map(row => row.id), indicatorIds: ['U001'], visibility: 'public', plannedStartAt: new Date().toISOString(), plannedEndAt: new Date(Date.now() + 3600000).toISOString() });
  command('alice', 'joinClass', { classId: classroom.id }); command('alice', 'claimStudents', { classId: classroom.id, studentIds: classroom.students.map(row => row.id) });
  command('alice', 'observationAction', { classId: classroom.id, action: 'start', localSessionId: 'local-live' });
  let captureId;
  const provider = { authorization: { id: 'browser-fictional-only', approvalRef: 'automated-fictional-fixture', expiresAt: '2027-01-01T00:00:00Z' }, limits: { audioMs: minimumRecordingMs + 120000, voiceprintRequests: 0 }, matchThreshold: .8, matchMargin: .1,
    realtime: { available: true, async openStream(input) {
      report.opened++; let cursor = input.offsetMs, count = 0;
      return { async sendPcm(pcm) { const started = performance.now(); report.sent++; const startMs = cursor; cursor += Math.round(pcm.length / 32); count++;
        await input.onEvent({ type: 'transcript', final: true, revision: false, segmentId: String(count), turns: [{ text: '虚构实时原话 ' + report.sent, speakerKey: input.connectionId + ':role:1', startMs, endMs: cursor }] }); addTiming(report.providerTimings, 'sendPcmWithEvent', performance.now() - started); },
        async finish() { report.finished++; }, close() {} };
    } }, isv: { available: false } };
  const interviews = openInterviewStore({ directory, onlineClassrooms: online, speechProvider: provider, executionRole: 'enqueue-only' });
  const assets = new Map();
  async function files(path, prefix = '') { for (const entry of await readdir(path, { withFileTypes: true })) { if (entry.isDirectory()) await files(join(path, entry.name), prefix + entry.name + '/'); else assets.set('/' + prefix + entry.name, { bytes: await readFile(join(path, entry.name)), type: entry.name.endsWith('.css') ? 'text/css' : 'text/javascript' }); } }
  await files(output);
  assets.set('/', { bytes: Buffer.from('<!doctype html><meta charset="UTF-8"><title>Fictional realtime interview</title><link rel="stylesheet" href="/style.css"><div id="app"></div><script type="module" src="/entry.js"></script>'), type: 'text/html' });
  assets.set('/fixture-config.json', { bytes: Buffer.from(JSON.stringify({ classId: classroom.id, students: classroom.students })), type: 'application/json' });
  const server = createServer(async (req, res) => { try {
    if (req.url === '/fixture-capture') {
      if (captureId) command('alice', 'finishCapture', { classId: classroom.id, captureId, deviceId: 'phone-live' });
      captureId = 'capture-' + randomUUID(); command('alice', 'beginCapture', { classId: classroom.id, captureId, deviceId: 'phone-live', studentIds: classroom.students.map(row => row.id) });
      const body = Buffer.from(JSON.stringify({ captureId })); res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': body.length }); return res.end(body);
    }
    if (!req.url.startsWith('/api/')) { const asset = assets.get(req.url), body = asset?.bytes ?? Buffer.from('missing'); res.writeHead(asset ? 200 : 404, { 'Content-Type': asset?.type ?? 'text/plain', 'Content-Length': body.length }); return res.end(body); }
    const chunks = []; for await (const part of req) chunks.push(part); const bytes = Buffer.concat(chunks);
    const input = req.method === 'POST' ? JSON.parse(bytes.toString()) : undefined;
    report.requests.push({ path: req.url, method: req.method, action: input?.action, operationId: input?.operationId, byteLength: bytes.length, mimeType: req.headers['content-type'] });
    if (!req.url.startsWith('/api/online/interviews')) throw Error('Legacy or unexpected API request: ' + req.url);
    const dispatchStarted = performance.now(); const value = await dispatchInterviewRequest(interviews, { target: req.url, method: req.method, actor: 'alice', input, bytes, contentType: req.headers['content-type'] });
    addTiming(report.serverTimings, req.method + ':' + (input?.action ?? req.url.split('?')[0]), performance.now() - dispatchStarted);
    if (value.binary) { res.writeHead(200, { 'Content-Type': value.contentType, 'Content-Length': value.bytes.length }); res.end(value.bytes); }
    else { const body = Buffer.from(JSON.stringify(value)); res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': body.length }); res.end(body); }
  } catch (error) { report.errors.push('server: ' + (error.code ?? error.message)); const body = Buffer.from(JSON.stringify({ error: { code: error.code, message: error.message } })); res.writeHead(error.status || 500, { 'Content-Type': 'application/json', 'Content-Length': body.length }); res.end(body); } });
  await new Promise(done => server.listen(0, '127.0.0.1', done)); t.after(async () => { await new Promise(done => server.close(done)); interviews.close(); online.close(); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const require = createRequire(import.meta.url), { webkit } = require(resolve(process.env.KDL_TEST_MODULES || 'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules', 'playwright'));
  const persistent = process.env.WEBKIT_DIAGNOSTIC_PERSISTENT === '1'; report.context = persistent ? 'persistent' : 'ephemeral';
  const launch = { executablePath: 'C:/Users/30878/AppData/Local/ms-playwright/webkit-2336/Playwright.exe', headless: true };
  const contextOptions = { permissions: ['microphone'], serviceWorkers: 'block', viewport: { width: 390, height: 844 } };
  const browser = persistent ? null : await webkit.launch(launch);
  const context = persistent ? await webkit.launchPersistentContext(process.env.WEBKIT_DIAGNOSTIC_PROFILE || join(evidence, 'persistent-profile'), { ...launch, ...contextOptions }) : await browser.newContext(contextOptions);
  t.after(() => persistent ? context.close() : browser.close());
  const page = await context.newPage();
  await page.addInitScript(withTiming => {
    // This Windows WebKit build has no AV APIs. Synthetic AV events exercise
    // the real product service, Blob/structuredClone/IndexedDB and sync code.
    class Track extends EventTarget { kind='audio'; readyState='live'; stop() { this.readyState='ended'; } }
    Object.defineProperty(navigator,'mediaDevices',{value:{async getUserMedia(){const track=new Track();return {getTracks:()=>[track],getAudioTracks:()=>[track]};}}});
    class Recorder extends EventTarget {
      static isTypeSupported(type){return type==='audio/webm;codecs=opus';}
      state='inactive';mimeType='audio/webm;codecs=opus';sequence=0;
      constructor(stream,options){super();this.stream=stream;this.mimeType=options?.mimeType??this.mimeType;}
      emitData(){const data=new Uint8Array(4096).fill(++this.sequence);const event=new Event('dataavailable');event.data=new Blob([data],{type:this.mimeType});event.timecode=performance.now();this.dispatchEvent(event);}
      start(period){window.interviewRecorderStartedAt??=performance.now();this.state='recording';queueMicrotask(()=>this.dispatchEvent(new Event('start')));this.timer=setInterval(()=>this.emitData(),period);}
      stop(){clearInterval(this.timer);this.emitData();this.state='inactive';queueMicrotask(()=>this.dispatchEvent(new Event('stop')));}
      requestData(){this.emitData();}
    }
    class Node {connect(){return this;}disconnect(){}}
    class Context {
      sampleRate=48000;state='running';destination=new Node();audioWorklet={async addModule(){}};processors=[];
      createMediaStreamSource(){return new Node();}createGain(){return Object.assign(new Node(),{gain:{value:0}});}
      createBiquadFilter(){return Object.assign(new Node(),{frequency:{value:0},Q:{value:0}});}
      async resume(){}async close(){for(const p of this.processors)p.disconnect();this.state='closed';}
    }
    class Worklet extends Node {
      constructor(context){super();context.processors.push(this);this.startedAt=performance.now();this.frames=0;this.port={onmessage:null,postMessage:message=>{if(message.type==='finish'){clearInterval(this.timer);this.emitSamples();queueMicrotask(()=>this.port.onmessage?.({data:{type:'finished'}}));}},close(){}};this.timer=setInterval(()=>this.emitSamples(),100);}
      emitSamples(){const frames=Math.floor((performance.now()-this.startedAt)*48),count=frames-this.frames;if(count<=0)return;this.frames=frames;window.interviewSyntheticFrames=(window.interviewSyntheticFrames??0)+count;this.port.onmessage?.({data:{type:'samples',samples:new Float32Array(count).fill(.1),sampleRate:48000}});}
      disconnect(){clearInterval(this.timer);}
    }
    Object.assign(window,{MediaRecorder:Recorder,AudioContext:Context,AudioWorkletNode:Worklet,BlobEvent:class extends Event{constructor(type,options){super(type);Object.assign(this,options);}}});
    window.interviewNativeErrors=[];window.interviewNativeOperations=[];window.interviewBlobErrors=[];window.interviewBlobReadStats={};
    window.interviewPerformance={};
    const timing=(group,key,ms)=>{const groups=window.interviewPerformance[group]??={},row=groups[key]??={count:0,totalMs:0,maxMs:0,over50:0,over100:0,over500:0};row.count++;row.totalMs+=ms;row.maxMs=Math.max(row.maxMs,ms);row.over50+=Number(ms>50);row.over100+=Number(ms>100);row.over500+=Number(ms>500);};
    window.__interviewDiag=timing;
    const transactions=new WeakMap(),rawTransaction=IDBDatabase.prototype.transaction;
    if(withTiming) IDBDatabase.prototype.transaction=function(...args){const started=performance.now(),tx=rawTransaction.apply(this,args),key=[...tx.objectStoreNames].sort().join('+')+':'+tx.mode,state={started,key,lastRequestAt:started};transactions.set(tx,state);timing('idbTransactionCreate',key,performance.now()-started);for(const result of ['complete','abort'])tx.addEventListener(result,()=>{const now=performance.now();timing('idbTransaction',key+':'+result,now-started);timing('idbCommitTail',key+':'+result,now-state.lastRequestAt);});return tx;};
    const trackRequest=(request,started,synchronousMs,operation,table,tx)=>{if(!withTiming)return;const key=table+':'+operation;timing('idbRequestSynchronous',key,synchronousMs);for(const outcome of ['success','error'])request.addEventListener(outcome,()=>{const now=performance.now(),state=transactions.get(tx);if(state)state.lastRequestAt=now;timing('idbRequest',key+':'+outcome,now-started);});};
    const rawKeys=IDBIndex.prototype.getAllKeys;
    if(withTiming) IDBIndex.prototype.getAllKeys=function(...args){const started=performance.now(),request=rawKeys.apply(this,args);trackRequest(request,started,performance.now()-started,'index.getAllKeys',this.objectStore.name,this.objectStore.transaction);return request;};
    if(withTiming&&navigator.locks){const rawLock=navigator.locks.request;navigator.locks.request=function(...args){const callback=args.at(-1);if(typeof callback!=='function')return rawLock.apply(this,args);const started=performance.now(),key=String(args[0]);args[args.length-1]=lock=>{timing('webLockWait',key,performance.now()-started);const acquired=performance.now();let result;try{result=callback(lock);}catch(error){timing('webLockHeld',key,performance.now()-acquired);throw error;}return Promise.resolve(result).finally(()=>timing('webLockHeld',key,performance.now()-acquired));};return rawLock.apply(this,args);};}
    const origins=new WeakMap();
    const elapsed=()=>window.interviewRecorderStartedAt===undefined?null:Math.round(performance.now()-window.interviewRecorderStartedAt);
    const tagRead=(value,store)=>{if(!value||typeof value!=='object')return;for(const piece of value.iflytekSpeech?.pieces??[])if(piece.audio instanceof Blob)origins.set(piece.audio,{source:'idb-get',store,revision:value.revision,sequence:piece.sequence,readAt:elapsed()});if(value.blob instanceof Blob)origins.set(value.blob,{source:'idb-get',store,sequence:value.sequence,readAt:elapsed()});};
    const rawGet=IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get=function(...args){const started=performance.now(),request=rawGet.apply(this,args);trackRequest(request,started,performance.now()-started,'get',this.name,this.transaction);request.addEventListener('success',()=>tagRead(request.result,this.name));return request;};
    const rawClone=window.structuredClone;
    window.structuredClone=function(value,...args){const result=rawClone(value,...args);for(let i=0;i<(value?.iflytekSpeech?.pieces??[]).length;i++){const original=value.iflytekSpeech.pieces[i]?.audio,copy=result.iflytekSpeech.pieces[i]?.audio;if(original instanceof Blob&&copy instanceof Blob)origins.set(copy,{...(origins.get(original)??{source:'memory'}),cloned:true});}return result;};
    const rawArrayBuffer=Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer=function(){const started=performance.now(),origin=origins.get(this)??{source:'memory'},key=[this.type,origin.source,origin.store].join('|');return rawArrayBuffer.call(this).then(value=>{const duration=performance.now()-started,stats=window.interviewBlobReadStats[key]??={calls:0,totalMs:0,maxMs:0,totalBytes:0};stats.calls++;stats.totalMs+=duration;stats.maxMs=Math.max(stats.maxMs,duration);stats.totalBytes+=this.size;return value;}).catch(error=>{window.interviewBlobErrors.push({at:performance.now(),elapsedMs:elapsed(),origin,name:error.name,message:error.message,bytes:this.size,type:this.type,stack:error.stack});throw error;});};
    const originalPut=IDBObjectStore.prototype.put, originalAdd=IDBObjectStore.prototype.add;
    for(const [name,original] of [['put',originalPut],['add',originalAdd]])IDBObjectStore.prototype[name]=function(...args){
      try{const value=args[0], info={at:performance.now(),elapsedMs:elapsed(),operation:name,store:this.name,revision:value?.revision,chunks:value?.chunkCount,pcm:value?.iflytekSpeech?.pieces?.map(p=>({sequence:p.sequence,state:p.state,bytes:p.audio?.size,origin:origins.get(p.audio)??{source:'memory'}})),operations:Object.values(value?.onlineSync?.operations??{}).map(o=>({action:o.action,done:o.done}))};const request=original.apply(this,args);trackRequest(request,info.at,performance.now()-info.at,name,this.name,this.transaction);request.addEventListener('success',()=>window.interviewNativeOperations.push({...info,ok:true,latencyMs:performance.now()-info.at}));request.addEventListener('error',()=>window.interviewNativeErrors.push({...info,name:request.error?.name,message:request.error?.message}));return request;}
      catch(error){window.interviewNativeErrors.push({operation:name,store:this.name,name:error.name,message:error.message});throw error;}
    };
  }, profileOnly);
  await page.addInitScript(() => {
    // Keep the real encoder bytes, but use the legal spaced codec syntax that
    // previously failed at the production API's chunk registration boundary.
    const add = MediaRecorder.prototype.addEventListener, remove = MediaRecorder.prototype.removeEventListener, listeners = new WeakMap();
    MediaRecorder.prototype.addEventListener = function (type, listener, options) {
      if (type !== 'dataavailable' || !listener) return add.call(this, type, listener, options);
      const wrapper = event => {
        const forwarded = new BlobEvent('dataavailable', { data: new Blob([event.data], { type: event.data.type.replace(';codecs=', '; codecs=') }), timecode: event.timecode });
        if (typeof listener === 'function') listener.call(this, forwarded); else listener.handleEvent(forwarded);
      };
      listeners.set(listener, wrapper); return add.call(this, type, wrapper, options);
    };
    MediaRecorder.prototype.removeEventListener = function (type, listener, options) { return remove.call(this, type, type === 'dataavailable' && listeners.get(listener) || listener, options); };
  });
  if (bridgeBlobBytes) await page.addInitScript(() => {
    // Only the diagnostic HTTP adapter changes representation. Product storage,
    // hashing and transport still supply the original Blob; identical bytes go
    // through Playwright interception to the real server's hash validation.
    const originalFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => originalFetch(input, init?.body instanceof Blob ? { ...init, body: await init.body.arrayBuffer() } : init);
  });
  page.on('pageerror', error => report.errors.push(error.message));
  page.on('requestfinished', request => { const url = new URL(request.url()); if (url.origin === origin && url.pathname.startsWith('/api/')) { let action; try { action = request.postDataJSON()?.action; } catch {} report.networkTimings.push({ path: url.pathname, method: request.method(), action, ...request.timing() }); } });
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin) { report.external.push(request.url()); return route.abort(); }
    // WebKit's request interception omits Blob upload bodies. Keep original
    // audio PUTs on native HTTP; bridge JSON to avoid its persistent-context delay.
    const nativeAudio = !bridgeBlobBytes && request.method() === 'PUT' && url.pathname === '/api/online/interviews/audio';
    return bridgeHttp && !nativeAudio ? route.fulfill({ response: await route.fetch({ maxRedirects: 0 }) }) : route.continue();
  });
  const check = (name, actual, expected) => { assert.deepEqual(actual, expected, name); report.checks.push(name); };
  try {
    await page.goto(origin); await page.waitForFunction(() => !!window.interviewSpeechFixture);
    await page.evaluate(() => window.interviewSpeechFixture.start());
    const minimumChunks = Math.max(8, Math.ceil(minimumRecordingMs / 2000));
    await page.waitForFunction(count => { const capture = window.interviewSpeechFixture.snapshot().capture; return capture.savedChunkCount >= count || capture.phase === 'save_failed'; }, minimumChunks, { timeout: minimumRecordingMs + 20000, polling: 200 });
    check('continuous capture reaches ' + minimumChunks + ' durable original chunks', (await page.evaluate(count => { const value = window.interviewSpeechFixture.snapshot(); return value.capture.phase === 'recording' && value.capture.savedChunkCount >= count; }, minimumChunks)), true);
    await page.waitForFunction(() => window.interviewSpeechFixture.snapshot().session?.document.turns.length > 0 || window.interviewSpeechFixture.snapshot().capture.phase === 'save_failed'); check('native recorder remains healthy while awaiting first text', (await page.evaluate(() => window.interviewSpeechFixture.snapshot().capture.phase)), 'recording');
    const live = await page.evaluate(() => window.interviewSpeechFixture.snapshot());
    report.liveMetrics = { durationMs: live.capture.durationMs, savedChunkCount: live.capture.savedChunkCount, pendingOriginals: live.capture.pendingCount, pendingPcm: live.capture.liveTranscription.pendingCount, sentPcm: report.sent, savedFirstTexts: live.session.document.turns.length };
    report.liveMetrics.syntheticSourceMs = await page.evaluate(() => (window.interviewSyntheticFrames ?? 0) / 48);
    report.liveDiagnostics = await page.evaluate(() => ({ nativeErrors: window.interviewNativeErrors, blobErrors: window.interviewBlobErrors, blobReadStats: window.interviewBlobReadStats }));
    if (profileOnly) { report.status = 'DIAGNOSTIC_ONLY'; return; }
    if (minimumRecordingMs >= 120000) {
      check('instant fake provider keeps PCM backlog within four pieces', live.capture.liveTranscription.pendingCount <= 4, true);
      check('native original backlog stays within two pieces', live.capture.pendingCount <= 2, true);
      check('PCM provider receives at least duration minus four pieces', report.sent >= Math.floor(minimumRecordingMs / 2000) - 4, true);
    }
    check('normal writes never flash recovery controls', live.recoveryControlAppearances, 0);
    check('normal live transcription moves from prepared to listening', live.liveNotices, ['转写已准备，等待原音保存', '实时转写中']);
    check('new owner selected in actual local service', live.session.transcriptionProvider, 'iflytek');
    check('single microphone source remains recording with first text visible', [live.micRequests, live.capture.phase], [1, 'recording']);
    check('no legacy task journal', live.session.liveTranscription, undefined);
    check('spaced native MIME is preserved by local and remote records', [live.session.segments[0].mimeType, interviews.interview('alice', classroom.id, live.session.id).chunks[0].mimeType], ['audio/webm; codecs=opus', 'audio/webm; codecs=opus']);
    check('saved first text rendered in real transcript component', await page.getByTestId('interview-live-transcript').locator('article p').first().textContent(), live.session.document.turns[0].firstFinal.text);
    await page.screenshot({ path: join(evidence, 'realtime-transcript.png') });
    await page.evaluate(() => window.interviewSpeechFixture.pause());
    const paused = await page.evaluate(() => window.interviewSpeechFixture.snapshot());
    check('pause flushes PCM and closes original stream', [paused.capture.phase, paused.session.iflytekSpeech.streams[0].state], ['paused', 'completed']);
    check('every PCM append has acknowledged native source', paused.session.iflytekSpeech.pieces.every(row => row.state === 'sent' && row.chunkIds.length), true);
    await page.evaluate(() => window.interviewSpeechFixture.resume());
    await page.waitForFunction(() => { const journal = window.interviewSpeechFixture.snapshot().session?.iflytekSpeech; if (journal?.streams.length !== 2) return false; const streamId = journal.streams[1].id; return journal.pieces.some(piece => piece.streamId === streamId && piece.state === 'sent'); }, undefined, { polling: 200 });
    await page.evaluate(() => window.interviewSpeechFixture.stop());
    const stopped = await page.evaluate(() => window.interviewSpeechFixture.snapshot());
    check('resume creates exactly a second original segment and provider stream', [stopped.session.segments.length, report.opened], [2, 2]);
    check('both original streams close after tail save', [stopped.capture.phase, report.finished], ['stopped', 2]);
    check('server role label never becomes a guessed human identity', stopped.session.document.turns.every(row => row.identity === null), true);
    const backup = await page.evaluate(() => window.interviewSpeechFixture.backup());
    check('private backup keeps original database version', backup.version, 1); check('PCM survives IndexedDB backup byte-for-byte', backup.hashes, backup.expected);
    const exported = await page.evaluate(() => window.interviewSpeechFixture.exported());
    check('export explicitly references every PCM WAV', exported.session.iflytekSpeech.pieces.every(row => row.audio.path?.endsWith('.wav')), true);
    report.recordingDiagnostics = await page.evaluate(() => ({ startedAt: window.interviewRecorderStartedAt, nativeErrors: window.interviewNativeErrors, nativeOperations: window.interviewNativeOperations, blobErrors: window.interviewBlobErrors, blobReadStats: window.interviewBlobReadStats }));
    check('recording native IndexedDB writes have no errors', report.recordingDiagnostics.nativeErrors, []);
    check('recording native Blob reads have no errors', report.recordingDiagnostics.blobErrors, []);
    const before = [report.opened, report.sent, report.finished];
    await page.evaluate(() => window.interviewSpeechFixture.close()); await page.reload(); await page.waitForFunction(() => !!window.interviewSpeechFixture);
    const restored = await page.evaluate(() => window.interviewSpeechFixture.recover());
    check('reload recovery does not open microphone or repeat cloud audio', [restored.micRequests, report.opened, report.sent, report.finished], [0, ...before]);
    check('reload retains immutable first text', restored.session.document.turns.map(row => row.firstFinal), stopped.session.document.turns.map(row => row.firstFinal));
    await page.evaluate(() => window.interviewSpeechFixture.showSaveFailure());
    check('actual save failure still exposes both recovery actions', [await page.getByTestId('interview-retry-save').isVisible(), await page.getByTestId('interview-export-pending').isVisible()], [true, true]);
    check('all requests remain same origin', report.external, []); check('browser/server errors', report.errors, []);
    check('every synthetic original reaches server with all 4096 bytes', report.requests.filter(row => row.method === 'PUT').every(row => row.byteLength === 4096), true);
    check('native IndexedDB writes have no errors', await page.evaluate(() => window.interviewNativeErrors), []);
    check('native Blob reads have no errors', await page.evaluate(() => window.interviewBlobErrors), []);
    await page.evaluate(() => window.interviewSpeechFixture.close()); report.status = 'PASSED';
  } finally { if (report.status !== 'PASSED') report.lastSnapshot = await page.evaluate(() => window.interviewSpeechFixture?.snapshot()).catch(String); report.recordingStartedAt = await page.evaluate(() => window.interviewRecorderStartedAt).catch(String); report.nativeErrors = await page.evaluate(() => window.interviewNativeErrors).catch(String); report.nativeOperations = await page.evaluate(() => window.interviewNativeOperations).catch(String); report.blobErrors = await page.evaluate(() => window.interviewBlobErrors).catch(String); report.blobReadStats = await page.evaluate(() => window.interviewBlobReadStats).catch(String); report.performance = await page.evaluate(() => window.interviewPerformance).catch(String); await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2)); }
});
