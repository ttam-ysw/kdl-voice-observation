import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import * as modernRuntime from '../backend/m028-classification-runtime.mjs';
import * as modernSecrets from '../backend/m028-secret-files.mjs';

const SHA = {
  runtime: '81c701f5cd9a197891a77bcfc056cc12f58dd3edc61af8636ee6a33820e80946',
  secrets: '79fbe6e3968fe257ad82dab675ccf7376e76dd8730dc7495f5b79994ccae7ebd',
};
const key = 'SYNTHETIC_TYPES_ONLY_NEVER_A_PROVIDER_KEY_0123456789', AT = 1900000000000;
const hash = value => createHash('sha256').update(value).digest('hex');
const skip = process.env.KDL_DEPLOYMENT_PRE_TYPES_DIRECTORY ? false : 'Requires the hash-verified deployment pre-types snapshot directory.';
async function oldModule(kind) {
  const bytes = await readFile(join(process.env.KDL_DEPLOYMENT_PRE_TYPES_DIRECTORY, SHA[kind] + '.bin'));
  assert.equal(hash(bytes), SHA[kind], 'Must execute the recorded pre-types source');
  let source = bytes.toString('utf8');
  if (kind === 'runtime') {
    for (const dependency of ['../scripts/files.mjs', './m028-deepseek-classifier.mjs', './m028-deepseek-advisor.mjs', './m028-secret-files.mjs', './m028-existing-budget.mjs']) {
      source = source.replaceAll("'" + dependency + "'", JSON.stringify(new URL(dependency, new URL('../backend/', import.meta.url)).href));
    }
  } else {
    // Preserve the original repository-root exclusion when executing the old
    // source from a data URL. This substitutes its original module location only.
    assert.equal(source.split('import.meta.url').length - 1, 1);
    source = source.replace('import.meta.url', JSON.stringify(new URL('../backend/m028-secret-files.mjs', import.meta.url).href));
  }
  return import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
}
const observed = async action => { try { return { value: await action() }; } catch (error) { return { error: {
  name: error.name, code: error.code, message: error.message,
  exposedFields: ['path', 'cause', 'stdout', 'stderr'].filter(field => Object.hasOwn(error, field)),
} }; } };
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'kdl-classification-types-fictional-'));
  const settings = { authorizationPath: join(root, 'authorization.json'), databasePath: join(root, 'ledger.sqlite'),
    activationPath: join(root, 'activation.json'), approvalRef: 'fictional-types-runtime', model: 'deepseek-flash' };
  const auth = JSON.stringify({ schema: 'kdl.fusion.live-authorization.v1', authorized: true, dataClass: 'fictional',
    approvalRef: settings.approvalRef, maxCalls: 6, maxUsd: 1, notBefore: AT / 1000 - 60, expiresAt: AT / 1000 + 3600 });
  await writeFile(settings.authorizationPath, auth);
  await writeFile(settings.activationPath, JSON.stringify({ schema: 'kdl.m028.analysis-activation.v2', authorized: true,
    approvalRef: settings.approvalRef, authorizationSha256: hash(auth), databasePath: settings.databasePath,
    notBefore: AT - 1000, expiresAt: AT + 10000, provider: 'deepseek', model: 'deepseek-flash', scope: 'online-analysis',
    tasks: ['shared_evidence_classification', 'classroom_guidance', 'interview_followup'] }));
  const db = new DatabaseSync(settings.databasePath);
  db.exec(`CREATE TABLE fusion_live_calls(approval_ref TEXT NOT NULL,event_id TEXT NOT NULL,provider TEXT NOT NULL,
    request_hash TEXT NOT NULL,reserved_usd REAL NOT NULL,status TEXT NOT NULL,result BLOB,created_at INTEGER NOT NULL,
    PRIMARY KEY(approval_ref,event_id,provider))`);
  for (const provider of ['deepseek', 'jev']) db.prepare('INSERT INTO fusion_live_calls VALUES(?,?,?,?,?,?,?,?)')
    .run(settings.approvalRef, 'original-fictional', provider, 'a'.repeat(64), .02, 'outcome_unknown', Buffer.from('fictional-retained-result'), AT / 1000 - 30);
  db.close();
  const configPath = join(root, 'classification-private.json'); await writeFile(configPath, JSON.stringify(settings));
  return { root, settings, configPath, env: () => ({ KDL_SHARED_CLASSIFICATION: '1', KDL_SHARED_CLASSIFICATION_CONFIG: configPath, KDL_SHARED_DEEPSEEK_KEY: key }) };
}

test('disabled and invalid activation settings preserve key consumption and error outcomes', { skip }, async () => {
  const before = await oldModule('runtime');
  for (const setting of [undefined, '0', '2', true, 1, null, '1']) {
    const runs = [];
    for (const module of [before, modernRuntime]) {
      const env = { KDL_SHARED_CLASSIFICATION: setting, KDL_SHARED_CLASSIFICATION_CONFIG: 'fictional-relative', KDL_SHARED_DEEPSEEK_KEY: key, KDL_FUSION_DEEPSEEK_KEY: key };
      const result = await observed(async () => {
        const runtime = await module.openSharedClassificationRuntime(env, { openBudget() { throw Error('NO_BUDGET_ALLOWED'); } });
        const status = runtime.status(); runtime.close(); runtime.close(); return status;
      });
      runs.push({ result, env });
    }
    assert.deepEqual(runs[1], runs[0]);
  }
});

