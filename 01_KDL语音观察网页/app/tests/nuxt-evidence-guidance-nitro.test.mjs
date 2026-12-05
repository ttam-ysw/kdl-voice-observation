import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { readFile, writeFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createTeamServer } from '../backend/m025-server.mjs';
import { openMembers, changeMember } from '../backend/m025-members.mjs';
import { openOnlineClassroomStore } from '../backend/m028-online-store.mjs';
import { openSharedMaterialStore } from '../backend/m028-shared-store.mjs';
import { openInterviewStore } from '../backend/m028-interview-store.mjs';
import { openEvidenceStore } from '../backend/m028-evidence-store.mjs';
import { openClassroomGuidanceStore } from '../backend/m028-guidance-store.mjs';
import { openEvidenceStore as openCoreEvidenceStore } from '../backend/core/evidence-store.mjs';
import { openClassroomGuidanceStore as openCoreGuidanceStore } from '../backend/core/guidance-store.mjs';
import { openExistingAnalysisBudget } from '../backend/m028-existing-budget.mjs';
import { createSharedDeepSeekClassifier } from '../backend/m028-deepseek-classifier.mjs';
import { createDeepSeekAdvisor } from '../backend/m028-deepseek-advisor.mjs';
import { loadClassroomNitro } from '../backend/nitro/load-classroom-nitro.mjs';
import { asrConfiguration } from '../config/asr.mjs';
import { appRoot } from '../scripts/files.mjs';
import { rehearsalCertificate } from '../scripts/m023-certificate.mjs';
import { makeSourceRef } from '../fusion/online-evidence.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const caps = ['classroom', 'shared-materials', 'interviews', 'evidence', 'guidance', 'asr', 'tgmd'];
const text = '😀虚构学生主动与同伴合作完成练习。';
let artifact, certificate;
before(async () => {
  artifact = await loadClassroomNitro(); assert.deepEqual(artifact.capabilities, caps);
  assert.equal(openEvidenceStore, openCoreEvidenceStore); assert.equal(openClassroomGuidanceStore, openCoreGuidanceStore);
  if (process.env.KDL_M023_CERT_CONFIG) certificate = await rehearsalCertificate();
  else {
    assert.equal(process.platform, 'win32', 'Supply isolated KDL_M023_CERT_CONFIG outside Windows.');
    const output = execFileSync(process.env.KDL_TEST_POWERSHELL || 'pwsh.exe', ['-NoProfile', '-File', resolve(appRoot, 'scripts/prepare-m023-certificate.ps1')],
      { encoding: 'utf8', windowsHide: true, timeout: 30000 }); certificate = await rehearsalCertificate(JSON.parse(output.trim()).configPath);
  }
});
function call(runtime, target, { method = 'GET', body, bytes, type, cookie, csrf, headers = {}, loseResponse = false } = {}) {
  const data = bytes ?? (body === undefined ? undefined : Buffer.from(JSON.stringify(body)));
  return new Promise((done, reject) => {
    const request = https.request(runtime.origin + target, { method, ca: certificate.ca, servername: 'localhost', agent: false,
      headers: { origin: runtime.origin, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1', ...(cookie ? { cookie } : {}),
        ...(csrf ? { 'x-csrf-token': csrf } : {}), ...(data ? { 'content-type': type ?? 'application/json', 'content-length': data.length } : {}), ...headers } }, response => {
      if (loseResponse) { request.destroy(Error('FICTIONAL_RESPONSE_LOST_AFTER_COMMIT')); return; }
      const chunks = []; response.on('data', chunk => chunks.push(chunk)); response.on('error', reject); response.on('end', () => {
        const bytes = Buffer.concat(chunks); let value; try { value = JSON.parse(bytes.toString('utf8')); } catch {}
        done({ status: response.statusCode, headers: response.headers, bytes, value }); });
    }); request.on('error', reject); request.setTimeout(7000, () => request.destroy(Error('FICTIONAL_DERIVED_TIMEOUT'))); request.end(data);
  });
}
async function until(check) { for (let i = 0; i < 200; i++) { if (check()) return; await new Promise(done => setTimeout(done, 5)); } assert.fail('Fictional derived worker did not settle.'); }
function image(directory, name) { const db = new DatabaseSync(join(directory, name), { readOnly: true }); try {
  const names = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(row => row.name);
  return { schema: db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name').all(),
    rows: Object.fromEntries(names.map(table => [table, db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()])) };
} finally { db.close(); } }

