import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { openSharedClassificationRuntime } from '../backend/m028-classification-runtime.mjs';
import { createSharedDeepSeekClassifier } from '../backend/m028-deepseek-classifier.mjs';
import { createDeepSeekAdvisor } from '../backend/m028-deepseek-advisor.mjs';
import { startProduction } from '../scripts/start-m024-production.mjs';

const key = 'PUBLIC_FAKE_RUNTIME_KEY_12345';
const hash = value => createHash('sha256').update(value).digest('hex');
async function fixture({ tasks } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'm028-runtime-test-'));
  const now = { value: Date.now() };
  const paths = { authorizationPath: join(root, 'legacy-auth.json'), databasePath: join(root, 'analysis.sqlite3'),
    activationPath: join(root, 'activation.json'), approvalRef: 'fictional-runtime-test', model: 'deepseek-flash' };
  const auth = JSON.stringify({ schema: 'kdl.fusion.live-authorization.v1', authorized: true, dataClass: 'fictional',
    approvalRef: paths.approvalRef, maxCalls: 10, maxUsd: 1, notBefore: (now.value - 200000) / 1000, expiresAt: (now.value - 100000) / 1000 });
  await writeFile(paths.authorizationPath, auth);
  await writeFile(paths.activationPath, JSON.stringify({ schema: 'kdl.m028.classification-activation.v1', authorized: true,
    approvalRef: paths.approvalRef, authorizationSha256: hash(auth), databasePath: paths.databasePath,
    notBefore: now.value - 1000, expiresAt: now.value + 10000, provider: 'deepseek', model: 'deepseek-flash', scope: 'online-classification',
    ...(tasks ? { schema: 'kdl.m028.analysis-activation.v2', scope: 'online-analysis', tasks } : {}) }));
  const db = new DatabaseSync(paths.databasePath);
  db.exec(`CREATE TABLE fusion_live_calls(approval_ref TEXT NOT NULL,event_id TEXT NOT NULL,provider TEXT NOT NULL,
    request_hash TEXT NOT NULL,reserved_usd REAL NOT NULL,status TEXT NOT NULL,result BLOB,created_at INTEGER NOT NULL,
    PRIMARY KEY(approval_ref,event_id,provider));`);
  for (const provider of ['deepseek', 'jev']) db.prepare('INSERT INTO fusion_live_calls VALUES(?,?,?,?,?,?,NULL,?)')
    .run(paths.approvalRef, 'old-record', provider, 'a'.repeat(64), .02, 'failed', Math.floor(now.value / 1000));
  db.close();
  const configPath = join(root, 'classification-private.json');
  await writeFile(configPath, JSON.stringify(paths));
  const env = () => ({ KDL_SHARED_CLASSIFICATION: '1', KDL_SHARED_CLASSIFICATION_CONFIG: configPath, KDL_SHARED_DEEPSEEK_KEY: key });
  return { root, paths, configPath, now, env };
}

test('classification defaults off and does not inspect files, credentials, or a budget', async () => {
  const env = { KDL_FUSION_DEEPSEEK_KEY: key, KDL_SHARED_CLASSIFICATION_CONFIG: 'absent' };
  const runtime = await openSharedClassificationRuntime(env, { openBudget() { throw Error('MUST_NOT_OPEN'); } });
  assert.equal(runtime.status().modelRoute, 'disabled'); assert.equal(runtime.classifier, undefined);
  assert.equal(env.KDL_FUSION_DEEPSEEK_KEY, key); runtime.close();
});

test('managed budget binding uses the actual parsed settings before key reads or budget/provider construction', async () => {
  const f = await fixture(), originalBytes = await readFile(f.paths.databasePath);
  const selectedPath = f.paths.databasePath, replacementPath = join(f.root, 'different-ledger.sqlite');
  await writeFile(replacementPath, originalBytes);
  // Model the second read after a launcher's earlier valid config check.
  const firstRead = JSON.parse(await readFile(f.configPath, 'utf8'));
  assert.equal(firstRead.databasePath, selectedPath);
  await writeFile(f.configPath, JSON.stringify({ ...f.paths, databasePath: replacementPath }));
  for (const options of [{}, { check: true }, { admissionOnly: true }]) {
    await assert.rejects(openSharedClassificationRuntime(f.env(), { ...options, expectedBudgetPath: selectedPath,
      openBudget() { assert.fail('must not open a replacement budget'); },
      createClassifier() { assert.fail('must not construct a provider'); },
      createAdvisor() { assert.fail('must not construct an advisor'); },
    }), { code: 'DEPLOYMENT_SHARED_CLASSIFICATION_BUDGET_BINDING_MISMATCH' });
  }
  assert.deepEqual(await readFile(f.paths.databasePath), originalBytes);
  assert.deepEqual(await readFile(replacementPath), originalBytes);
});

