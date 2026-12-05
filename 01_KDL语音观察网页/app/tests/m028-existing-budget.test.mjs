import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { Worker } from 'node:worker_threads';
import { openExistingAnalysisBudget } from '../backend/m028-existing-budget.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const AT = 1900000000000;
const APPROVAL = 'original-fictional-test-approval';
const SCHEMA = `CREATE TABLE fusion_live_calls(
 approval_ref TEXT NOT NULL,event_id TEXT NOT NULL,provider TEXT NOT NULL,request_hash TEXT NOT NULL,
 reserved_usd REAL NOT NULL,status TEXT NOT NULL,result BLOB,created_at INTEGER NOT NULL,
 PRIMARY KEY(approval_ref,event_id,provider))`;
function fixture(t, changes = {}) {
  const root = mkdtempSync(join(tmpdir(), 'kdl-existing-budget-test-'));
  const databasePath = join(root, 'original.sqlite3'), authorizationPath = join(root, 'original-authorization.json');
  const activationPath = join(root, 'classification-activation.json');
  const db = new DatabaseSync(databasePath);
  db.exec(SCHEMA);
  const authorization = { schema: 'kdl.fusion.live-authorization.v1', authorized: true, dataClass: 'fictional',
    approvalRef: APPROVAL, maxCalls: 400, maxUsd: 20, notBefore: AT / 1000 - 60, expiresAt: AT / 1000 + 3600, ...changes };
  writeFileSync(authorizationPath, JSON.stringify(authorization));
  const opened = [];
  const options = { databasePath, authorizationPath, expectedApprovalRef: APPROVAL, now: () => AT };
  t.after(() => {
    for (const budget of opened) budget.close();
    db.close();
    assert.ok(resolve(root).startsWith(resolve(tmpdir()) + sep));
    rmSync(root, { recursive: true, force: true });
  });
  function open(extra = {}) { const budget = openExistingAnalysisBudget({ ...options, ...extra }); opened.push(budget); return budget; }
  function seed(count, cost = 0.001) {
    const insert = db.prepare('INSERT INTO fusion_live_calls VALUES(?,?,?,?,?,?,?,?)');
    for (let index = 0; index < count; index++) insert.run(APPROVAL, 'legacy-' + Math.floor(index / 2),
      index % 2 === 0 ? 'deepseek' : 'jev', hash(String(index)), cost,
      ['completed', 'failed', 'outcome_unknown', 'reserved'][index % 4], Buffer.from('retained-old-result-' + index), AT / 1000 - 30);
  }
  function activate(changes = {}) {
    const value = { schema: 'kdl.m028.classification-activation.v1', authorized: true, approvalRef: APPROVAL,
      authorizationSha256: hash(readFileSync(authorizationPath)), databasePath,
      notBefore: AT - 1000, expiresAt: AT + 3600000, provider: 'deepseek', model: 'deepseek-flash',
      scope: 'online-classification', ...changes };
    writeFileSync(activationPath, JSON.stringify(value));
    return activationPath;
  }
  return { root, db, options, open, seed, authorization, authorizationPath, databasePath, activationPath, activate };
}
function request(jobId = 'classification-job-1', changes = {}) {
  const requestBody = JSON.stringify({ model: 'deepseek-flash', max_tokens: 6000, stream: false,
    response_format: { type: 'json_object' }, messages: [{ role: 'user', content: '虚构学生甲传球。DO_NOT_STORE_THIS_TEXT' }],
    thinking: { type: 'disabled' } });
  return { jobId, provider: 'deepseek', task: 'shared_evidence_classification', classId: 'fictional-class-1',
    materialId: 'fictional-material-1', sourceVersion: 2, sourceHash: hash('source'), requestBody,
    requestHash: hash(requestBody), model: 'deepseek-flash', maxTokens: 6000, ...changes };
}
const receipts = db => db.prepare('SELECT * FROM fusion_live_calls ORDER BY approval_ref,event_id,provider').all();