async function fixture(t, { label = 'A', capabilities = caps, evidenceFactory = openEvidenceStore, guidanceFactory = openClassroomGuidanceStore } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'kdl-nitro-derived-'));
  const credentials = Object.fromEntries(['admin', 'alice', 'bob', 'outsider'].map(actor => [actor, changeMember(directory, 'create', actor)]));
  const members = openMembers(directory), clock = { value: Date.parse('2026-10-17T02:00:00Z') }, now = () => clock.value;
  const budgetPath = join(directory, 'fictional-existing-allowance.sqlite'), authorizationPath = join(directory, 'fictional-authorization.json'), activationPath = join(directory, 'fictional-activation.json');
  const approvalRef = 'fictional-nitro-derived';
  const authorization = JSON.stringify({ schema: 'kdl.fusion.live-authorization.v1', authorized: true, dataClass: 'fictional', approvalRef,
    maxCalls: 80, maxUsd: 5, notBefore: (now() - 20000) / 1000, expiresAt: (now() - 10000) / 1000 });
  await writeFile(authorizationPath, authorization); await writeFile(activationPath, JSON.stringify({ schema: 'kdl.m028.analysis-activation.v2', authorized: true, approvalRef,
    authorizationSha256: hash(authorization), databasePath: budgetPath, notBefore: now() - 1000, expiresAt: now() + 3600000,
    provider: 'deepseek', model: 'deepseek-flash', scope: 'online-analysis', tasks: ['shared_evidence_classification', 'classroom_guidance', 'interview_followup'] }));
  const ledger = new DatabaseSync(budgetPath); ledger.exec(`CREATE TABLE fusion_live_calls(approval_ref TEXT NOT NULL,event_id TEXT NOT NULL,provider TEXT NOT NULL,
    request_hash TEXT NOT NULL,reserved_usd REAL NOT NULL,status TEXT NOT NULL,result BLOB,created_at INTEGER NOT NULL,PRIMARY KEY(approval_ref,event_id,provider));`); ledger.close();
  const budget = openExistingAnalysisBudget({ databasePath: budgetPath, authorizationPath, activationPath, expectedApprovalRef: approvalRef, now });
  const calls = [], stacks = [], requests = [], pending = [], stores = [], admissions = new Map();
  const modes = { classification: 'disabled', guidance: 'disabled' };
  const transport = async (url, options) => {
    assert.equal(url, 'https://api.deepseek.com/chat/completions'); assert.equal(options.redirect, 'error');
    const body = JSON.parse(options.body), input = JSON.parse(body.messages[1].content), kind = input.task === 'classify_evidence_only' ? 'classification' : 'guidance';
    assert.ok(['classify_evidence_only', 'classroom_guidance'].includes(input.task));
    const row = { kind, input, requestHash: hash(options.body) }; requests.push(row);
    const sameKind = requests.filter(item => item.kind === kind), mode = modes[kind];
    if (mode === 'hold' || mode === 'hold-first' && sameKind.length === 1) await new Promise(done => pending.push(done));
    if (mode === 'unknown') throw Error('fictional lost provider transport');
    let result;
    if (mode === 'failed') result = { invalid: true };
    else if (kind === 'classification') result = { units: [{ quote: input.source.text, start: 0, end: [...input.source.text].length,
      subjectIds: [input.students[0].id], indicatorIds: ['U001'], sourceType: 'observer_description' }] };
    else { const candidate = input.candidates[0]; result = { question: '下一次自然出现练习机会时，你看到了什么？', subjectIds: candidate.subjectIds,
      indicatorIds: candidate.indicatorIds, condition: candidate.condition, source_refs: input.context.source_refs.slice(0, 1) }; }
    return new Response(JSON.stringify({ model: 'deepseek-flash', usage: { prompt_tokens: 8, completion_tokens: 4, total_tokens: 12 }, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(result) } }] }));
  };
  const realClassifier = createSharedDeepSeekClassifier({ apiKey: 'SYNTHETIC_NITRO_DERIVED_KEY_0123456789', model: 'deepseek-flash', budget, fetcher: transport });
  const realAdvisor = createDeepSeekAdvisor({ apiKey: 'SYNTHETIC_NITRO_DERIVED_KEY_0123456789', model: 'deepseek-flash', budget, fetcher: transport });
  const classifier = { available: () => modes.classification !== 'disabled' && realClassifier.available, classify: input => realClassifier.classify(input) };
  const advisor = { available: () => modes.guidance !== 'disabled' && realAdvisor.available, generateClassroomGuidance: input => realAdvisor.generateClassroomGuidance(input) };
  let online = openOnlineClassroomStore({ directory, members, now }), materials, interviews, evidence, guidance, runtime, classroom;
  online.initializeAdmin('admin');
  let currentEvidenceFactory = evidenceFactory, currentGuidanceFactory = guidanceFactory;
  function openDerived() { evidence = currentEvidenceFactory({ directory, onlineClassrooms: online, onlineMaterials: materials, classifier, now });
    guidance = currentGuidanceFactory({ directory, onlineClassrooms: online, onlineMaterials: materials, onlineEvidence: evidence, onlineInterviews: interviews, advisor, now });
    stores.push(evidence, guidance); }
  function openSources() { materials = openSharedMaterialStore({ directory, onlineClassrooms: online, now }); interviews = openInterviewStore({ directory, onlineClassrooms: online, now }); }
  const proxy = (kind, get) => new Proxy({}, { get(_target, name) { const store = get(), method = store[name];
    return typeof method === 'function' ? (...args) => { stacks.push({ kind, name, stack: new Error().stack }); return method.apply(store, args); } : method;
  } });
  const evidencePort = proxy('evidence', () => evidence), guidancePort = proxy('guidance', () => guidance);
  async function start(port = 0) { runtime = await createTeamServer({ certificate, port, now,
    members: { ...members, rate(actor) { members.rate(actor); admissions.get(actor)?.shift()?.(); } }, onlineClassrooms: online, onlineMaterials: materials,
    onlineInterviews: interviews, onlineEvidence: evidencePort, onlineGuidance: guidancePort,
    classroomNitro: { ...artifact, capabilities, listener(req, res) { calls.push({ path: req.url, method: req.method }); return artifact.listener(req, res); } },
    assets: new Map([['/local-transcription.html', { bytes: Buffer.from('fictional derived ' + label), type: 'text/html' }]]), manifest: { sha256: 'fictional-derived-' + label }, configuration: asrConfiguration({}),
    authorization: { enabled: false, expiresAt: '2020-01-01T00:00:00Z', remaining: () => 0, allow() { throw Error('REAL_ASR_FORBIDDEN'); } },
    dependencies: { transcribe() { throw Error('REAL_ASR_FORBIDDEN'); } } }); }
  openSources(); openDerived(); await start();
  t.after(async () => { await runtime.stop(); pending.splice(0).forEach(done => done()); await Promise.all(stores.map(store => store.idle()));
    stores.forEach(store => store.close()); interviews.close(); materials.close(); online.close(); budget.close(); });
  const f = { directory, credentials, members, clock, calls, stacks, requests, modes, classifier, advisor, budgetPath,
    get runtime() { return runtime; }, get online() { return online; }, get materials() { return materials; }, get evidence() { return evidence; }, get guidance() { return guidance; }, get classroom() { return classroom; },
    release() { pending.splice(0).forEach(done => done()); },
    count(kind) { return requests.filter(row => row.kind === kind).length; },
    ledger() { const rows=image(directory,'fictional-existing-allowance.sqlite').rows.fusion_live_calls;
      const provider=rows.filter(row=>row.provider==='deepseek');assert.equal(rows.filter(row=>row.provider==='m028_record_slot').length,provider.length);return provider; },
    async pair(actor) { const login = await call(runtime, '/m025-connect', { method: 'POST', body: { token: credentials[actor].token } }); assert.equal(login.status, 200);
      const cookie = login.headers['set-cookie'][0].split(';')[0], session = await call(runtime, '/api/online/session', { cookie }); assert.equal(session.status, 200); return { cookie, csrf: session.value.csrfToken }; },
    command(actor, command, payload) { return online.execute(actor, { operationId: randomUUID(), expectedRevision: online.workspace(actor).revision, command, payload }).result; },
    seed() { const roster = f.command('admin', 'saveRoster', { schoolName: '虚构学校', className: '虚构' + label, students: [{ name: '虚构学生甲', number: 1 }, { name: '虚构学生乙', number: 2 }] });
      classroom = f.command('admin', 'createClass', { title: '虚构证据提醒' + label, rosterId: roster.id, studentIds: roster.students.map(row => row.id), indicatorIds: ['U001', 'U002', 'U003'], visibility: 'public',
        plannedStartAt: new Date(now()).toISOString(), plannedEndAt: new Date(now() + 2400000).toISOString() });
      for (const actor of ['alice', 'bob']) f.command(actor, 'joinClass', { classId: classroom.id }); f.command('alice', 'claimStudents', { classId: classroom.id, studentIds: classroom.students.map(row => row.id) });
      f.command('alice', 'observationAction', { classId: classroom.id, action: 'start', localSessionId: 'fictional-local' }); f.report(); return classroom; },
    report(recording = false, extra = {}) { return f.command('alice', 'reportPresence', { classId: classroom.id, deviceId: 'fictional-phone', stage: 'P2', recording, pendingUploads: 0, pendingProcessing: 0, ...extra }); },
    source(id = 'capture-a') { f.command('alice', 'beginCapture', { classId: classroom.id, captureId: id, deviceId: 'fictional-phone', studentIds: [classroom.students[0].id] });
      f.command('alice', 'finishCapture', { classId: classroom.id, captureId: id, deviceId: 'fictional-phone' }); const audio = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
      return { id, audio, input: { classId: classroom.id, deviceId: 'fictional-phone', source: { localSessionId: 'fictional-local', draftId: 'draft-' + id, attemptId: 'attempt-' + id,
        finalizeId: 'finalize-' + id, sequence: 1, capturedAt: new Date(now()).toISOString(), durationMs: 3000, audio: { sha256: hash(audio), byteLength: audio.length, mimeType: 'audio/webm' } } } }; },
    write(auth, source, suffix, value, extra = {}) { return call(runtime, '/api/online/materials/' + source.id + '/' + suffix, { ...auth, method: suffix === 'revisions' ? 'POST' : 'PUT',
      ...(suffix === 'audio' ? { bytes: value, type: 'audio/webm' } : { body: value }), ...extra }); },
    async ready(auth, id) { const source = f.source(id); for (const[suffix,value]of [['source', source.input], ['audio', source.audio], ['transcript', { text, textSource: 'manual' }]]) assert.equal((await f.write(auth, source, suffix, value)).status, 200); return source; },
    evidencePath(id, suffix = 'evidence') { return '/api/online/materials/' + id + '/' + suffix; },
    read(auth, id) { return call(runtime, f.evidencePath(id), auth); },
    evidenceInput(id, extra = {}) { const material = materials.material('alice', id); return { operationId: randomUUID(), expectedSourceVersion: material.version, expectedRevision: evidence.read('alice', id).revision, ...extra }; },
    unit(id) { const material = materials.material('alice', id), source = { materialId: id, version: material.version, text: material.effectiveText, sha256: hash(material.effectiveText) };
      return { id: 'fictional-unit', subjectIds: [classroom.students[0].id], indicatorIds: ['U001'], sourceType: 'observer_description', source_refs: [makeSourceRef(source, 0, [...source.text].length)], audio: null, status: 'human_modified' }; },
    revise(auth, id, body, extra = {}) { return call(runtime, f.evidencePath(id, 'evidence-revisions'), { ...auth, method: 'POST', body, ...extra }); },
    classify(auth, id, body, extra = {}) { return call(runtime, f.evidencePath(id, 'classification'), { ...auth, method: 'POST', body, ...extra }); },
    guidanceInput(action = 'refresh', operationId = randomUUID()) { return { schema: 'kdl.guidance.v1', classId: classroom.id, operationId, action }; },
    guide(auth) { return call(runtime, '/api/online/guidance?classId=' + classroom.id, auth); },
    guideCommand(auth, body, extra = {}) { return call(runtime, '/api/online/guidance', { ...auth, method: 'POST', body, ...extra }); },
    async human(auth, source) { const input = f.evidenceInput(source.id, { units: [f.unit(source.id)], reason: '虚构人工复核' }); assert.equal((await f.revise(auth, source.id, input)).status, 200); return input; },
    async restart({ interrupt = false, modern = false } = {}) { const port = runtime.server.address().port; await runtime.stop(); if (!interrupt) await Promise.all([evidence.idle(), guidance.idle()]);
      evidence.close(); guidance.close(); interviews.close(); materials.close(); online.close(); if (modern) { currentEvidenceFactory = openEvidenceStore; currentGuidanceFactory = openClassroomGuidanceStore; }
      online = openOnlineClassroomStore({ directory, members, now }); openSources(); openDerived(); await start(port); },
    openSecond(kind) { const value = kind === 'classification' ? openEvidenceStore({ directory, onlineClassrooms: online, onlineMaterials: materials, classifier, now })
      : openClassroomGuidanceStore({ directory, onlineClassrooms: online, onlineMaterials: materials, onlineEvidence: evidence, onlineInterviews: interviews, advisor, now }); stores.push(value); return value; },
    async partial(auth,target,body) { const data=Buffer.from(JSON.stringify(body));
      const admitted=new Promise(done=>{const queue=admissions.get('alice')??[];queue.push(done);admissions.set('alice',queue);});
      const request=https.request(runtime.origin+target,{method:'POST',ca:certificate.ca,servername:'localhost',agent:false,
        headers:{origin:runtime.origin,'sec-fetch-site':'same-origin','x-kdl-request':'1',cookie:auth.cookie,'x-csrf-token':auth.csrf,'content-type':'application/json','content-length':data.length}});
      request.on('error',()=>{});request.flushHeaders();request.write(data.subarray(0,7));await admitted;
      await new Promise(done=>{request.once('close',done);request.destroy(Error('FICTIONAL_COMMAND_UPLOAD_ABORT'));});
    },
  }; return f;
}

