import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { finished } from 'node:stream/promises';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { buildBackendCore } from './build-backend-core.mjs';
import { loadClassroomNitro, verifyBackendCoreArtifacts } from '../backend/nitro/load-classroom-nitro.mjs';
import { appRoot, ensureNoLinks } from './files.mjs';
import { rehearsalCertificate } from './m023-certificate.mjs';

// A deliberate fixed regression scope. This list does not depend on an older
// report being present and never expands to browser or real-provider suites.
export const classroomRegressionFiles = Object.freeze([
  'tests/frontend-contract-adapters.test.mjs', 'tests/frontend-contract-api.test.mjs',
  'tests/frontend-contract-state.test.mjs', 'tests/frontend-evidence-migration.test.mjs',
  'tests/frontend-export-migration.test.mjs', 'tests/frontend-interview-migration.test.mjs',
  'tests/frontend-local-interview-migration.test.mjs', 'tests/frontend-local-workspace-migration.test.mjs',
  'tests/frontend-notification-state.test.mjs', 'tests/frontend-pilot-state.test.mjs',
  'tests/frontend-stack-policy.test.mjs', 'tests/m016-ledger-export.test.mjs',
  'tests/m017-audio-export.test.mjs', 'tests/m018-confirmation.test.mjs', 'tests/m019-cleanup.test.mjs',
  'tests/m027-grammar-export.test.mjs', 'tests/m027-sync-coordinator.test.mjs',
  'tests/m028-interview-document.test.mjs', 'tests/m028-interview-recorder.test.mjs',
  'tests/m028-interview-sync.test.mjs', 'tests/m028-material-export.test.mjs',
  'tests/m028-material-sync.test.mjs', 'tests/m028-transcription-drain.test.mjs',
  'tests/nuxt-business-controllers.test.mjs', 'tests/nuxt-capture-controller.test.mjs',
  'tests/nuxt-capture-journal.test.mjs', 'tests/nuxt-capture-surfaces.test.mjs',
  'tests/nuxt-command-stores.test.mjs', 'tests/nuxt-export-services.test.mjs',
  'tests/nuxt-fusion-client.test.mjs', 'tests/nuxt-fusion-commands.test.mjs',
  'tests/nuxt-gateway-foundation.test.mjs', 'tests/nuxt-guidance-commands.test.mjs',
  'tests/nuxt-http-transport.test.mjs', 'tests/nuxt-interview-export.test.mjs',
  'tests/nuxt-interview-recorder.test.mjs', 'tests/nuxt-interview-runtime.test.mjs',
  'tests/nuxt-material-review-export.test.mjs', 'tests/nuxt-media-ownership.test.mjs',
  'tests/nuxt-observation-service.test.mjs', 'tests/nuxt-recording-core.test.mjs',
  'tests/nuxt-sync-lifecycle.test.mjs', 'tests/nuxt-sync-services.test.mjs',
  'tests/nuxt-transcription-client.test.mjs', 'tests/nuxt-transcription-coordinator.test.mjs',
  'tests/nuxt-workspace-routes.test.mjs', 'tests/nuxt-collection-runtime.test.mjs',
  'tests/nuxt-online-guidance-view.test.mjs', 'tests/nuxt-local-shell.test.mjs',
  'tests/nuxt-online-observation-lifecycle.test.mjs', 'tests/nuxt-runtime-ownership.test.mjs',
  'tests/nuxt-classroom-nitro.test.mjs', 'tests/online-classroom-service.test.mjs',
  'tests/online-classroom-core-migration.test.mjs', 'tests/backend-core-artifacts.test.mjs',
  'tests/classroom-nitro-startup.test.mjs', 'tests/classroom-linked-path.test.mjs', 'tests/online-store-type-migration.test.mjs',
  'tests/collection-backend-https.test.mjs', 'tests/collection-backend-recovery.test.mjs',
  'tests/m025/team.test.mjs', 'tests/m014-security.test.mjs', 'tests/m028-online-api.test.mjs',
  'tests/m028-online-classroom.test.mjs', 'tests/m028-shared-api.test.mjs',
  'tests/m028-shared-store.test.mjs', 'tests/m028-interview-store.test.mjs',
  'tests/m028-interview-https.test.mjs', 'tests/m028-evidence-api.test.mjs',
  'tests/m028-evidence-store.test.mjs', 'tests/m028-guidance-store.test.mjs',
  'tests/m028-classroom-guidance.test.mjs', 'tests/m028-stage-guidance.test.mjs',
  'tests/m028-derived-contract.test.mjs', 'tests/m028-existing-budget.test.mjs',
  'tests/m028-classification-runtime.test.mjs', 'tests/m023/deployment-config.test.mjs',
].sort());
const hash = value => createHash('sha256').update(value).digest('hex');
const baselineHash = '94177679fa46734b0a22211cb0cb9d59244dae5fd847914320a581cf292daadb';
const evidenceRoot = resolve(appRoot, 'evidence/nuxt-classroom-4a-20261017');

