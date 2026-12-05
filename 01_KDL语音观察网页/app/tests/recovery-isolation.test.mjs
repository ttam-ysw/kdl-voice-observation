import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, mkdir, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectionRecoveryHoldName, createCollectionRecoveryHold, verifyCollectionRecoveryHold, assertCollectionRecoveryNotIsolated } from '../backend/core/recovery-isolation.mjs';
import { beginCollectionWrite, assertCollectionAdmission, joinCollectionWriters, openWriterMaintenance } from '../backend/core/writer-maintenance.mjs';
import { assertUnmanagedLegacyWriteDirectory } from '../backend/legacy-write-admission.mjs';
import { openExistingAnalysisBudget } from '../backend/m028-existing-budget.mjs';
import { openSharedClassificationRuntime } from '../backend/m028-classification-runtime.mjs';

const pin = 'a'.repeat(64), hash = value => createHash('sha256').update(value).digest('hex');
async function setup({ hold = true } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'kdl-fictional-recovery-isolation-6e-')), root = join(home, 'cold-restore');
  await mkdir(root);
  if (hold) await createCollectionRecoveryHold({ directory: root, sourceManifestSha256: pin, kind: 'backend' });
  const state = join(root, 'state'), budget = join(root, 'budget'); await mkdir(state); await mkdir(budget);
  await writeFile(join(state, 'authorization.json'), JSON.stringify({ authorized: true, maxCalls: 20, remaining: 9, originalOperationId: 'original-unknown-operation' }));
  const ledger = join(budget, 'ledger.sqlite'), db = new DatabaseSync(ledger);
  try { db.exec('CREATE TABLE charges(operation_id TEXT PRIMARY KEY,status TEXT,amount REAL)'); db.prepare('INSERT INTO charges VALUES(?,?,?)').run('original-unknown-operation', 'unknown', 0.125); } finally { db.close(); }
  return { home, root, state, budget, ledger };
}
async function tree(directory, prefix = '') {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const name = prefix + entry.name, file = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await tree(file, name + '/'));
    else files.push([name, hash(await readFile(file))]);
  }
  return files.sort((a, b) => a[0].localeCompare(b[0]));
}
function rejected(action) { assert.throws(action, { code: 'COLLECTION_RECOVERY_ISOLATED' }); }

test('ordinary directories keep historical admission while cold state, budget and missing descendants refuse it', async () => {
  const f = await setup(), before = await tree(f.root);
  assertCollectionRecoveryNotIsolated(f.home);
  for (const path of [f.root, f.state, f.ledger, join(f.state, 'not-created', 'nested.sqlite')]) rejected(() => assertCollectionRecoveryNotIsolated(path));
  for (const action of [() => beginCollectionWrite(f.state), () => assertCollectionAdmission(f.state), () => joinCollectionWriters(f.state, 'new-owner'), () => assertUnmanagedLegacyWriteDirectory(f.state), () => openWriterMaintenance({ inventory: { stateDirectory: f.state }, dataNamespace: 'fictional', origin: 'https://fictional.invalid' })]) rejected(action);
  assert.deepEqual(await tree(f.root), before);
});

test('damaged or caller-written holds still deny admission and cannot become a stopped assertion', async () => {
  const f = await setup(); await writeFile(join(f.root, collectionRecoveryHoldName), '{"authorityRestored":true,"stopped":true}');
  const before = await tree(f.root); rejected(() => assertCollectionAdmission(f.state));
  await assert.rejects(verifyCollectionRecoveryHold({ directory: f.root, sourceManifestSha256: pin, kind: 'backend' }), { code: 'RECOVERY_ISOLATION_HOLD_INVALID' });
  assert.deepEqual(await tree(f.root), before);
});

test('cohort and backend holds coexist and the physical ancestors of a directory alias stay isolated', async () => {
  const home = await mkdtemp(join(tmpdir(), 'kdl-fictional-recovery-nested-6e-')), root = join(home, 'cohort'); await mkdir(root);
  await createCollectionRecoveryHold({ directory: root, sourceManifestSha256: pin, kind: 'cohort' });
  const child = join(root, 'backend-restore'); await mkdir(child); await createCollectionRecoveryHold({ directory: child, sourceManifestSha256: pin, kind: 'backend' });
  const state = join(child, 'state'); await mkdir(state);
  const alias = join(home, 'state-alias'); await symlink(state, alias, process.platform === 'win32' ? 'junction' : 'dir');
  rejected(() => assertCollectionRecoveryNotIsolated(alias)); rejected(() => beginCollectionWrite(join(alias, 'nested')));
  assert.equal((await verifyCollectionRecoveryHold({ directory: child, sourceManifestSha256: pin, kind: 'backend' })).authorityRestored, false);
});

