import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { openEvidenceStore } from '../backend/m028-evidence-store.mjs';
import { openExistingAnalysisBudget } from '../backend/m028-existing-budget.mjs';
import * as evidenceApi from '../backend/m028-evidence-api.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const AT = 1900000000000, APPROVAL = 'fictional-types-approval';
const baselines = {
  evidence: ['KDL_EVIDENCE_PRE_TYPES_SOURCE', 'f816644acffd94f8f96190beffcd8a15dc7bd78f5f8c3ac994fa019fa493b5a9'],
  budget: ['KDL_BUDGET_PRE_TYPES_SOURCE', '922732b30874022e7600d02028c8dc8ef991038b48a63f708b65a34848ee37d0'],
  api: ['KDL_EVIDENCE_API_PRE_TYPES_SOURCE', '2e4b5bc1471400be6688ef3aadf02af555690681ff8767362a9c7e0bbbd7a6eb'],
};
const skip = Object.values(baselines).some(([key]) => !process.env[key])
  ? 'Requires hash-verified pre-types evidence, API and budget source paths.' : false;
async function baseline(kind) {
  const [key, expected] = baselines[kind], bytes = readFileSync(process.env[key]);
  assert.equal(sha(bytes), expected, 'Pre-types baseline must match the saved source SHA-256');
  let source = bytes.toString('utf8');
  for (const name of ['../fusion/online-evidence.mjs', '../fusion/guidance-catalog.mjs', './m028-evidence-api.mjs']) {
    const url = new URL(name.startsWith('../') ? name : '../backend/' + name.slice(2), new URL('../backend/', import.meta.url));
    source = source.replaceAll("'" + name + "'", JSON.stringify(url.href));
  }
  const url = 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
  return { module: await import(url), url };
}
const temporary = label => mkdtempSync(join(tmpdir(), 'kdl-' + label + '-fictional-'));
const observe = action => { try { return { value: action() }; } catch (error) { return { error: { name: error.name, code: error.code, status: error.status, message: error.message } }; } };
function databaseImage(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const schema = db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").all();
    const rows = Object.fromEntries(schema.filter(item => item.type === 'table').map(item => [item.name, db.prepare('SELECT * FROM ' + item.name + ' ORDER BY rowid').all()]));
    return { schema, rows };
  } finally { db.close(); }
}
function evidenceContext() {
  const text = '🙂虚构学生回追。', source = { sequence: 1, capturedAt: new Date(AT).toISOString(), durationMs: 3000,
    audio: { sha256: sha('fictional-audio'), byteLength: 15, mimeType: 'audio/webm' } };
  const materials = new Map(['capture-human', 'capture-unknown'].map(id => [id, { id, classId: 'fictional-class', authorId: 'fictional-observer',
    studentIds: ['fictional-student'], version: 2, effectiveText: text, audioReady: true, source,
    firstTranscript: { text, textSource: 'asr', at: new Date(AT).toISOString() }, revisions: [] }]));
  const classroom = { id: 'fictional-class', students: [{ id: 'fictional-student', name: '虚构甲', number: 1 }],
    members: [{ memberId: 'fictional-observer' }], indicatorIds: ['U001'] };
  const authorize = actor => { if (actor !== 'fictional-observer') throw Object.assign(Error('fixture permission'), { code: 'FORBIDDEN' }); };
  const options = { now: () => AT,
    onlineClassrooms: { profile(actor) { authorize(actor); return { id: actor, role: 'observer' }; }, classDetails(actor) { authorize(actor); return { classroom: structuredClone(classroom) }; } },
    onlineMaterials: { material(actor, id) { authorize(actor); return structuredClone(materials.get(id)); }, list(actor) { authorize(actor); return { materials: [...materials.values()].map(value => structuredClone(value)) }; } },
  };
  const unit = id => { const material = materials.get(id); return { id: 'fictional-unit', subjectIds: ['fictional-student'], indicatorIds: ['U001'],
    sourceType: 'observer_description', source_refs: [{ record_id: id, raw_revision: material.version, text_sha256: sha(material.effectiveText),
      offset_unit: 'unicode_code_points', start: 1, end: [...material.effectiveText].length, quote: [...material.effectiveText].slice(1).join('') }], audio: null, status: 'human_modified' }; };
  const revise = (operationId, version = 2, revision = 0) => ({ operationId, expectedSourceVersion: version, expectedRevision: revision,
    units: [unit('capture-human')], reason: 'fictional preserved reason' });
  return { options, materials, unit, revise };
}
function projected(value) {
  const idMap = new Map();
  for (const item of value.history) idMap.set(item.id, 'batch-revision-' + item.revision);
  for (const [index, item] of value.jobs.entries()) idMap.set(item.id, 'job-index-' + index);
  return JSON.parse(JSON.stringify(value, (_key, item) => typeof item === 'string' && idMap.has(item) ? idMap.get(item) : item));
}