test('six real evidence/reminder routes use typed Nitro services on two isolated SQLite/HTTPS instances', async t => {
  const [a,b] = await Promise.all([fixture(t,{label:'A'}),fixture(t,{label:'B'})]);
  for(const f of[a,b]){f.seed();const auth=await f.pair('alice'),source=await f.ready(auth);await f.human(auth,source);
    assert.equal((await f.read(auth,source.id)).value.protocol,'kdl.evidence.v1');
    assert.equal((await call(f.runtime,'/api/online/classes/'+f.classroom.id+'/evidence',auth)).value.bundles.length,1);
    const next=await f.ready(auth,'capture-classify');f.modes.classification='success';assert.equal((await f.classify(auth,next.id,f.evidenceInput(next.id))).status,200);await f.evidence.idle();
    assert.equal(f.count('classification'),1);assert.equal((await f.read(auth,next.id)).value.current.origin,'model');f.modes.classification='disabled';
    f.modes.guidance='success';assert.equal((await f.guide(auth)).status,200);assert.equal(f.count('guidance'),0,'GET must not dispatch paid advice.');
    assert.equal((await f.guideCommand(auth,f.guidanceInput())).status,200);await f.guidance.idle();assert.equal(f.count('guidance'),1);
    for(const action of['keep-stage','next'])assert.equal((await f.guideCommand(auth,f.guidanceInput(action))).status,200);await f.guidance.idle();
    const guide=(await f.guide(auth)).value;assert.equal(guide.evidenceScope,'classroom_reminders_only');assert.equal(guide.personalScoreChanged,false);assert.equal(guide.state.automaticRetry,false);
    for(const[kind,name]of[['evidence','read'],['evidence','list'],['evidence','revise'],['evidence','classify'],['guidance','get'],['guidance','execute']])
      assert.ok(f.stacks.some(row=>row.kind===kind&&row.name===name&&/dist-classroom-nitro[\\/]releases.*server[\\/]chunks/.test(row.stack)),kind+'.'+name+' must execute from the actual artifact.');
    const ledger=f.ledger();assert.equal(ledger.length,f.requests.length);assert.ok(ledger.every(row=>row.status==='response_received'));
  }
  assert.notEqual(a.runtime.origin,b.runtime.origin);assert.notEqual(a.classroom.id,b.classroom.id);
  assert.equal((await call(b.runtime,'/api/online/classes/'+a.classroom.id+'/evidence',await b.pair('alice'))).status,404);
});