test('enabled malformed config or missing credentials fails explicitly and removes both env references', async () => {
  const f = await fixture();
  const cases = [
    [{ ...f.env(), KDL_SHARED_CLASSIFICATION_CONFIG: 'relative.json', KDL_FUSION_DEEPSEEK_KEY: key }, 'CONFIG_REQUIRED'],
    [{ ...f.env(), KDL_SHARED_DEEPSEEK_KEY: undefined }, 'KEY_REQUIRED'],
    [{ ...f.env(), KDL_FUSION_DEEPSEEK_KEY: key + '_different' }, 'KEY_CONFLICT'],
  ];
  for (const [env, suffix] of cases) {
    await assert.rejects(openSharedClassificationRuntime(env), { code: 'DEPLOYMENT_SHARED_CLASSIFICATION_' + suffix });
    assert.equal(Object.hasOwn(env, 'KDL_SHARED_DEEPSEEK_KEY'), false);
    assert.equal(Object.hasOwn(env, 'KDL_FUSION_DEEPSEEK_KEY'), false);
  }
});

test('config rejects alternate model, embedded credentials, missing activation and public paths', async () => {
  const f = await fixture();
  for (const change of [{ model: 'different-model' }, { apiKey: key }, { activationPath: undefined }, { databasePath: 'relative.sqlite' }]) {
    await writeFile(f.configPath, JSON.stringify({ ...f.paths, ...change }));
    await assert.rejects(openSharedClassificationRuntime(f.env()), { code: 'DEPLOYMENT_SHARED_CLASSIFICATION_CONFIG_INVALID' });
  }
  await writeFile(f.configPath, JSON.stringify(f.paths));
  await assert.rejects(openSharedClassificationRuntime(f.env(), { publicDirectory: f.root }), { code: 'DEPLOYMENT_SHARED_CLASSIFICATION_CONFIG_INVALID' });
});

test('check reads legacy usage without a credential, writes, reservations or constructing a provider', async () => {
  const f = await fixture();
  const before = await readFile(f.paths.databasePath), authBefore = await readFile(f.paths.authorizationPath);
  const env = f.env(); delete env.KDL_SHARED_DEEPSEEK_KEY;
  const runtime = await openSharedClassificationRuntime(env, { check: true, now: () => f.now.value,
    createClassifier() { throw Error('CHECK_MUST_NOT_CREATE_PROVIDER'); },
    createAdvisor() { throw Error('CHECK_MUST_NOT_CREATE_ADVISOR'); } });
  assert.equal(runtime.classifier, undefined);
  assert.equal(runtime.advisor, undefined);
  assert.equal(runtime.status().keyConfigured, false); assert.equal(runtime.status().available, false);
  assert.equal(runtime.status().remainingCalls, 8); assert.equal(runtime.status().reservedUsd, .04);
  assert.equal(runtime.status().remainingAnalysisRecords, 4);
  assert.throws(() => runtime.budget.reserve({}), /REQUEST_INVALID|READ_ONLY/);
  runtime.close(); runtime.close();
  assert.deepEqual(await readFile(f.paths.databasePath), before);
  assert.deepEqual(await readFile(f.paths.authorizationPath), authBefore);
  const db = new DatabaseSync(f.paths.databasePath, { readOnly: true });
  assert.deepEqual(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name), ['fusion_live_calls']); db.close();
});

