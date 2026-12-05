import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tests = [
  'tests/collection-backend-https.test.mjs', 'tests/collection-backend-recovery.test.mjs',
  'tests/m028-online-api.test.mjs', 'tests/m028-online-classroom.test.mjs',
  'tests/m028-shared-api.test.mjs', 'tests/m028-shared-store.test.mjs',
  'tests/m028-interview-store.test.mjs', 'tests/m028-material-sync.test.mjs',
  'tests/m028-interview-sync.test.mjs', 'tests/frontend-pilot-state.test.mjs',
];
const dependencies = [...new Set([
  ...tests, 'tests/helpers/collection-fixture.mjs', 'tests/m013/helpers.mjs', 'scripts/m023-certificate.mjs',
  'scripts/collection-recovery.mjs', 'scripts/verify-collection-backend.mjs',
  'backend/collection-recovery.mjs', 'backend/m025-server.mjs', 'backend/m025-members.mjs',
  'backend/m028-online-api.mjs', 'backend/m028-online-store.mjs', 'backend/m028-shared-api.mjs',
  'backend/m028-shared-store.mjs', 'backend/m028-interview-api.mjs', 'backend/m028-interview-store.mjs',
  'adapters/asr-http.mjs', 'frontend-pilot/src/api.ts', 'frontend-pilot/src/contracts.ts',
  'frontend-pilot/src/stores/classroom.ts', 'frontend-pilot/src/stores/materials.ts',
])];
function fingerprints() {
  return dependencies.map(path => {
    const bytes = readFileSync(join(app, path));
    return { path, sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length };
  });
}
export function verifyCollectionBackend() {
  if (!process.env.KDL_M023_CERT_CONFIG) throw Error('ISOLATED_REHEARSAL_CERTIFICATE_REQUIRED');
  const startedAt = new Date().toISOString(), before = fingerprints();
  const output = join(app, 'evidence', 'collection-backend-first3-' + startedAt.replace(/[:.]/g, '-'));
  mkdirSync(output, { recursive: true });
  const run = spawnSync(process.execPath, ['--test', '--test-concurrency=1', '--test-reporter=tap', ...tests],
    { cwd: app, env: process.env, encoding: 'utf8', windowsHide: true, timeout: 180000, maxBuffer: 8 * 1024 * 1024 });
  writeFileSync(join(output, 'tests.tap'), run.stdout ?? '', 'utf8');
  writeFileSync(join(output, 'stderr.txt'), run.stderr ?? '', 'utf8');
  const after = fingerprints(), changed = before.filter((entry, index) => entry.sha256 !== after[index].sha256).map(entry => entry.path);
  const count = name => Number((run.stdout ?? '').match(new RegExp('# ' + name + ' ([0-9]+)'))?.[1] ?? 0);
  const report = { schema: 'kdl.collection.first-three.verification.v1', startedAt, finishedAt: new Date().toISOString(),
    nodeVersion: process.versions.node, status: run.status, errorCode: run.error?.code ?? null,
    passed: run.status === 0 && changed.length === 0 && count('tests') > 0,
    counts: { tests: count('tests'), passed: count('pass'), failed: count('fail'), skipped: count('skipped') },
    environment: { transport: 'actual loopback HTTPS', storage: 'actual temporary SQLite, closed snapshots, fresh restore',
      input: 'fictional accounts/text/opaque synthetic media bytes; no microphone', cloud: 'disabled' },
    coverage: ['legacy v1 envelopes and current Vue API validators', 'raw uploads, aborts, write failure, ranges',
      'lost committed responses and explicit replay across restart', 'claims, handoffs, revocation, role demotion',
      'closed four-file snapshots and fresh-directory HTTPS restoration', 'existing sync and current Pinia state regressions'],
    limitations: ['No real classroom data, provider requests, device or production validation.',
      'Opaque media fixtures prove bytes and range transport, not decodable audio or actual microphone capture.',
      'Selected dependency hashes only, not a complete production runtime or browser build snapshot.',
      'Recovery covers four collection files only; keys, quotas, derived databases and browser storage are excluded.'],
    dependencies: before, changedDuringRun: changed };
  writeFileSync(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
  return { report, evidenceDirectory: output };
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const { report, evidenceDirectory } = verifyCollectionBackend();
    console.log(JSON.stringify({ passed: report.passed, counts: report.counts, changedDuringRun: report.changedDuringRun, evidenceDirectory }));
    if (!report.passed) process.exitCode = 1;
  } catch (error) { console.error(JSON.stringify({ passed: false, error: error.code ?? error.message })); process.exitCode = 1; }
}