test('manual evidence CAS, exact Unicode references and lost receipts survive HTTP restart without touching source bytes',async t=>{
  const f=await fixture(t);f.seed();let auth=await f.pair('alice');const source=await f.ready(auth),original=f.materials.material('alice',source.id),input=f.evidenceInput(source.id,{units:[f.unit(source.id)],reason:'原操作恢复😀'});
  await assert.rejects(f.revise(auth,source.id,input,{loseResponse:true}),/FICTIONAL_RESPONSE_LOST_AFTER_COMMIT/);const before=image(f.directory,'online-evidence.sqlite');await f.restart();auth=await f.pair('alice');
  assert.equal((await f.revise(auth,source.id,input)).status,200);assert.deepEqual(image(f.directory,'online-evidence.sqlite'),before);
  assert.equal((await f.revise(auth,source.id,{...input,reason:'同号变更'})).status,409);assert.equal((await f.revise(auth,source.id,{...input,operationId:randomUUID()})).status,409);
  const invalid=f.unit(source.id);invalid.source_refs[0].start=1;assert.equal((await f.revise(auth,source.id,f.evidenceInput(source.id,{units:[invalid]}))).status,400);
  assert.deepEqual(f.materials.material('alice',source.id),original);assert.deepEqual((await call(f.runtime,'/api/online/materials/'+source.id+'/audio',auth)).bytes,source.audio);assert.equal(f.ledger().length,0);
});