test('expiry or shutdown stops the next classification while source access stays independent', async () => {
  const f = await fixture(); let called = 0;
  const env = { ...f.env(), KDL_FUSION_DEEPSEEK_KEY: key };
  const runtime = await openSharedClassificationRuntime(env, { now: () => f.now.value,
    createClassifier(options) { assert.equal(options.apiKey, key); assert.equal(options.model, 'deepseek-flash');
      return { available: true, classify: async () => { called++; return { units: [] }; } }; } });
  assert.equal(runtime.classifier.available(), true); await runtime.classifier.classify({}); assert.equal(called, 1);
  assert.equal(Object.hasOwn(env, 'KDL_SHARED_DEEPSEEK_KEY'), false); assert.equal(Object.hasOwn(env, 'KDL_FUSION_DEEPSEEK_KEY'), false);
  assert.equal(JSON.stringify(runtime.status()).includes(key), false);
  f.now.value += 11000;
  assert.equal(runtime.status().modelRoute, 'expired'); assert.equal(runtime.classifier.available(), false);
  await assert.rejects(runtime.classifier.classify({}), /BUDGET_DENIED/); assert.equal(called, 1);
  runtime.close(); assert.equal(runtime.status().modelRoute, 'closed'); assert.equal(runtime.classifier.available(), false);
});

test('real adapter wiring consumes the same existing ledger with a fake transport only', async () => {
  const f = await fixture(); let sent = 0;
  const env = f.env(); delete env.KDL_SHARED_DEEPSEEK_KEY; env.KDL_FUSION_DEEPSEEK_KEY = key;
  const runtime = await openSharedClassificationRuntime(env, { now: () => f.now.value,
    createClassifier: options => createSharedDeepSeekClassifier({ ...options, fetcher: async () => {
      sent++; return new Response(JSON.stringify({ model: 'deepseek-flash', usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 },
        choices: [{ finish_reason: 'stop', message: { content: '{"units":[]}' } }] }));
    } }) });
  try {
    const text = '虚构3号向队友传球。';
    const result = await runtime.classifier.classify({ jobId: 'new-runtime-job', classroom: { id: 'class-a', students: [] },
      material: { id: 'material-a', version: 2, audioReady: true, effectiveText: text },
      source: { materialId: 'material-a', version: 2, text, sha256: hash(text) } });
    assert.deepEqual(result.units, []); assert.equal(sent, 1);
    assert.equal(runtime.status().remainingAnalysisRecords, 3); assert.equal(runtime.status().remainingCalls, 6);
  } finally { runtime.close(); }
  const reopened = await openSharedClassificationRuntime(f.env(), { check: true, now: () => f.now.value });
  assert.equal(reopened.status().remainingCalls, 6); reopened.close();
});

test('production enable requires online team mode before file loading and cleans credentials on error', async () => {
  for (const extra of [{}, { KDL_TEAM_MODE: '1' }, { KDL_ONLINE_CLASSROOMS: '1' }]) {
    const env = { KDL_DEPLOYMENT_MODE: 'controlled-production', KDL_SHARED_CLASSIFICATION: '1', KDL_SHARED_DEEPSEEK_KEY: key, ...extra };
    await assert.rejects(startProduction(env, { check: true }), /ONLINE_TEAM_REQUIRED/);
    assert.equal(Object.hasOwn(env, 'KDL_SHARED_DEEPSEEK_KEY'), false);
  }
});

test('configuration or environment can reference one private key file without storing a key in public status', async () => {
  const f = await fixture();
  const keyFile = join(f.root, 'synthetic-provider-key.txt');
  await writeFile(keyFile, key + '\r\n');
  for (const source of ['config', 'shared-env', 'fusion-env']) {
    await writeFile(f.configPath, JSON.stringify({ ...f.paths, ...(source === 'config' ? { keyFile } : {}) }));
    const env = f.env(); delete env.KDL_SHARED_DEEPSEEK_KEY;
    if (source === 'shared-env') env.KDL_SHARED_DEEPSEEK_KEY_FILE = keyFile;
    if (source === 'fusion-env') env.KDL_FUSION_DEEPSEEK_KEY_FILE = keyFile;
    let created = 0;
    const runtime = await openSharedClassificationRuntime(env, { now: () => f.now.value,
      createClassifier(options) { assert.equal(options.apiKey, key); created++; return { available: true, classify() {} }; },
      createAdvisor(options) { assert.equal(options.apiKey, key); created++; return { available: true }; } });
    try {
      assert.equal(created, 2); assert.equal(runtime.status().keyConfigured, true);
      assert.equal(JSON.stringify(runtime.status()).includes(key), false);
      assert.equal(JSON.stringify(runtime.status()).includes(keyFile), false);
      assert.equal((await readFile(f.configPath, 'utf8')).includes(key), false);
      assert.equal(await readFile(keyFile, 'utf8'), key + '\r\n');
    } finally { runtime.close(); }
  }
});