test('old evidence database copies preserve batches, receipts, unknown jobs and continue writing without touching the original', { skip }, async t => {
  const old = (await baseline('evidence')).module, context = evidenceContext(), sourceDirectory = temporary('evidence-source');
  let sent = 0;
  const classifier = { available: true, async classify() { sent++; throw Object.assign(Error('fictional unknown'), { code: 'MODEL_TIMEOUT', outcomeUnknown: true }); } };
  const original = old.openEvidenceStore({ ...context.options, directory: sourceDirectory, classifier });
  original.revise('fictional-observer', 'capture-human', context.revise('saved-human'));
  original.classify('fictional-observer', 'capture-unknown', { operationId: 'saved-unknown', expectedSourceVersion: 2, expectedRevision: 0 });
  await original.idle();
  const saved = ['capture-human', 'capture-unknown'].map(id => original.read('fictional-observer', id));
  original.close(); assert.equal(sent, 1);
  const sourcePath = join(sourceDirectory, 'online-evidence.sqlite'), sourceBytes = readFileSync(sourcePath), image = databaseImage(sourcePath);
  const forks = [old.openEvidenceStore, openEvidenceStore].map(open => {
    const directory = temporary('evidence-fork'); copyFileSync(sourcePath, join(directory, 'online-evidence.sqlite'));
    const store = open({ ...context.options, directory, classifier }); t.after(() => store.close());
    assert.deepEqual(databaseImage(join(directory, 'online-evidence.sqlite')), image);
    assert.deepEqual(['capture-human', 'capture-unknown'].map(id => store.read('fictional-observer', id)), saved);
    return store;
  });
  for (const store of forks) {
    assert.equal(store.schedule('fictional-observer', 'capture-unknown'), false);
    assert.equal(observe(() => store.classify('fictional-observer', 'capture-unknown', { operationId: 'retry-unknown', expectedSourceVersion: 2, expectedRevision: 0, retry: true })).error.code, 'ONLINE_EVIDENCE_OUTCOME_UNKNOWN');
    assert.equal(store.revise('fictional-observer', 'capture-human', context.revise('saved-human')).revision, 1);
  }
  context.materials.get('capture-human').version = 3;
  context.materials.get('capture-human').effectiveText = '🙂虚构学生继续回追。';
  assert.deepEqual(projected(forks[0].read('fictional-observer', 'capture-human')), projected(forks[1].read('fictional-observer', 'capture-human')));
  const next = context.revise('continued-human', 3, 1);
  const results = forks.map(store => store.revise('fictional-observer', 'capture-human', next));
  assert.deepEqual(projected(results[0]), projected(results[1]));
  assert.equal(results[1].revision, 2); assert.equal(results[1].history.length, 2);
  assert.equal(results[1].history[0].source.text, saved[0].current.source.text);
  assert.equal(sent, 1, 'Unknown provider outcomes are never retried by opening or reading');
  for (const store of forks) await store.idle();
  assert.deepEqual(readFileSync(sourcePath), sourceBytes); assert.deepEqual(databaseImage(sourcePath), image);
});

test('evidence request and route boundary outcomes match the saved pre-types implementation', { skip }, async t => {
  const old = (await baseline('evidence')).module, oldApi = (await baseline('api')).module, context = evidenceContext();
  const stores = [old.openEvidenceStore, openEvidenceStore].map(open => open({ ...context.options, directory: temporary('evidence-input') }));
  t.after(() => stores.forEach(store => store.close()));
  for (const input of [null, undefined, {}, [], 1, 'x', { operationId: 'bad', expectedSourceVersion: '2', expectedRevision: 0 },
    { operationId: 'bad', expectedSourceVersion: 2, expectedRevision: -1 }, { operationId: 'bad', expectedSourceVersion: 2, expectedRevision: 0, reason: '\0' },
    { operationId: 'bad', expectedSourceVersion: 2, expectedRevision: 0, units: [] , extra: true }]) {
    for (const action of ['revise', 'classify']) assert.deepEqual(observe(() => stores[1][action]('fictional-observer', 'capture-human', input)), observe(() => stores[0][action]('fictional-observer', 'capture-human', input)));
  }
  for (const path of [undefined, '', '/api/online/materials/capture-human/evidence', '/api/online/materials/capture-human/evidence-revisions',
    '/api/online/materials/capture-human/classification', '/api/online/classes/fictional-class/evidence', '/api/online/materials/x/evidence?x=1']) {
    for (const method of [undefined, 'GET', 'POST', 'DELETE']) assert.deepEqual(evidenceApi.evidenceRoute(path, method), oldApi.evidenceRoute(path, method));
  }
  for (const code of ['INVALID', 'FORBIDDEN', 'CONFLICT', 'OUTCOME_UNKNOWN', 'UNKNOWN']) {
    const before = new oldApi.EvidenceError(code), after = new evidenceApi.EvidenceError(code);
    assert.deepEqual([after.name, after.code, after.status, after.message], [before.name, before.code, before.status, before.message]);
  }
});