test('membership and current role are checked before evidence receipts, reminder reads and model dispatch',async t=>{
  const f=await fixture(t);f.seed();const alice=await f.pair('alice'),bob=await f.pair('bob'),admin=await f.pair('admin'),outsider=await f.pair('outsider'),source=await f.ready(alice);
  for(const auth of[admin,outsider]){assert.equal((await f.read(auth,source.id)).status,404);assert.ok([403,404].includes((await f.guide(auth)).status));}
  assert.equal((await f.read(bob,source.id)).status,200);assert.equal((await f.revise(bob,source.id,f.evidenceInput(source.id,{units:[]}))).status,403);
  f.command('admin','joinClass',{classId:f.classroom.id});const input=f.evidenceInput(source.id,{units:[f.unit(source.id)]});assert.equal((await f.revise(admin,source.id,input)).status,200);
  f.command('admin','setRole',{memberId:'bob',role:'admin'});f.command('bob','setRole',{memberId:'admin',role:'observer'});assert.equal((await f.revise(admin,source.id,input)).status,403);
  changeMember(f.directory,'revoke','alice');assert.equal((await f.read(alice,source.id)).status,401);assert.equal((await f.guide(alice)).status,401);assert.equal(f.ledger().length,0);
});

test('original HTTP method, raw query, CSRF, UTF8, body limits and unavailable JSON errors stay outside Nitro dispatch',async t=>{
  const f=await fixture(t);f.seed();const auth=await f.pair('alice'),source=await f.ready(auth),before=f.calls.length;
  const cases=[['/api/online/guidance?classId='+f.classroom.id+'&x=1',{}],[f.evidencePath(source.id)+'?x=1',{}],['/api/online/guidance?classId=%61',{}],
    [f.evidencePath(source.id),{method:'HEAD'}],['/api/online/guidance',{method:'POST',body:{},csrf:undefined}],
    [f.evidencePath(source.id,'classification'),{method:'POST',bytes:Buffer.from([255])}],['/api/online/guidance',{method:'POST',bytes:Buffer.from('{"classId":"x","classId":"y"}')}],
    ['/api/online/guidance',{method:'POST',headers:{'content-type':'application/json','content-length':'16385'}}],
    [f.evidencePath(source.id,'evidence-revisions'),{method:'POST',headers:{'content-type':'application/json','content-length':'1048577'}}]];
  for(const[target,options]of cases){const response=await call(f.runtime,target,{...auth,...options});assert.ok([400,403,404,413].includes(response.status));
    if(options.method==='HEAD')assert.equal(response.bytes.length,0);else assert.equal(response.value.error.automaticRetry,false);}
  assert.equal(f.calls.length,before);const unavailable=await f.classify(auth,source.id,f.evidenceInput(source.id));assert.equal(unavailable.status,503);assert.equal(unavailable.value.error.code,'ONLINE_EVIDENCE_UNAVAILABLE');
  assert.equal(f.ledger().length,0);
});

