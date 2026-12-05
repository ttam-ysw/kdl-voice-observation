import { readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkBackendTypes } from './check-backend-types.mjs';
import { verifyCollectionBackend } from './verify-collection-backend.mjs';
import { rehearsalCertificate } from './m023-certificate.mjs';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const compatibilityTests = ['tests/shared-store-type-migration.test.mjs',
  'tests/asr-contract-type-compatibility.test.mjs', 'tests/online-store-type-migration.test.mjs'];
const baselines = [
  ['KDL_SHARED_PRE_TYPES_SOURCE', 'dfc4089b5751eb69cec173e4cb1d5328b6faba74556e154416e827c9ade35fad'],
  ['KDL_ASR_PRE_TYPES_SOURCE', '34f64a4c73fcdbf37ffdf98594b950dd0373248f126611f56778ab55e3acfb5a'],
  ['KDL_ONLINE_PRE_TYPES_SOURCE', '94177679fa46734b0a22211cb0cb9d59244dae5fd847914320a581cf292daadb'],
];
const fail = code => { throw Object.assign(Error(code), { code }); };
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const sources = path => readdirSync(path, { withFileTypes: true }).flatMap(entry => entry.isDirectory()
  ? sources(join(path, entry.name)) : [join(path, entry.name)]);

export async function verifySharedStoreTypes() {
  for (const [name, expected] of baselines) {
    const path = process.env[name];
    if (!path || hash(path) !== expected) fail('IMMUTABLE_BASELINE_REQUIRED_' + name);
  }
  // Validate the isolated test certificate without printing key material.
  await rehearsalCertificate();
  const startedAt = new Date().toISOString();
  const output = join(app, 'evidence', 'shared-store-types-' + startedAt.replace(/[:.]/g, '-'));
  mkdirSync(output);
  const types = checkBackendTypes();
  const inputs = [...new Set([...types.inputs.map(entry => entry.path), ...compatibilityTests,
    'scripts/verify-shared-store-types.mjs', 'scripts/verify-collection-backend.mjs', 'scripts/check-frontend-stack.mjs',
    'scripts/m023-certificate.mjs', 'tsconfig.pilot.json', 'vite.pilot.config.mjs',
    ...sources(join(app, 'frontend-pilot/src')).map(path => relative(app, path).replaceAll('\\', '/'))])].sort();
  const before = inputs.map(path => ({ path, sha256: hash(join(app, path)) }));
  writeFileSync(join(output, 'backend-types.json'), JSON.stringify(types, null, 2) + '\n');
  const run = (args, label) => {
    const result = spawnSync(process.execPath, args, { cwd: app, env: process.env, encoding: 'utf8',
      windowsHide: true, timeout: 180000, maxBuffer: 8 * 1024 * 1024 });
    writeFileSync(join(output, label + '.stdout.txt'), result.stdout ?? '', 'utf8');
    writeFileSync(join(output, label + '.stderr.txt'), result.stderr ?? '', 'utf8');
    return result;
  };
  const compatibility = run(['--test', '--test-concurrency=1', '--test-reporter=tap', ...compatibilityTests], 'compatibility');
  const count = name => Number((compatibility.stdout ?? '').match(new RegExp('# ' + name + ' ([0-9]+)'))?.[1] ?? 0);
  const runtime = verifyCollectionBackend();
  const frontend = run(['scripts/check-frontend-stack.mjs', '--require-pilot'], 'frontend');
  const changedDuringRun = before.filter(entry => hash(join(app, entry.path)) !== entry.sha256).map(entry => entry.path);
  const runtimeSourceChanges = runtime.report.dependencies.filter(entry => hash(join(app, entry.path)) !== entry.sha256).map(entry => entry.path);
  const baselineChanges = baselines.filter(([name, expected]) => hash(process.env[name]) !== expected).map(([name]) => name);
  const report = { schema: 'kdl.collection.shared-store-types.verification.v1', startedAt, finishedAt: new Date().toISOString(),
    nodeVersion: process.versions.node,
    passed: types.status === 'BACKEND_TYPES_PASSED' && compatibility.status === 0 && count('tests') > 0 && count('skipped') === 0
      && runtime.report.passed && frontend.status === 0 && !changedDuringRun.length && !runtimeSourceChanges.length && !baselineChanges.length,
    types: { status: types.status, strict: true, checkJs: true, noEmit: true,
      checkedJavaScript: types.checkedJavaScript, checkedTypeScript: types.checkedTypeScript },
    baselines: baselines.map(([environmentVariable, sha256]) => ({ environmentVariable, sha256 })),
    compatibility: { exitCode: compatibility.status, errorCode: compatibility.error?.code ?? null,
      counts: { tests: count('tests'), passed: count('pass'), failed: count('fail'), skipped: count('skipped') } },
    runtime: { passed: runtime.report.passed, counts: runtime.report.counts, evidenceDirectory: runtime.evidenceDirectory },
    frontend: { exitCode: frontend.status, errorCode: frontend.error?.code ?? null, checks: ['strict Vue types', 'Vite build'] },
    inputs: before, changedDuringRun, runtimeSourceChanges, baselineChanges,
    limitations: ['Persisted material metadata retains the existing JSON parse trust boundary, with no schema or deep structural validation.',
      'Immutable baseline store source resolves current dependencies; the ASR contract has a separate pre-change behavioral comparison.',
      'Audio compatibility fixtures are synthetic bytes; these checks do not exercise actual decoding or microphones.',
      'Interview store, full HTTPS entry and providers are not fully type-checked. No real data, paid calls, deployment or user acceptance.'] };
  writeFileSync(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  return { report, evidenceDirectory: output };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 2) fail('UNKNOWN_ARGUMENT');
    const { report, evidenceDirectory } = await verifySharedStoreTypes();
    console.log(JSON.stringify({ passed: report.passed, compatibility: report.compatibility, runtime: report.runtime,
      frontend: report.frontend, changedDuringRun: report.changedDuringRun, runtimeSourceChanges: report.runtimeSourceChanges,
      baselineChanges: report.baselineChanges, evidenceDirectory }));
    if (!report.passed) process.exitCode = 1;
  } catch (error) {
    console.error(JSON.stringify({ passed: false, code: error.code ?? 'SHARED_TYPES_CHECK_ERROR', message: error.message }));
    process.exitCode = 1;
  }
}