test('direct budget and classification factories refuse recovered paths before provider or allowance initialization', async () => {
  const f = await setup();
  // Configuration path validation requires existing files. Keep this fixture
  // otherwise admissible so the assertion exercises recovery isolation itself.
  await writeFile(join(f.budget,'authorization.json'),'{}');
  await writeFile(join(f.budget,'activation.json'),'{}');
  const before = await tree(f.root);
  rejected(() => openExistingAnalysisBudget({ databasePath: f.ledger, authorizationPath: join(f.budget, 'authorization.json'), expectedApprovalRef: 'fictional' }));
  const configPath = join(f.home, 'original-settings.json'); await writeFile(configPath, JSON.stringify({ databasePath: f.ledger, authorizationPath: join(f.budget, 'authorization.json'), activationPath: join(f.budget, 'activation.json'), approvalRef: 'fictional', model: 'deepseek-flash' }));
  let providerCalls = 0;
  await assert.rejects(openSharedClassificationRuntime({ KDL_SHARED_CLASSIFICATION: '1', KDL_SHARED_CLASSIFICATION_CONFIG: configPath }, {
    openBudget() { providerCalls++; throw Error('MUST_NOT_OPEN_BUDGET'); },
    createClassifier() { providerCalls++; throw Error('MUST_NOT_CREATE_PROVIDER'); },
    createAdvisor() { providerCalls++; throw Error('MUST_NOT_CREATE_PROVIDER'); },
  }), {code:'COLLECTION_RECOVERY_ISOLATED'});
  assert.equal(providerCalls, 0); assert.deepEqual(await tree(f.root), before);
});

async function actualEntry(f, role, team = true) {
  const module = new URL(role === 'worker' ? '../scripts/start-collection-worker.mjs' : '../scripts/start-m024-production.mjs', import.meta.url).href;
  const env = { KDL_DEPLOYMENT_MODE: 'controlled-production', KDL_DEPLOYMENT_ORIGIN: 'https://fictional.invalid:8443', KDL_DEPLOYMENT_PORT: '8443', KDL_DEPLOYMENT_STATE_DIR: f.state,
    KDL_DEPLOYMENT_BUILD_DIR: join(f.home, 'public'), KDL_DEPLOYMENT_AUTH_FILE: join(f.state, 'authorization.json'), KDL_DEPLOYMENT_CERT_FILE: join(f.home, 'never-read-certificate.pem'), KDL_DEPLOYMENT_KEY_FILE: join(f.home, 'never-read-private-key.pem'),
    KDL_TEAM_MODE: team ? '1' : '0', KDL_ONLINE_CLASSROOMS: team ? '1' : '0', KDL_TASK_EXECUTION: role === 'worker' ? 'external' : 'inline', KDL_SHARED_CLASSIFICATION: role === 'worker' ? '1' : '0',
    KDL_ASR_ENABLE: '1', KDL_ASR_PROVIDER: 'aliyun', KDL_ASR_API_KEY: 'fictional-asr-only-00000000000', KDL_ASR_CLIENT_TOKEN: 'fictional-client-token-000000000000000', KDL_ASR_FFMPEG: process.execPath, KDL_ASR_FFPROBE: process.execPath };
  const code = `import http from 'node:http';import https from 'node:https';let calls=0;globalThis.fetch=()=>{calls++;throw Error('FORBIDDEN_NETWORK');};for(const m of [http,https])for(const name of ['request','createServer'])m[name]=()=>{calls++;throw Error('FORBIDDEN_NETWORK');};const mod=await import(${JSON.stringify(module)});try{await mod.${role === 'worker' ? 'startCollectionWorker' : 'startProduction'}(${JSON.stringify(env)});console.log(JSON.stringify({started:true,calls}));}catch(error){console.log(JSON.stringify({started:false,code:error.code??error.message,calls}));}`;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', code], { env: { NODE_NO_WARNINGS: '1' }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = ''; const timer = setTimeout(() => { child.kill(); reject(Error('FICTIONAL_ENTRY_TIMEOUT')); }, 10000);
    child.stdout.on('data', value => { stdout += value; }); child.stderr.on('data', value => { stderr += value; });
    child.once('error', error => { clearTimeout(timer); reject(error); }); child.once('close', code => { clearTimeout(timer); try { assert.equal(code, 0, stderr); resolve(JSON.parse(stdout)); } catch (error) { reject(error); } });
  });
}
for (const [role, team] of [['host', true], ['host', false], ['worker', true]]) test(`actual ${role} ${team ? 'team' : 'legacy'} startup refuses a cold restore before any listener or provider`, async () => {
  const f = await setup(), before = await tree(f.root), result = await actualEntry(f, role, team);
  assert.deepEqual(result, { started: false, code: 'COLLECTION_RECOVERY_ISOLATED', calls: 0 }); assert.deepEqual(await tree(f.root), before);
});