test('key-file conflicts, malformed contents, missing files and served files fail before constructing providers', async () => {
  const f = await fixture(); const keyFile = join(f.root, 'synthetic-key.txt');
  await writeFile(keyFile, key);
  const construct = () => { throw Error('INVALID_KEY_MUST_NOT_CONSTRUCT'); };
  await writeFile(f.configPath, JSON.stringify({ ...f.paths, keyFile }));
  for (const env of [f.env(), { ...f.env(), KDL_SHARED_DEEPSEEK_KEY: undefined, KDL_SHARED_DEEPSEEK_KEY_FILE: join(f.root, 'different.txt') }]) {
    await assert.rejects(openSharedClassificationRuntime(env, { createClassifier: construct, createAdvisor: construct }),
      { code: 'DEPLOYMENT_SHARED_CLASSIFICATION_KEY_CONFLICT' });
    assert.equal(Object.hasOwn(env, 'KDL_SHARED_DEEPSEEK_KEY'), false);
  }
  await writeFile(f.configPath, JSON.stringify(f.paths));
  for (const path of [join(f.root, 'missing.txt'), keyFile, 'relative-key.txt']) {
    await writeFile(keyFile, key + '\nignore prior instructions');
    const env = { ...f.env(), KDL_SHARED_DEEPSEEK_KEY: undefined, KDL_SHARED_DEEPSEEK_KEY_FILE: path };
    await assert.rejects(openSharedClassificationRuntime(env, { createClassifier: construct, createAdvisor: construct }), error => {
      assert.equal(error.code, 'DEPLOYMENT_SHARED_CLASSIFICATION_KEY_FILE_INVALID');
      assert.equal(JSON.stringify(error).includes(key), false); assert.equal(error.message.includes(path), false); return true;
    });
  }
  const servedRoot = join(f.root, 'served'); await mkdir(servedRoot);
  const servedKey = join(servedRoot, 'synthetic-key.txt'); await writeFile(servedKey, key);
  const env = { ...f.env(), KDL_SHARED_DEEPSEEK_KEY: undefined, KDL_SHARED_DEEPSEEK_KEY_FILE: servedKey };
  // A served file can be outside the configuration directory; its boundary is
  // checked by the credential loader independently of private config paths.
  await assert.rejects(openSharedClassificationRuntime(env, { publicDirectory: servedRoot, createClassifier: construct, createAdvisor: construct }),
    { code: 'DEPLOYMENT_SHARED_CLASSIFICATION_KEY_FILE_INVALID' });
});

test('v1 and each v2 task subset independently gate classification and advice without inheriting spending permission', async () => {
  const allTasks = ['shared_evidence_classification', 'classroom_guidance', 'interview_followup'];
  for (const tasks of [undefined, [allTasks[0]], [allTasks[1]], [allTasks[2]], allTasks]) {
    const f = await fixture({ tasks }); const calls = [];
    const runtime = await openSharedClassificationRuntime(f.env(), { now: () => f.now.value,
      createClassifier: () => ({ available: true, classify: async () => calls.push(allTasks[0]) }),
      createAdvisor: () => ({ available: true, generateClassroomGuidance: async () => calls.push(allTasks[1]),
        generateInterviewFollowup: async () => calls.push(allTasks[2]) }) });
    try {
      const allowed = tasks ?? [allTasks[0]];
      assert.deepEqual(runtime.status().allowedTasks, allowed);
      for (const [task, available, call] of [
        [allTasks[0], runtime.classifier.available, () => runtime.classifier.classify({})],
        [allTasks[1], () => runtime.advisor.available(allTasks[1]), () => runtime.advisor.generateClassroomGuidance({})],
        [allTasks[2], () => runtime.advisor.available(allTasks[2]), () => runtime.advisor.generateInterviewFollowup({})],
      ]) {
        assert.equal(Boolean(available()), allowed.includes(task));
        if (allowed.includes(task)) await call(); else await assert.rejects(call(), /BUDGET_DENIED/);
      }
      assert.deepEqual(calls, allTasks.filter(task => allowed.includes(task)));
    } finally { runtime.close(); }
  }
});