test('old activation cannot authorize advice; v2 tasks share original limits without reissuing allowance', t => {
  const f = fixture(t); f.seed(40);
  const original = readFileSync(f.authorizationPath), before = receipts(f.db);
  f.activate(); const old = f.open({ activationPath: f.activationPath });
  for (const task of ['classroom_guidance', 'interview_followup']) {
    assert.deepEqual(old.reserve(request('old-' + task, { task })), { allowed: false, replay: false, reason: 'task_not_authorized' });
  }
  old.close();
  f.activate({ schema: 'kdl.m028.analysis-activation.v2', scope: 'online-analysis', tasks: ['shared_evidence_classification', 'interview_followup'] });
  const budget = f.open({ activationPath: f.activationPath });
  assert.equal(budget.reserve(request('followup', { task: 'interview_followup' })).allowed, true);
  assert.equal(budget.reserve(request('guidance', { task: 'classroom_guidance' })).reason, 'task_not_authorized');
  assert.equal(budget.status().remainingCalls, 358);
  assert.deepEqual(readFileSync(f.authorizationPath), original);
  assert.deepEqual(receipts(f.db).filter(row => row.event_id.startsWith('legacy-')), before);
  assert.equal(budget.reserve(request('followup', { task: 'interview_followup' })).replay, true);
});

test('existing 40 receipts and original authorization survive a single-model reservation', t => {
  const f = fixture(t); f.seed(40);
  const before = receipts(f.db), authBytes = readFileSync(f.authorizationPath);
  const budget = f.open(), beforeStatus = budget.status();
  assert.equal(beforeStatus.remainingAnalysisRecords, 180);
  assert.equal(f.db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name LIKE 'm028_budget_%'").get().n, 0);
  const req = request(), permit = budget.reserve(req);
  assert.equal(permit.allowed, true); assert.equal(permit.replay, false);
  assert.equal(permit.jobId, req.jobId); assert.equal(permit.requestHash, req.requestHash);
  const state = budget.status();
  assert.equal(state.usedAnalysisRecords, 21); assert.equal(state.remainingAnalysisRecords, 179);
  assert.equal(state.deepseekCalls, 21); assert.equal(state.comparisonCalls, 20); assert.equal(state.recordSlots, 1);
  assert.deepEqual(receipts(f.db).filter(row => row.event_id.startsWith('legacy-')), before);
  assert.deepEqual(readFileSync(f.authorizationPath), authBytes);
  const added = receipts(f.db).filter(row => row.event_id.startsWith('m028:'));
  assert.equal(added.length, 2);
  const slot = added.find(row => row.provider === 'm028_record_slot');
  assert.equal(slot.reserved_usd, 0); assert.equal(slot.status, 'record_slot'); assert.equal(slot.result, null);
  const expectedCost = Math.round((((Buffer.byteLength(req.requestBody) + 8192) * 0.30 + 6000 * 1.20) / 1e6 + 0.002) * 1e6) / 1e6;
  assert.equal(added.find(row => row.provider === 'deepseek').reserved_usd, expectedCost);
  const metadata = JSON.stringify(f.db.prepare('SELECT * FROM m028_budget_reservations').all());
  assert.doesNotMatch(metadata, /DO_NOT_STORE_THIS_TEXT|虚构学生甲/);
});

test('record cap stays 200 including failed, unknown, and reserved old calls', t => {
  const f = fixture(t); f.seed(398); const budget = f.open();
  assert.equal(budget.reserve(request('last')).allowed, true);
  assert.deepEqual(budget.reserve(request('over')), { allowed: false, replay: false, reason: 'budget_exhausted' });
  assert.equal(budget.status().usedAnalysisRecords, 200); assert.equal(receipts(f.db).length, 400);
});

test('399 existing calls cannot consume another analysis record', t => {
  const f = fixture(t); f.seed(399); const budget = f.open();
  assert.equal(budget.status().remainingAnalysisRecords, 0);
  assert.equal(budget.reserve(request()).allowed, false); assert.equal(receipts(f.db).length, 399);
});

test('dollar ceiling blocks before a request even with free record slots', t => {
  const f = fixture(t); f.seed(2, 9.9999); const budget = f.open();
  assert.equal(budget.reserve(request()).allowed, false); assert.equal(receipts(f.db).length, 2);
  assert.equal(budget.status().remainingAnalysisRecords, 199);
});

test('restart and repeated job preserve a durable permit without authorizing resend', t => {
  const f = fixture(t); const one = f.open(), req = request(), permit = one.reserve(req);
  one.close(); const two = f.open();
  const repeated = two.reserve(req);
  assert.equal(repeated.allowed, false); assert.equal(repeated.replay, true);
  assert.equal(repeated.reservationId, permit.reservationId); assert.equal(receipts(f.db).length, 2);
  assert.throws(() => two.reserve(request(req.jobId, { sourceVersion: 3 })), /BINDING_CONFLICT/);
  const changedBody = req.requestBody.replace('DO_NOT_STORE_THIS_TEXT', 'ANOTHER_TEXT');
  assert.throws(() => two.reserve({ ...req, requestBody: changedBody, requestHash: hash(changedBody) }), /BINDING_CONFLICT/);
  assert.equal(receipts(f.db).length, 2);
});

test('unknown settlement is durable, idempotent and reconciled without refund', t => {
  const f = fixture(t), budget = f.open(), req = request(), permit = budget.reserve(req);
  const beforeCost = budget.status().reservedUsd;
  const unknown = { ...permit, outcome: 'outcome_unknown', usage: null };
  assert.equal(budget.settle(unknown).duplicate, false);
  assert.equal(budget.settle(unknown).duplicate, true);
  assert.equal(budget.reserve(req).replay, true);
  const responded = { ...permit, outcome: 'responded', usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 } };
  assert.equal(budget.settle(responded).duplicate, false); assert.equal(budget.settle(responded).duplicate, true);
  assert.throws(() => budget.settle(unknown), /SETTLEMENT_CONFLICT/);
  assert.equal(budget.status().reservedUsd, beforeCost); assert.equal(receipts(f.db).length, 2);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM m028_budget_settlements').get().n, 2);
  assert.equal(receipts(f.db).find(row => row.provider === 'deepseek').status, 'response_received');
});