test('database lock and transaction failure roll back both derived receipts and preserve a later original operation',async t=>{
  const f=await fixture(t);f.seed();const auth=await f.pair('alice'),source=await f.ready(auth);
  for(const kind of['evidence','guidance']){const name=kind==='evidence'?'online-evidence.sqlite':'classroom-guidance.sqlite',db=new DatabaseSync(join(f.directory,name));
    const request=kind==='evidence'?f.evidenceInput(source.id,{units:[f.unit(source.id)]}):f.guidanceInput();const send=()=>kind==='evidence'?f.revise(auth,source.id,request):f.guideCommand(auth,request);
    try{db.exec('BEGIN IMMEDIATE');let locked;try{locked=await send();}finally{db.exec('ROLLBACK');}assert.equal(locked.status,429);
      const table=kind==='evidence'?'evidence_receipts':'guidance_receipts';db.exec(`CREATE TRIGGER fictional_receipt_failure BEFORE INSERT ON ${table} BEGIN SELECT RAISE(ABORT,'FICTIONAL_WRITE_FAILURE'); END`);
      const before=image(f.directory,name);assert.equal((await send()).status,500);assert.deepEqual(image(f.directory,name),before);db.exec('DROP TRIGGER fictional_receipt_failure');
    }finally{db.close();}assert.equal((await send()).status,200);
  }assert.equal(f.ledger().length,0);
});

test('aborted evidence and reminder JSON uploads create no receipt or reservation and release the original body reader',async t=>{
  const f=await fixture(t);f.seed();const auth=await f.pair('alice'),source=await f.ready(auth);
  for(const kind of['evidence','guidance']){const name=kind==='evidence'?'online-evidence.sqlite':'classroom-guidance.sqlite';
    const input=kind==='evidence'?f.evidenceInput(source.id,{units:[f.unit(source.id)]}):f.guidanceInput();
    const target=kind==='evidence'?f.evidencePath(source.id,'evidence-revisions'):'/api/online/guidance',before=image(f.directory,name);
    await f.partial(auth,target,input);assert.deepEqual(image(f.directory,name),before);assert.equal(f.ledger().length,0);let response;
    for(let i=0;i<20;i++){response=kind==='evidence'?await f.revise(auth,source.id,input):await f.guideCommand(auth,input);if(response.status!==429)break;await new Promise(done=>setImmediate(done));}
    assert.equal(response.status,200);
  }assert.equal(f.ledger().length,0);
});