async function fileHash(path) { return hash(await readFile(path)); }
async function dependencies() {
  const pending = [...classroomRegressionFiles, 'scripts/verify-classroom-backend.mjs',
    'scripts/build-backend-core.mjs', 'scripts/build-classroom-nitro.mjs'];
  const names = new Set();
  while (pending.length) {
    const name = pending.pop(); if (names.has(name)) continue;
    await ensureNoLinks(appRoot, resolve(appRoot, name)); names.add(name);
    if (!/\.(?:[cm]?js|[cm]?ts|vue)$/.test(name)) continue;
    const source = await readFile(resolve(appRoot, name), 'utf8');
    const syntax = ts.createSourceFile(name, source, ts.ScriptTarget.ESNext, true,
      /\.[cm]?ts$/.test(name) ? ts.ScriptKind.TS : ts.ScriptKind.JS);
    const imports = [];
    function scan(node) {
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier
        && ts.isStringLiteral(node.moduleSpecifier)) imports.push(node.moduleSpecifier.text);
      else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
        && node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0])) imports.push(node.arguments[0].text);
      ts.forEachChild(node, scan);
    }
    scan(syntax);
    for (const specifier of imports.filter(value => value.startsWith('.'))) {
      const target = resolve(resolve(appRoot, name), '..', specifier), child = relative(appRoot, target).replaceAll('\\', '/');
      if (child.startsWith('../') || isAbsolute(child)) continue;
      try { if ((await stat(target)).isFile()) pending.push(child); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
  }
  const output = {};
  for (const name of [...names].sort()) output[name] = await fileHash(resolve(appRoot, name));
  return output;
}
async function handshake() {
  buildBackendCore({ checkOnly: true }); await verifyBackendCoreArtifacts();
  const runtime = await loadClassroomNitro();
  const frontend = await (await import('./nuxt-frontend.mjs')).nuxtAssets();
  return { backendCoreManifestSha256: await fileHash(resolve(appRoot, 'backend/core-build-manifest.json')),
    nitroManifestSha256: await fileHash(resolve(appRoot, 'dist-classroom-nitro/build-manifest.json')),
    nitroBuildHash: runtime.manifest.sha256, nitroSourceInputsHash: runtime.manifest.sourceInputsHash,
    nitroEntry: runtime.manifest.entry,
    frontendManifestSha256: await fileHash(resolve(appRoot, 'dist-current-observation-nuxt/build-manifest.json')),
    frontendBuildHash: frontend.manifest.sha256, frontendSourceInputsHash: frontend.manifest.sourceInputsHash,
    dependencyFiles: await dependencies() };
}