test('settlement rejects wrong identity, bad usage and corrupted receipts', t => {
  const f = fixture(t), budget = f.open(), permit = budget.reserve(request());
  assert.throws(() => budget.settle({ ...permit, jobId: 'wrong', outcome: 'responded' }), /BINDING_CONFLICT/);
  assert.throws(() => budget.settle({ ...permit, requestHash: hash('wrong'), outcome: 'responded' }), /BINDING_CONFLICT/);
  for (const usage of [{ prompt_tokens: -1 }, { total_tokens: 0.5 }, { prompt_tokens: 1, completion_tokens: 2, total_tokens: 8 }, { input_text: 'private' }]) {
    assert.throws(() => budget.settle({ ...permit, outcome: 'responded', usage }), /USAGE_INVALID/);
  }
  f.db.prepare("UPDATE fusion_live_calls SET reserved_usd=0.01 WHERE provider='m028_record_slot'").run();
  assert.throws(() => budget.settle({ ...permit, outcome: 'responded' }), /RECEIPT_INVALID/);
});

test('request price binds exact UTF8 body, model, hash and output limit', t => {
  const f = fixture(t), budget = f.open();
  const invalid = [{ requestHash: hash('wrong') }, { maxTokens: 16001 }, { maxTokens: 1 }, { model: 'deepseek-pro' },
    { provider: 'jev' }, { sourceHash: 'not-sha' }, { jobId: '' }, { task: 'evaluate_students' }];
  for (const change of invalid) assert.throws(() => budget.reserve(request('bad', change)), /REQUEST_INVALID/);
  assert.equal(receipts(f.db).length, 0);
});

test('missing database or ledger fails without creating a replacement database', t => {
  const f = fixture(t), absent = join(f.root, 'never-create.sqlite');
  assert.throws(() => f.open({ databasePath: absent }), /PATH_UNAVAILABLE/);
  assert.equal(existsSync(absent), false);
  const emptyPath = join(f.root, 'empty.sqlite'); const empty = new DatabaseSync(emptyPath); empty.close();
  assert.throws(() => f.open({ databasePath: emptyPath }), /LEDGER_MISSING/);
  const check = new DatabaseSync(emptyPath); assert.equal(check.prepare('SELECT COUNT(*) n FROM sqlite_master').get().n, 0); check.close();
});