for(const kind of['classification','guidance']){
  test('real adapter and existing allowance deduplicate '+kind+' lost acknowledgements and known failure retry',async t=>{
    const f=await fixture(t);f.seed();let auth=await f.pair('alice');const source=await f.ready(auth);if(kind==='guidance')await f.human(auth,source);f.modes[kind]='failed';
    const input=kind==='classification'?f.evidenceInput(source.id):f.guidanceInput();const send=(value,extra)=>kind==='classification'?f.classify(auth,source.id,value,extra):f.guideCommand(auth,value,extra);
    await assert.rejects(send(input,{loseResponse:true}),/FICTIONAL_RESPONSE_LOST_AFTER_COMMIT/);await (kind==='classification'?f.evidence:f.guidance).idle();assert.equal(f.count(kind),1);assert.equal(f.ledger().length,1);
    assert.equal((await send(input)).status,200);await f.restart();auth=await f.pair('alice');assert.equal((await send(input)).status,200);await (kind==='classification'?f.evidence:f.guidance).idle();assert.equal(f.count(kind),1);
    f.modes[kind]='success';const retry=kind==='classification'?f.evidenceInput(source.id,{retry:true}):f.guidanceInput('retry');await assert.rejects(send(retry,{loseResponse:true}),/FICTIONAL_RESPONSE_LOST_AFTER_COMMIT/);
    await (kind==='classification'?f.evidence:f.guidance).idle();assert.equal((await send(retry)).status,200);await (kind==='classification'?f.evidence:f.guidance).idle();assert.equal(f.count(kind),2);assert.equal(f.ledger().length,2);
  });
  test('real '+kind+' unknown outcome blocks new operations, refresh and reopening without a second reservation',async t=>{
    const f=await fixture(t);f.seed();let auth=await f.pair('alice');const source=await f.ready(auth);if(kind==='guidance')await f.human(auth,source);f.modes[kind]='unknown';
    const input=kind==='classification'?f.evidenceInput(source.id):f.guidanceInput();const send=value=>kind==='classification'?f.classify(auth,source.id,value):f.guideCommand(auth,value);
    assert.equal((await send(input)).status,200);await (kind==='classification'?f.evidence:f.guidance).idle();await f.restart();auth=await f.pair('alice');
    assert.equal((await send(input)).status,200);const retry=kind==='classification'?f.evidenceInput(source.id,{retry:true}):f.guidanceInput('retry');assert.equal((await send(retry)).status,409);
    if(kind==='guidance')assert.equal((await send(f.guidanceInput('next'))).status,409);for(let i=0;i<3;i++){await f.read(auth,source.id);await f.guide(auth);}
    assert.equal(f.count(kind),1);const rows=f.ledger();assert.equal(rows.length,1);assert.equal(rows[0].status,'outcome_unknown');
  });
  test('closing a live '+kind+' owner marks unknown; a second connection and late response cannot claim it again',async t=>{
    const f=await fixture(t);f.seed();let auth=await f.pair('alice');const source=await f.ready(auth);if(kind==='guidance')await f.human(auth,source);f.modes[kind]='hold';
    const input=kind==='classification'?f.evidenceInput(source.id):f.guidanceInput();const send=value=>kind==='classification'?f.classify(auth,source.id,value):f.guideCommand(auth,value);
    assert.equal((await send(input)).status,200);await until(()=>f.count(kind)===1);const other=f.openSecond(kind);
    if(kind==='classification'){assert.equal(other.read('alice',source.id).jobs[0].status,'running');other.schedule('alice',source.id);}else{assert.equal(other.get('alice',f.classroom.id).job.status,'running');other.schedule('alice',f.classroom.id);}
    await other.idle();other.close();assert.equal(f.count(kind),1);await f.restart({interrupt:true});f.release();auth=await f.pair('alice');
    await (kind==='classification'?f.evidence:f.guidance).idle();assert.equal((await send(input)).status,200);
    const view=kind==='classification'?(await f.read(auth,source.id)).value:(await f.guide(auth)).value;
    assert.equal(kind==='classification'?view.jobs[0].status:view.job.status,'outcome_unknown');assert.equal(f.count(kind),1);assert.equal(f.ledger().length,1);
    assert.ok(kind==='classification'?view.current===null:view.state.current.origin==='system');
  });
}

test('late classification preserves human evidence and old source history while a new source gets one independent job',async t=>{
  const f=await fixture(t);f.seed();const auth=await f.pair('alice'),source=await f.ready(auth);f.modes.classification='hold-first';
  assert.equal((await f.classify(auth,source.id,f.evidenceInput(source.id))).status,200);await until(()=>f.count('classification')===1);await f.human(auth,source);f.release();await f.evidence.idle();
  let view=(await f.read(auth,source.id)).value;assert.equal(view.current.origin,'human');assert.equal(view.jobs[0].status,'superseded');assert.ok(view.history.some(batch=>batch.origin==='model'&&batch.stale));
  const revision={operationId:'new-source-once',expectedVersion:2,text:'😀虚构的新来源版本。'};assert.equal((await f.write(auth,source,'revisions',revision)).status,200);await f.evidence.idle();
  assert.equal((await f.write(auth,source,'revisions',revision)).status,200);await f.evidence.idle();view=(await f.read(auth,source.id)).value;
  assert.equal(f.count('classification'),2);assert.equal(view.current.source.version,3);assert.equal(f.ledger().length,2);assert.equal(f.materials.material('alice',source.id).firstTranscript.text,text);
});

test('guidance heartbeats, cooldowns and keep-stage cannot trigger extra paid calls or overwrite classroom stage',async t=>{
  const f=await fixture(t);f.seed();const auth=await f.pair('alice'),source=await f.ready(auth);await f.human(auth,source);f.report(false,{stage:'P3'});f.modes.guidance='success';
  assert.equal((await f.guideCommand(auth,f.guidanceInput())).status,200);await f.guidance.idle();const calls=f.count('guidance');
  f.clock.value+=12*60000;f.report(false,{stage:'P3'});await f.restart();const fresh=await f.pair('alice');let view=(await f.guide(fresh)).value;
  assert.equal(view.state.stageReminder.reason,'competition_12min');assert.equal((await f.guideCommand(fresh,f.guidanceInput('keep-stage'))).status,200);
  view=(await f.guide(fresh)).value;assert.equal(view.state.stageReminder,null);assert.equal(f.online.classDetails('alice',f.classroom.id).classroom.members.find(row=>row.memberId==='alice').stage,'P3');
  for(let i=0;i<3;i++){f.clock.value+=1000;f.report(false,{stage:'P3'});assert.equal((await f.guideCommand(fresh,f.guidanceInput())).status,200);await f.guide(fresh);}await f.guidance.idle();
  assert.equal(f.count('guidance'),calls);assert.equal(f.ledger().length,calls);
});