test('runtime wrappers preserve getter reads, authorization gates, method receivers, and cleanup with synthetic injections only', { skip }, async () => {
  const before = await oldModule('runtime'), f = await fixture();
  const execute = async module => {
    const trace = [], rawEnv = f.env(), env = new Proxy(rawEnv, {
      get(target, property, receiver) { trace.push('env.get:' + String(property)); return Reflect.get(target, property, receiver); },
      deleteProperty(target, property) { trace.push('env.delete:' + String(property)); return Reflect.deleteProperty(target, property); },
    });
    let route = 'enabled';
    const budget = { status() { trace.push('budget.status'); return { modelRoute: route, allowedTasks: ['shared_evidence_classification', 'classroom_guidance', 'interview_followup'], remainingCalls: 4 }; },
      reserve() { throw Error('NO_RESERVATION_ALLOWED'); }, settle() { throw Error('NO_SETTLEMENT_ALLOWED'); }, close() { trace.push('budget.close'); } };
    const provider = { get available() { trace.push('provider.available'); return true; }, async classify(input) { assert.equal(this, provider); trace.push('provider.classify'); return { units: [], echoed: input }; } };
    const advice = { get available() { trace.push('advice.available'); return true; },
      async generateClassroomGuidance(input) { assert.equal(this, advice); trace.push('advice.classroom'); return { echoed: input }; },
      async generateInterviewFollowup(input) { assert.equal(this, advice); trace.push('advice.interview'); return { echoed: input }; } };
    const runtime = await module.openSharedClassificationRuntime(env, { now: () => AT,
      openBudget(options) { trace.push(['budget.open', options.readOnly, options.expectedApprovalRef]); return budget; },
      createClassifier(options) { assert.equal(options.apiKey, key); trace.push('provider.create'); return provider; },
      createAdvisor(options) { assert.equal(options.apiKey, key); trace.push('advice.create'); return advice; } });
    const initial = runtime.status(), canClassify = runtime.classifier.available();
    const classified = await runtime.classifier.classify({ fictional: 'classification-payload' });
    const guided = await runtime.advisor.generateClassroomGuidance({ fictional: 'guidance-payload' });
    const followed = await runtime.advisor.generateInterviewFollowup({ fictional: 'followup-payload' });
    route = 'expired';
    const deniedClassification = await observed(() => runtime.classifier.classify({ fictional: 'expired' }));
    const deniedAdvice = await observed(() => runtime.advisor.generateClassroomGuidance({ fictional: 'expired' }));
    runtime.close(); runtime.close();
    const closed = runtime.status(), afterClose = await observed(() => runtime.classifier.classify({ fictional: 'closed' }));
    assert.equal(JSON.stringify([initial, closed]).includes(key), false);
    assert.equal(Object.hasOwn(rawEnv, 'KDL_SHARED_DEEPSEEK_KEY'), false);
    assert.equal(Object.hasOwn(rawEnv, 'KDL_FUSION_DEEPSEEK_KEY'), false);
    return { trace, initial, canClassify, classified, guided, followed, deniedClassification, deniedAdvice, closed, afterClose };
  };
  assert.deepEqual(await execute(modernRuntime), await execute(before));
});

test('check-only runtime retains original ledger and authorization bytes without creating providers or allowance', { skip }, async () => {
  const before = await oldModule('runtime'), f = await fixture();
  const files = [f.settings.databasePath, f.settings.authorizationPath, f.settings.activationPath, f.configPath];
  const bytes = await Promise.all(files.map(path => readFile(path)));
  const statuses = [];
  for (const module of [before, modernRuntime]) {
    const env = f.env(); delete env.KDL_SHARED_DEEPSEEK_KEY;
    const runtime = await module.openSharedClassificationRuntime(env, { check: true, now: () => AT,
      createClassifier() { throw Error('CHECK_CANNOT_CREATE_CLASSIFIER'); }, createAdvisor() { throw Error('CHECK_CANNOT_CREATE_ADVISOR'); } });
    statuses.push(runtime.status()); assert.equal(runtime.classifier, undefined); assert.equal(runtime.advisor, undefined);
    assert.equal(runtime.status().remainingCalls, 4); assert.equal(runtime.status().remainingAnalysisRecords, 2);
    assert.equal(runtime.status().keyConfigured, false); runtime.close();
  }
  assert.deepEqual(statuses[1], statuses[0]);
  assert.deepEqual(await Promise.all(files.map(path => readFile(path))), bytes);
});