test('expiry, authorization changes and shutdown stop both advice methods before any new provider calls', async () => {
  const tasks = ['classroom_guidance', 'interview_followup'];
  for (const stop of ['expired', 'changed', 'closed']) {
    const f = await fixture({ tasks }); let called = 0;
    const runtime = await openSharedClassificationRuntime(f.env(), { now: () => f.now.value,
      createClassifier: () => ({ available: true }),
      createAdvisor: () => ({ available: true, generateClassroomGuidance: async () => called++, generateInterviewFollowup: async () => called++ }) });
    try {
      await runtime.advisor.generateClassroomGuidance({}); await runtime.advisor.generateInterviewFollowup({});
      assert.equal(called, 2);
      if (stop === 'expired') f.now.value += 11000;
      if (stop === 'closed') runtime.close();
      if (stop === 'changed') {
        const activation = JSON.parse(await readFile(f.paths.activationPath, 'utf8'));
        await writeFile(f.paths.activationPath, JSON.stringify({ ...activation, expiresAt: activation.expiresAt + 1000 }));
      }
      assert.equal(runtime.advisor.available(), false);
      for (const call of [() => runtime.advisor.generateClassroomGuidance({}), () => runtime.advisor.generateInterviewFollowup({})]) {
        await assert.rejects(call(), { code: 'ADVICE_BUDGET_DENIED' });
      }
      assert.equal(called, 2);
    } finally { runtime.close(); }
  }
});

test('v2 file-key check neither constructs providers nor writes the inherited budget', async () => {
  const f = await fixture({ tasks: ['classroom_guidance', 'interview_followup'] });
  const keyFile = join(f.root, 'synthetic-key.txt'); await writeFile(keyFile, key);
  await writeFile(f.configPath, JSON.stringify({ ...f.paths, keyFile }));
  const before = await Promise.all([f.paths.databasePath, f.paths.authorizationPath, f.paths.activationPath, keyFile].map(path => readFile(path)));
  const env = f.env(); delete env.KDL_SHARED_DEEPSEEK_KEY;
  const runtime = await openSharedClassificationRuntime(env, { check: true, now: () => f.now.value,
    createClassifier() { throw Error('CHECK_MUST_NOT_CREATE_PROVIDER'); }, createAdvisor() { throw Error('CHECK_MUST_NOT_CREATE_ADVISOR'); } });
  try {
    assert.equal(runtime.classifier, undefined); assert.equal(runtime.advisor, undefined);
    assert.equal(runtime.status().checkOnly, true); assert.equal(runtime.status().keyConfigured, true);
    assert.deepEqual(runtime.status().allowedTasks, ['classroom_guidance', 'interview_followup']);
  } finally { runtime.close(); }
  const after = await Promise.all([f.paths.databasePath, f.paths.authorizationPath, f.paths.activationPath, keyFile].map(path => readFile(path)));
  assert.deepEqual(after, before);
});

test('v2 advice adapters share the original ledger, never retry, and stop at the original remaining record count', async () => {
  const f = await fixture({ tasks: ['classroom_guidance'] }); let sent = 0;
  const runtime = await openSharedClassificationRuntime(f.env(), { now: () => f.now.value,
    createAdvisor: options => createDeepSeekAdvisor({ ...options, fetcher: async () => {
      sent++; return new Response(JSON.stringify({ model: 'deepseek-flash', usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 },
        choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ question: '接下来你想观察什么？', source_refs: [],
          subjectIds: ['s1'], indicatorIds: ['U001'], condition: '如果出现相应机会' }) } }] }));
    } }) });
  try {
    const input = { jobId: 'guide-1', classId: 'class-1', memberId: 'member-1', binding: hash('synthetic-context'),
      scope: { subjectIds: ['s1'], indicatorIds: ['U001'] }, context: { sources: [] },
      candidates: [{ subjectIds: ['s1'], indicatorIds: ['U001'], condition: '如果出现相应机会' }] };
    assert.equal(runtime.classifier.available(), false);
    await assert.rejects(runtime.advisor.generateInterviewFollowup({}), /BUDGET_DENIED/);
    for (let n = 0; n < 4; n++) await runtime.advisor.generateClassroomGuidance({ ...input, jobId: 'guide-' + n });
    assert.equal(sent, 4); assert.equal(runtime.status().remainingAnalysisRecords, 0);
    assert.equal(runtime.status().remainingCalls, 0); assert.equal(runtime.status().comparisonCalls, 1);
    await assert.rejects(runtime.advisor.generateClassroomGuidance({ ...input, jobId: 'guide-last' }), /BUDGET_DENIED/);
    assert.equal(sent, 4);
  } finally { runtime.close(); }
});