/** Run fictional local tests only; the caller supplies its isolated certificate. */
export async function verifyClassroomBackend() {
  if (!process.env.KDL_M023_CERT_CONFIG || !process.env.KDL_ONLINE_PRE_TYPES_SOURCE)
    throw Error('CLASSROOM_REGRESSION_ISOLATED_CERT_AND_BASELINE_REQUIRED');
  if (await fileHash(process.env.KDL_ONLINE_PRE_TYPES_SOURCE) !== baselineHash)
    throw Error('CLASSROOM_REGRESSION_BASELINE_HASH_MISMATCH');
  await rehearsalCertificate();
  for (const name of classroomRegressionFiles) await stat(resolve(appRoot, name));
  const before = await handshake(), startedAt = new Date().toISOString();
  const outputDirectory = resolve(evidenceRoot, 'regression-runs', startedAt.replaceAll(/[^0-9]/g, '') + '-' + randomUUID());
  await ensureNoLinks(appRoot, outputDirectory, { allowMissing: true });
  await mkdir(outputDirectory, { recursive: true });
  const filesText = classroomRegressionFiles.join('\n') + '\n';
  await writeFile(resolve(outputDirectory, 'regression-files.txt'), filesText, { flag: 'wx' });
  const tapPath = resolve(outputDirectory, 'regression.tap'), log = createWriteStream(tapPath, { flags: 'wx' });
  const environment = { ...process.env };
  for (const key of Object.keys(environment)) {
    if (key.startsWith('KDL_') && !['KDL_M023_CERT_CONFIG', 'KDL_ONLINE_PRE_TYPES_SOURCE'].includes(key)
      && !key.startsWith('KDL_TEST_')) delete environment[key];
  }
  const args = ['--test', '--test-concurrency=1', '--test-reporter=tap', ...classroomRegressionFiles];
  const child = spawn(process.execPath, args, { cwd: appRoot, env: environment, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.pipe(log, { end: false }); child.stderr.pipe(log, { end: false });
  const result = await new Promise((done, reject) => {
    child.once('error', reject); child.once('close', (exitCode, signal) => done({ exitCode, signal }));
  });
  log.end(); await finished(log);
  const tap = await readFile(tapPath, 'utf8');
  const counts = {};
  for (const key of ['tests', 'suites', 'pass', 'fail', 'cancelled', 'skipped', 'todo', 'duration_ms']) {
    const matches = [...tap.matchAll(new RegExp('^# ' + key + ' ([0-9.]+)\\s*$', 'gm'))];
    counts[key] = matches.length ? Number(matches.at(-1)[1]) : null;
  }
  let after, afterError;
  try { after = await handshake(); } catch (error) { afterError = { code: error.code, message: error.message }; }
  const stable = Boolean(after && JSON.stringify(before) === JSON.stringify(after));
  const skipped = [...tap.matchAll(/^ok [0-9]+ - (.+?) # SKIP (.+)\r?$/gm)]
    .map(match => ({ test: match[1].trim(), reason: match[2].trim() }));
  const platformLimitations = skipped.filter(item => item.test === 'symbolic database paths are rejected when the platform permits creating them'
    && item.reason === 'OS does not permit symlink creation');
  const allowedPlatformSkip = counts.skipped === 0 || counts.skipped === 1 && skipped.length === 1 && platformLimitations.length === 1;
  const summary = { schema: 'kdl.classroom.regression.v1', startedAt, finishedAt: new Date().toISOString(),
    node: process.version, fileCount: classroomRegressionFiles.length, files: classroomRegressionFiles,
    baselineSha256: baselineHash, before, after, afterError, stable, counts, ...result,
    success: result.exitCode === 0 && counts.fail === 0 && allowedPlatformSkip && counts.cancelled === 0 && stable,
    allCasesExecuted: counts.skipped === 0, platformLimitations, skipped,
    log: relative(appRoot, tapPath).replaceAll('\\', '/'), tapSha256: hash(tap) };
  const summaryPath = resolve(outputDirectory, 'regression.json');
  await writeFile(summaryPath, JSON.stringify(summary, null, 2) + '\n', { flag: 'wx' });
  return { ...summary, summaryPath };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 2) throw Error('CLASSROOM_REGRESSION_UNKNOWN_ARGUMENT');
  const result = await verifyClassroomBackend();
  console.log(JSON.stringify({ success: result.success, fileCount: result.fileCount, counts: result.counts,
    stable: result.stable, summaryPath: result.summaryPath, log: result.log }));
  if (!result.success) process.exitCode = 1;
}