test('recording suppresses reminder notification; late changed scope stays stale and cannot publish model advice',async t=>{
  const f=await fixture(t);f.seed();const auth=await f.pair('alice'),source=await f.ready(auth);await f.human(auth,source);f.modes.guidance='hold';
  assert.equal((await f.guideCommand(auth,f.guidanceInput())).status,200);await until(()=>f.count('guidance')===1);f.report(true);
  f.release();await f.guidance.idle();let view=(await f.guide(auth)).value;assert.equal(view.context.recording,true);assert.equal(view.state.notificationKey,null);assert.equal(view.state.current.origin,'system');
  f.report(false);view=(await f.guide(auth)).value;assert.equal(view.state.current.origin,'model');
  const source2=await f.ready(auth,'capture-new');await f.human(auth,source2);f.modes.guidance='hold';assert.equal((await f.guideCommand(auth,f.guidanceInput())).status,200);await until(()=>f.count('guidance')===2);
  f.report(false,{stage:'P4'});f.release();await f.guidance.idle();view=(await f.guide(auth)).value;assert.equal(view.context.phase,'P4');assert.notEqual(view.state.current?.origin,'model');
  const db=new DatabaseSync(join(f.directory,'classroom-guidance.sqlite'),{readOnly:true});try{assert.equal(db.prepare('SELECT status FROM guidance_jobs ORDER BY rowid DESC LIMIT 1').get().status,'stale');}finally{db.close();}
});

test('declared original 4C capabilities keep evidence and guidance on the same typed fallback without touching Nitro',async t=>{
  const f=await fixture(t,{capabilities:['classroom','shared-materials','interviews']});f.seed();const auth=await f.pair('alice'),source=await f.ready(auth);const before=f.calls.length;await f.human(auth,source);
  assert.equal((await f.read(auth,source.id)).status,200);assert.equal((await f.guide(auth)).status,200);assert.equal((await f.guideCommand(auth,f.guidanceInput())).status,200);
  assert.equal(f.calls.length,before);assert.ok(f.stacks.filter(row=>['revise','read','get','execute'].includes(row.name)).every(row=>!row.stack.includes('dist-classroom-nitro')));assert.equal(f.ledger().length,0);
});

test('a frozen actual 4C evidence/reminder database continues through Nitro with unchanged schema, receipts and source bytes',async t=>{
  const archive=await readFile(resolve(appRoot,'evidence/nuxt-interview-4c-20261017/selected-source-final.json'));assert.equal(hash(archive),'42e599348315292c44b02b56ab600f8204bd141e1f73295e298e9b14f76a9710');
  const rows=new Map(JSON.parse(archive).files.map(row=>[row.path,row]));
  async function factory(path,expected,exportName){const row=rows.get(path),bytes=Buffer.from(row.base64,'base64');assert.equal(hash(bytes),expected);let code=bytes.toString('utf8');
    for(const name of['./m028-classroom-guidance.mjs','./m028-stage-guidance.mjs','./m028-evidence-api.mjs','./m028-guidance-api.mjs','../fusion/guidance-catalog.mjs','../fusion/online-evidence.mjs'])if(code.includes("'"+name+"'"))code=code.replaceAll("'"+name+"'",JSON.stringify(new URL(name.startsWith('../')?name:'../backend/'+name.slice(2),new URL('../backend/',import.meta.url)).href));
    return(await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64')))[exportName];}
  const oldEvidence=await factory('backend/m028-evidence-store.mjs','515923adf0e89b0f024dc08f2ef80e230244f17e2755a3077235096a27869950','openEvidenceStore');
  const oldGuidance=await factory('backend/m028-guidance-store.mjs','2867a8ced64a9bf212529e2982ca3876eb57f342c0a51b5f2d1f8d0abfc27621','openClassroomGuidanceStore');
  const f=await fixture(t,{evidenceFactory:oldEvidence,guidanceFactory:oldGuidance});f.seed();let auth=await f.pair('alice');const source=await f.ready(auth),input=await f.human(auth,source),guide=f.guidanceInput('keep-stage');assert.equal((await f.guideCommand(auth,guide)).status,200);
  const prior={evidence:image(f.directory,'online-evidence.sqlite'),guidance:image(f.directory,'classroom-guidance.sqlite'),material:f.materials.material('alice',source.id)};await f.restart({modern:true});auth=await f.pair('alice');
  assert.equal((await f.revise(auth,source.id,input)).status,200);assert.equal((await f.guideCommand(auth,guide)).status,200);
  assert.deepEqual(image(f.directory,'online-evidence.sqlite'),prior.evidence);assert.deepEqual(image(f.directory,'classroom-guidance.sqlite'),prior.guidance);assert.deepEqual(f.materials.material('alice',source.id),prior.material);
  assert.deepEqual((await call(f.runtime,'/api/online/materials/'+source.id+'/audio',auth)).bytes,source.audio);assert.equal(f.ledger().length,0);
});