test('read-only status neither creates metadata nor permits reservations', t => {
  const f = fixture(t); f.seed(2); const budget = f.open({ readOnly: true });
  assert.equal(budget.status().remainingAnalysisRecords, 199);
  assert.throws(() => budget.reserve(request()), /READ_ONLY/);
  assert.equal(f.db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name LIKE 'm028_budget_%'").get().n, 0);
  assert.equal(receipts(f.db).length, 2);
});

test('original not-before/expiry and changed authorization stop new dispatch', t => {
  const f = fixture(t), budget = f.open({ now: () => AT + 3600000 });
  assert.equal(budget.status().modelRoute, 'expired'); assert.equal(budget.reserve(request()).allowed, false);
  const early = f.open({ now: () => AT - 120000 });
  assert.equal(early.status().modelRoute, 'not_started'); assert.equal(early.reserve(request()).allowed, false);
  assert.equal(f.db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name LIKE 'm028_budget_%'").get().n, 0);
  const live = f.open();
  writeFileSync(f.authorizationPath, JSON.stringify({ ...f.authorization, expiresAt: AT / 1000 + 7200 }));
  assert.throws(() => live.reserve(request()), /AUTH_CHANGED/); assert.equal(receipts(f.db).length, 0);
});

test('expired original can share remaining limits through a bound new activation only', t => {
  const f = fixture(t, { expiresAt: AT / 1000 - 1 }); f.seed(40);
  const originalBytes = readFileSync(f.authorizationPath), before = receipts(f.db);
  assert.equal(f.open().status().modelRoute, 'expired');
  const budget = f.open({ activationPath: f.activate() });
  assert.equal(budget.status().modelRoute, 'enabled'); assert.equal(budget.status().remainingAnalysisRecords, 180);
  assert.equal(budget.reserve(request()).allowed, true);
  assert.deepEqual(readFileSync(f.authorizationPath), originalBytes);
  assert.deepEqual(receipts(f.db).filter(row => row.event_id.startsWith('legacy-')), before);
  assert.equal(f.open({ activationPath: f.activationPath, now: () => AT + 3600000 }).status().modelRoute, 'expired');
});

test('activation rejects wrong original hash, database, approval, scope, duration and extra limits', t => {
  const f = fixture(t, { expiresAt: AT / 1000 - 1 });
  const invalid = [{ authorizationSha256: hash('wrong') }, { databasePath: join(f.root, 'other.sqlite') },
    { approvalRef: 'new-budget' }, { scope: 'all-old-model-work' }, { expiresAt: AT + 86400000 },
    { maxCalls: 800 }, { maxUsd: 100 }, { provider: 'jev' }, { model: 'deepseek-pro' }];
  for (const change of invalid) {
    const activationPath = f.activate(change);
    assert.throws(() => f.open({ activationPath }), /ACTIVATION_INVALID/);
  }
  assert.equal(receipts(f.db).length, 0);
  assert.equal(f.db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name LIKE 'm028_budget_%'").get().n, 0);
});

test('activation edits after opening cannot silently extend a running session', t => {
  const f = fixture(t), budget = f.open({ activationPath: f.activate() });
  f.activate({ expiresAt: AT + 7200000 });
  assert.throws(() => budget.reserve(request()), /ACTIVATION_CHANGED/); assert.equal(receipts(f.db).length, 0);
});

test('invalid authorization cannot raise limits or switch the original approval', t => {
  const f = fixture(t); f.seed(2);
  const invalid = [{ maxCalls: 402 }, { maxCalls: 399 }, { maxCalls: true }, { maxUsd: 20.01 },
    { maxUsd: false }, { approvalRef: 'new-budget' }, { authorized: false }, { dataClass: 'real' }];
  for (const change of invalid) {
    writeFileSync(f.authorizationPath, JSON.stringify({ ...f.authorization, ...change }));
    assert.throws(() => f.open(), /AUTH_INVALID/);
  }
  assert.equal(receipts(f.db).length, 2);
});

test('symbolic database paths are rejected when the platform permits creating them', t => {
  const f = fixture(t), link = join(f.root, 'linked.sqlite');
  try { symlinkSync(f.databasePath, link, 'file'); } catch (error) {
    if (['EPERM', 'EACCES'].includes(error.code)) { t.skip('OS does not permit symlink creation'); return; }
    throw error;
  }
  assert.throws(() => f.open({ databasePath: link }), /PATH_INVALID/);
});

test('a database under a linked directory is rejected', t => {
  const f = fixture(t), link = join(f.root, 'linked-directory');
  try { symlinkSync(f.root, link, process.platform === 'win32' ? 'junction' : 'dir'); } catch (error) {
    if (['EPERM', 'EACCES'].includes(error.code)) { t.skip('OS does not permit linked directory creation'); return; }
    throw error;
  }
  assert.throws(() => f.open({ databasePath: join(link, 'original.sqlite3') }), /PATH_INVALID/);
});

function concurrentWorker(kind, f, gate) {
  return new Worker(`
    const { parentPort, workerData } = require('node:worker_threads');
    (async () => {
      const { DatabaseSync } = await import('node:sqlite');
      const { openExistingAnalysisBudget } = await import(workerData.module);
      let db, budget;
      if (workerData.kind === 'bridge') budget = openExistingAnalysisBudget({ ...workerData.options, now: () => workerData.at });
      else { db = new DatabaseSync(workerData.options.databasePath); db.exec('PRAGMA busy_timeout=15000'); }
      parentPort.postMessage({ ready: true });
      Atomics.wait(new Int32Array(workerData.gate), 0, 0);
      let allowed;
      try {
        if (budget) allowed = budget.reserve(workerData.request).allowed;
        else {
          db.exec('BEGIN IMMEDIATE');
          const used = db.prepare('SELECT COUNT(*) n,COALESCE(SUM(reserved_usd),0) cost FROM fusion_live_calls WHERE approval_ref=?').get(workerData.approval);
          allowed = used.n + 2 <= 400 && used.cost + 0.002 <= 20;
          if (allowed) for (const provider of ['deepseek','jev']) db.prepare('INSERT INTO fusion_live_calls VALUES(?,?,?,?,?,?,NULL,?)').run(workerData.approval,'old-worker-race',provider,'f'.repeat(64),0.001,'reserved',workerData.at/1000);
          db.exec('COMMIT');
        }
        parentPort.postMessage({ done: true, allowed });
      } finally { budget?.close(); db?.close(); }
    })().catch(error => { parentPort.postMessage({ error: error.code || 'WORKER_ERROR' }); process.exitCode = 1; });
  `, { eval: true, workerData: { kind, module: new URL('../backend/m028-existing-budget.mjs', import.meta.url).href,
    options: { databasePath: f.databasePath, authorizationPath: f.authorizationPath, expectedApprovalRef: APPROVAL },
    at: AT, gate, approval: APPROVAL, request: request('parallel-' + kind) } });
}

test('two connections racing a legacy two-provider reservation share the last record atomically', async t => {
  const f = fixture(t); f.seed(398);
  const before = receipts(f.db), gate = new SharedArrayBuffer(4);
  const workers = [concurrentWorker('bridge', f, gate), concurrentWorker('legacy', f, gate)];
  t.after(async () => { await Promise.all(workers.map(worker => worker.terminate())); });
  let ready = 0;
  const results = await Promise.all(workers.map(worker => new Promise((done, reject) => {
    let outcome;
    worker.on('message', message => {
      if (message.ready && ++ready === 2) { Atomics.store(new Int32Array(gate), 0, 1); Atomics.notify(new Int32Array(gate), 0, 2); }
      if (message.done) outcome = message.allowed;
      if (message.error) reject(Error(message.error));
    });
    worker.on('error', reject);
    worker.on('exit', code => {
      if (code !== 0 || typeof outcome !== 'boolean') reject(Error('WORKER_EXIT_' + code));
      else done(outcome);
    });
  })));
  assert.deepEqual(results.sort(), [false, true]);
  assert.equal(receipts(f.db).length, 400);
  assert.deepEqual(receipts(f.db).filter(row => row.event_id.startsWith('legacy-')), before);
  assert.equal(f.open({ readOnly: true }).status().remainingAnalysisRecords, 0);
});