const LEDGER_SCHEMA = `CREATE TABLE fusion_live_calls(approval_ref TEXT NOT NULL,event_id TEXT NOT NULL,provider TEXT NOT NULL,
 request_hash TEXT NOT NULL,reserved_usd REAL NOT NULL,status TEXT NOT NULL,result BLOB,created_at INTEGER NOT NULL,
 PRIMARY KEY(approval_ref,event_id,provider))`;
function budgetRequest(jobId = 'fictional-job', changes = {}) {
  const requestBody = JSON.stringify({ model: 'deepseek-flash', max_tokens: 100, stream: false, response_format: { type: 'json_object' },
    messages: [{ role: 'user', content: 'FICTIONAL_TEXT_NOT_FOR_LEDGER' }] });
  return { jobId, classId: 'fictional-class', materialId: 'fictional-material', provider: 'deepseek', task: 'shared_evidence_classification',
    model: 'deepseek-flash', sourceVersion: 2, sourceHash: sha('fictional-source'), requestHash: sha(requestBody), maxTokens: 100, requestBody, ...changes };
}
function budgetFixture(maxCalls = 20) {
  const directory = temporary('budget-source'), databasePath = join(directory, 'usage.sqlite'), authorizationPath = join(directory, 'authorization.json');
  const authorization = { schema: 'kdl.fusion.live-authorization.v1', authorized: true, dataClass: 'fictional', approvalRef: APPROVAL,
    maxCalls, maxUsd: 20, notBefore: AT / 1000 - 60, expiresAt: AT / 1000 + 3600 };
  writeFileSync(authorizationPath, JSON.stringify(authorization));
  const db = new DatabaseSync(databasePath); db.exec(LEDGER_SCHEMA);
  const insert = db.prepare('INSERT INTO fusion_live_calls VALUES(?,?,?,?,?,?,?,?)');
  for (const [index, provider] of ['deepseek', 'jev'].entries()) insert.run(APPROVAL, 'legacy-fictional', provider, sha(String(index)), .001,
    index ? 'completed' : 'outcome_unknown', Buffer.from('fictional-retained-result-' + index), AT / 1000 - 30);
  db.close();
  return { databasePath, authorizationPath, expectedApprovalRef: APPROVAL, now: () => AT };
}
function budgetFork(source) {
  const directory = temporary('budget-fork'), databasePath = join(directory, 'usage.sqlite'), authorizationPath = join(directory, 'authorization.json');
  copyFileSync(source.databasePath, databasePath); copyFileSync(source.authorizationPath, authorizationPath);
  return { ...source, databasePath, authorizationPath };
}
test('existing budget copies retain legacy bytes and unknown reservations while retries and settlements never consume twice', { skip }, async t => {
  const old = (await baseline('budget')).module, source = budgetFixture(), before = old.openExistingAnalysisBudget(source), request = budgetRequest('saved-unknown');
  const receipt = before.reserve(request);
  before.settle({ ...receipt, outcome: 'outcome_unknown', usage: null }); before.close();
  const originalBytes = readFileSync(source.databasePath), originalAuth = readFileSync(source.authorizationPath), originalImage = databaseImage(source.databasePath);
  const options = [budgetFork(source), budgetFork(source)];
  const budgets = [old.openExistingAnalysisBudget(options[0]), openExistingAnalysisBudget(options[1])];
  t.after(() => budgets.forEach(budget => budget.close()));
  assert.deepEqual(budgets[0].status(), budgets[1].status());
  for (const option of options) assert.deepEqual(databaseImage(option.databasePath), originalImage);
  for (const budget of budgets) {
    const state = budget.status();
    const replay = budget.reserve(request); assert.equal(replay.allowed, false); assert.equal(replay.replay, true); assert.equal(replay.outcome, 'outcome_unknown');
    assert.deepEqual(budget.status(), state);
    const usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 };
    assert.deepEqual(budget.settle({ ...receipt, outcome: 'responded', usage }), { settled: true, duplicate: false, outcome: 'responded' });
    assert.deepEqual(budget.settle({ ...receipt, outcome: 'responded', usage }), { settled: true, duplicate: true, outcome: 'responded' });
    assert.equal(budget.status().remainingCalls, state.remainingCalls);
  }
  const next = budgetRequest('continued-new');
  assert.deepEqual(budgets[0].reserve(next), budgets[1].reserve(next));
  assert.deepEqual(databaseImage(options[0].databasePath), databaseImage(options[1].databasePath));
  assert.deepEqual(readFileSync(source.databasePath), originalBytes); assert.deepEqual(readFileSync(source.authorizationPath), originalAuth);
  assert.deepEqual(databaseImage(source.databasePath), originalImage);
  assert.ok(!JSON.stringify(databaseImage(options[1].databasePath)).includes('FICTIONAL_TEXT_NOT_FOR_LEDGER'));
});