test('configuration errors and private key-file routing retain old guarded outcomes before any factory call', { skip }, async () => {
  const before = await oldModule('runtime'), f = await fixture(), fakePath = join(f.root, 'synthetic-key.txt');
  await writeFile(fakePath, key + '\r\n');
  for (const changes of [{ model: 'other-model' }, { apiKey: key }, { activationPath: undefined }, { authorizationPath: f.settings.databasePath }, { keyFile: 'relative-key' }]) {
    await writeFile(f.configPath, JSON.stringify({ ...f.settings, ...changes }));
    const results = [];
    for (const module of [before, modernRuntime]) results.push(await observed(() => module.openSharedClassificationRuntime(f.env(), {
      check: true, now: () => AT, createClassifier() { throw Error('NO_CLASSIFIER_ALLOWED'); }, createAdvisor() { throw Error('NO_ADVISOR_ALLOWED'); },
    })));
    assert.deepEqual(results[1], results[0]); assert.equal(results[1].error.code, 'DEPLOYMENT_SHARED_CLASSIFICATION_CONFIG_INVALID');
  }
  await writeFile(f.configPath, JSON.stringify({ ...f.settings, keyFile: fakePath }));
  const statuses = [];
  for (const module of [before, modernRuntime]) {
    const env = f.env(); delete env.KDL_SHARED_DEEPSEEK_KEY;
    const runtime = await module.openSharedClassificationRuntime(env, { check: true, now: () => AT });
    statuses.push(runtime.status()); assert.equal(runtime.status().keyConfigured, true); runtime.close();
  }
  assert.deepEqual(statuses[1], statuses[0]); assert.equal(await readFile(fakePath, 'utf8'), key + '\r\n');
});

test('environment key consumption preserves unknown inputs, accessor rejection and nonconfigurable failures', { skip }, async () => {
  const before = await oldModule('secrets');
  for (const [name, provider, value, attributes] of [
    ['KDL_SHARED_DEEPSEEK_KEY', 'deepseek', key], ['KDL_DOUBAO_API_KEY', 'doubao', key], ['JEV_API_KEY', 'jev', key],
    ['KDL_SHARED_DEEPSEEK_KEY', 'deepseek', undefined], ['KDL_SHARED_DEEPSEEK_KEY', 'deepseek', 'short'],
    ['KDL_SHARED_DEEPSEEK_KEY', 'deepseek', key + '\n'], ['KDL_SHARED_DEEPSEEK_KEY', 'unknown', key],
    ['unrelated', 'deepseek', key], ['KDL_SHARED_DEEPSEEK_KEY', 'deepseek', key, 'accessor'],
    ['KDL_SHARED_DEEPSEEK_KEY', 'deepseek', key, 'fixed'], [Symbol('unknown-name'), 'deepseek', key],
  ]) {
    const runs = [];
    for (const module of [before, modernSecrets]) {
      let getterCalls = 0;
      const env = { unrelated: 'preserved' };
      Object.defineProperty(env, name, attributes === 'accessor' ? { enumerable: true, configurable: true, get() { getterCalls++; return value; } }
        : { value, enumerable: true, writable: true, configurable: attributes !== 'fixed' });
      const result = await observed(() => module.takeProviderKeyFromEnv(name, { provider, env }));
      runs.push({ result, getterCalls, present: Object.hasOwn(env, name), unrelated: env.unrelated });
    }
    assert.deepEqual(runs[1], runs[0]); assert.equal(runs[1].getterCalls, 0);
  }
});

test('synthetic credential files preserve UTF8 acceptance, generic rejection and repository/served-root exclusions', { skip, timeout: 120000 }, async () => {
  const before = await oldModule('secrets'), root = await mkdtemp(join(tmpdir(), 'kdl-secret-types-fictional-')), path = join(root, 'synthetic-only.txt');
  for (const [value, provider] of [[Buffer.from('\uFEFF' + key + '\r\n'), 'deepseek'], ['JEV API Key：' + key, 'jev'],
    ['API Key:\n' + key, 'jev'], [key + '\nsecond-value', 'jev'], [Buffer.from([0xc3, 0x28]), 'deepseek'], ['X'.repeat(8193), 'deepseek']]) {
    await writeFile(path, value); const bytes = await readFile(path), results = [];
    for (const module of [before, modernSecrets]) results.push(await observed(() => module.readProviderKeyFile(path, { provider })));
    assert.deepEqual(results[1], results[0]); assert.deepEqual(await readFile(path), bytes);
  }
  await writeFile(path, key);
  for (const [candidate, options] of [['relative-file', { provider: 'deepseek' }], [path, { provider: 'deepseek', forbiddenRoots: [root] }],
    [resolve(fileURLToPath(new URL('../../../', import.meta.url))), { provider: 'deepseek' }], [path, { provider: 'unknown' }]]) {
    const results = [];
    for (const module of [before, modernSecrets]) results.push(await observed(() => module.readProviderKeyFile(candidate, options)));
    assert.deepEqual(results[1], results[0]); assert.equal(results[1].error.code, 'PROVIDER_KEY_FILE_INVALID');
  }
});
