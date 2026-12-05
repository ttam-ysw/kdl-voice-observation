import { readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkBackendTypes } from './check-backend-types.mjs';
import { verifyCollectionBackend } from './verify-collection-backend.mjs';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const migrationTest = 'tests/online-store-type-migration.test.mjs';
const beforeTypesSha256 = '94177679fa46734b0a22211cb0cb9d59244dae5fd847914320a581cf292daadb';
const fail = code => { throw Object.assign(Error(code), { code }); };
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex');
function sources(path) {
  return readdirSync(path, { withFileTypes: true }).flatMap(entry => entry.isDirectory()
    ? sources(join(path, entry.name)) : [join(path, entry.name)]);
}

export function verifyOnlineStoreTypes() {
  if (!process.env.KDL_M023_CERT_CONFIG) fail('ISOLATED_REHEARSAL_CERTIFICATE_REQUIRED');
  const baseline = process.env.KDL_ONLINE_PRE_TYPES_SOURCE;
  if (!baseline || hash(baseline) !== beforeTypesSha256) fail('CLASSROOM_PRE_TYPES_BASELINE_REQUIRED');
  const startedAt = new Date().toISOString();
  const output = join(app, 'evidence', 'online-store-types-' + startedAt.replace(/[:.]/g, '-'));
  mkdirSync(output);
  const types = checkBackendTypes();
  const inputNames = [...new Set([...types.inputs.map(entry => entry.path), migrationTest,
    'scripts/verify-online-store-types.mjs', 'scripts/check-frontend-stack.mjs', 'scripts/verify-collection-backend.mjs',
    'tsconfig.pilot.json', 'vite.pilot.config.mjs',
    ...sources(join(app, 'frontend-pilot/src')).map(path => relative(app, path).replaceAll('\\', '/'))])].sort();
  const before = inputNames.map(path => ({ path, sha256: hash(join(app, path)) }));
  writeFileSync(join(output, 'backend-types.json'), JSON.stringify(types, null, 2) + '\n');
  function run(args, label) {
    const result = spawnSync(process.execPath, args, { cwd: app, env: process.env, encoding: 'utf8',
      windowsHide: true, timeout: 180000, maxBuffer: 8 * 1024 * 1024 });
    writeFileSync(join(output, label + '.stdout.txt'), result.stdout ?? '', 'utf8');
    writeFileSync(join(output, label + '.stderr.txt'), result.stderr ?? '', 'utf8');
    return result;
  }
  const migration = run(['--test', '--test-concurrency=1', '--test-reporter=tap', migrationTest], 'migration');
  const count = name => Number((migration.stdout ?? '').match(new RegExp('# ' + name + ' ([0-9]+)'))?.[1] ?? 0);
  const runtime = verifyCollectionBackend();
  const frontend = run(['scripts/check-frontend-stack.mjs', '--require-pilot'], 'frontend');
  const changedDuringRun = before.filter(entry => hash(join(app, entry.path)) !== entry.sha256).map(entry => entry.path);
  const runtimeSourceChanges = runtime.report.dependencies.filter(entry => hash(join(app, entry.path)) !== entry.sha256).map(entry => entry.path);
  const report = { schema: 'kdl.collection.online-store-types.verification.v1', startedAt, finishedAt: new Date().toISOString(),
    nodeVersion: process.versions.node,
    passed: types.status === 'BACKEND_TYPES_PASSED' && migration.status === 0 && count('tests') > 0 && count('skipped') === 0
      && runtime.report.passed && frontend.status === 0 && changedDuringRun.length === 0 && runtimeSourceChanges.length === 0,
    types: { status: types.status, strict: true, checkJs: true, noEmit: true,
      checkedJavaScript: types.checkedJavaScript, checkedTypeScript: types.checkedTypeScript },
    baseline: { sha256: beforeTypesSha256, coverage: 'pre-change classroom store source only, fictional SQLite generated during test' },
    migration: { exitCode: migration.status, errorCode: migration.error?.code ?? null,
      counts: { tests: count('tests'), passed: count('pass'), failed: count('fail'), skipped: count('skipped') } },
    runtime: { passed: runtime.report.passed, counts: runtime.report.counts, evidenceDirectory: runtime.evidenceDirectory },
    frontend: { exitCode: frontend.status, errorCode: frontend.error?.code ?? null, checks: ['strict Vue types', 'Vite build'] },
    inputs: before, changedDuringRun, runtimeSourceChanges,
    limitations: ['The SQLite and persisted JSON boundaries retain the existing schema-tag validation; types are not exhaustive data integrity validation.',
      'Only the classroom store is added; shared material/interview stores, full HTTPS entry and providers are not fully type-checked.',
      'Fictional databases, accounts and opaque media; no real classroom data, provider, device or production checks.',
      'No real data migration, Fastify, credential service restart, quota reset or user acceptance.'] };
  writeFileSync(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  return { report, evidenceDirectory: output };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 2) fail('UNKNOWN_ARGUMENT');
    const { report, evidenceDirectory } = verifyOnlineStoreTypes();
    console.log(JSON.stringify({ passed: report.passed, migration: report.migration, runtime: report.runtime,
      frontend: report.frontend, changedDuringRun: report.changedDuringRun, runtimeSourceChanges: report.runtimeSourceChanges, evidenceDirectory }));
    if (!report.passed) process.exitCode = 1;
  } catch (error) {
    console.error(JSON.stringify({ passed: false, code: error.code ?? 'CLASSROOM_TYPES_CHECK_ERROR', message: error.message }));
    process.exitCode = 1;
  }
}