test('old and typed budget workers concurrently share the same copied allowance and retain the original ledger', { skip }, async t => {
  const old = await baseline('budget'), source = budgetFixture(6), copy = budgetFork(source), originalBytes = readFileSync(source.databasePath);
  const signal = new SharedArrayBuffer(4), gate = new Int32Array(signal), workers = [], ready = [], results = [];
  const sourceCode = `const { workerData, parentPort } = require('node:worker_threads');
    (async () => { const { openExistingAnalysisBudget } = await import(workerData.url);
      const budget = openExistingAnalysisBudget({ ...workerData.options, now: () => workerData.at });
      parentPort.postMessage({ ready: true }); Atomics.wait(new Int32Array(workerData.signal), 0, 0);
      try { parentPort.postMessage({ result: budget.reserve(workerData.request) }); } finally { budget.close(); }
    })().catch(error => { throw error; });`;
  for (let index = 0; index < 6; index++) {
    const worker = new Worker(sourceCode, { eval: true, workerData: { url: index % 2 ? old.url : new URL('../backend/m028-existing-budget.mjs', import.meta.url).href,
      options: { ...copy, now: undefined }, at: AT, request: budgetRequest('concurrent-' + index), signal } });
    workers.push(worker);
    ready.push(new Promise((resolve, reject) => { worker.on('message', value => { if (value.ready) resolve(); }); worker.once('error', reject); }));
    results.push(new Promise((resolve, reject) => { worker.on('message', value => { if (value.result) resolve(value.result); }); worker.once('error', reject); worker.once('exit', code => { if (code) reject(Error('Budget worker failed: ' + code)); }); }));
  }
  t.after(async () => { await Promise.all(workers.map(worker => worker.terminate())); });
  await Promise.all(ready); Atomics.store(gate, 0, 1); Atomics.notify(gate, 0);
  const permits = await Promise.all(results);
  assert.equal(permits.filter(value => value.allowed).length, 2);
  assert.ok(permits.filter(value => !value.allowed).every(value => value.reason === 'budget_exhausted'));
  const current = openExistingAnalysisBudget(copy);
  try { assert.equal(current.status().remainingCalls, 0); assert.equal(current.status().usedAnalysisRecords, 3); }
  finally { current.close(); }
  assert.deepEqual(readFileSync(source.databasePath), originalBytes);
});

test('budget invalid request and usage outcomes match the saved pre-types implementation', { skip }, async t => {
  const old = (await baseline('budget')).module, source = budgetFixture(), budgets = [old.openExistingAnalysisBudget(budgetFork(source)), openExistingAnalysisBudget(budgetFork(source))];
  t.after(() => budgets.forEach(budget => budget.close()));
  for (const input of [null, undefined, false, 'x', [], {}, budgetRequest('bad', { maxTokens: 0 }), budgetRequest('bad', { sourceVersion: 1 }),
    budgetRequest('bad', { requestHash: 'a'.repeat(64) }), budgetRequest('bad', { task: 'unapproved-task' }), budgetRequest('bad', { requestBody: '{}' })]) {
    assert.deepEqual(observe(() => budgets[1].reserve(input)), observe(() => budgets[0].reserve(input)));
  }
  const receipts = budgets.map(budget => budget.reserve(budgetRequest('usage-test')));
  for (const usage of ['x', [], { total_tokens: -1 }, { hidden: 1 }, { prompt_tokens: 3, completion_tokens: 4, total_tokens: 10 }]) {
    assert.deepEqual(observe(() => budgets[1].settle({ ...receipts[1], outcome: 'responded', usage })), observe(() => budgets[0].settle({ ...receipts[0], outcome: 'responded', usage })));
  }
});
