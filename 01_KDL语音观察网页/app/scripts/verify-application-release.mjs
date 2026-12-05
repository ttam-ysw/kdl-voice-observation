import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { finished } from 'node:stream/promises';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { resolve, relative, isAbsolute, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { asrWorkerRegressionFiles } from './verify-asr-worker-backend.mjs';
import { verifyApplicationRelease } from '../backend/core/release-activation.mjs';
import { execFileSync } from 'node:child_process';
import { buildBackendCore } from './build-backend-core.mjs';
import { verifyCollectionWorker } from './build-collection-worker.mjs';
import { loadClassroomNitro, verifyBackendCoreArtifacts } from '../backend/nitro/load-classroom-nitro.mjs';
import { appRoot, ensureNoLinks } from './files.mjs';
import { rehearsalCertificate } from './m023-certificate.mjs';

// Preserve every prior path and continuously verify the component, selection
// stream, live interview and original-command/recovery boundaries together.
export const applicationReleaseRegressionFiles = Object.freeze([...new Set([...asrWorkerRegressionFiles,
  'tests/release-activation.test.mjs',
  'tests/release-integrity.test.mjs',
  'tests/api-release-artifact.test.mjs',
  'tests/frontend-release-publication.test.mjs',
  'tests/asr-durable-jobs.test.mjs',
  'tests/asr-durable-http.test.mjs',
  'tests/asr-durable-process.test.mjs',
  'tests/nuxt-transcription-restart-recovery.test.mjs',
  'tests/writer-maintenance.test.mjs',
  'tests/writer-maintenance-http.test.mjs',
  'tests/asr-first-text-ack.test.mjs',
  'tests/first-text-server-confirmation.test.mjs',
  'tests/collection-consistent-backup.test.mjs',
  'tests/browser-write-fence.test.mjs',
  'tests/browser-write-fence-browser.test.mjs',
  'tests/writer-inventory.test.mjs',
  'tests/collection-maintenance-enrollment.test.mjs',
  'tests/sqlite-storage-fence.test.mjs',
  'tests/legacy-managed-writer.test.mjs',
  'tests/collection-cohort-backup.test.mjs',
  'tests/collection-cohort-browser.test.mjs',
  'tests/browser-participant-roster-browser.test.mjs',
  'tests/external-writer-verification.test.mjs',
  'tests/writer-stop-verification.test.mjs',
  'tests/collection-stop-cli.test.mjs',
  'tests/browser-maintenance-control-browser.test.mjs',
  'tests/collection-recovery-rehearsal.test.mjs',
  'tests/collection-verified-backup.test.mjs',
  'tests/recovery-isolation.test.mjs',
  'tests/browser-isolated-recovery-browser.test.mjs',
  'tests/browser-stop-verification.test.mjs',
  'tests/browser-stop-csp.test.mjs',
  'tests/browser-authenticated-stop-browser.test.mjs',
  'tests/file-storage-fence.test.mjs',
  'tests/managed-external-program.test.mjs',
  'tests/collection-system-backup.test.mjs',
  'tests/collection-runtime-handoff.test.mjs',
  'tests/collection-recovery-admission.test.mjs',
  'tests/collection-takeover-preparation.test.mjs',
  'tests/supervisor-lease.test.mjs',
  'tests/collection-supervisor-runtime-recovery.test.mjs',
  'tests/student-detail-reading-browser.test.mjs',
  'tests/selection-sync.test.mjs',
  'tests/frontend-selection-sync.test.mjs',
  'tests/selection-sync-browser.test.mjs',
  'tests/interview-live-transcription.test.mjs',
  'tests/interview-live-browser.test.mjs',
  'tests/frontend-ui-primitives-browser.test.mjs',
  'tests/ui-dialog-browser.test.mjs',
  'tests/ui-components-boundary.test.mjs',
  'tests/interview-highlights.test.mjs',
  'tests/assistant-player.test.mjs',
])].sort());
const hash = value => createHash('sha256').update(value).digest('hex');
const baselines = { KDL_ONLINE_PRE_TYPES_SOURCE: '94177679fa46734b0a22211cb0cb9d59244dae5fd847914320a581cf292daadb',
  KDL_SHARED_PRE_TYPES_SOURCE: 'dfc4089b5751eb69cec173e4cb1d5328b6faba74556e154416e827c9ade35fad',
  KDL_INTERVIEW_PRE_TYPES_SOURCE: 'bf14f0945310042c9ca56030667180008b852d4b52cbe95b9529aa4871295409',
  KDL_EVIDENCE_PRE_TYPES_SOURCE: 'f816644acffd94f8f96190beffcd8a15dc7bd78f5f8c3ac994fa019fa493b5a9',
  KDL_BUDGET_PRE_TYPES_SOURCE: '922732b30874022e7600d02028c8dc8ef991038b48a63f708b65a34848ee37d0',
  KDL_EVIDENCE_API_PRE_TYPES_SOURCE: '2e4b5bc1471400be6688ef3aadf02af555690681ff8767362a9c7e0bbbd7a6eb',
  KDL_GUIDANCE_PRE_TYPES_SOURCE: '4e999284fec03c194c87146f8560175fa2b72245c57401544fdda56f46902952',
  KDL_ASR_PRE_TYPES_SOURCE: '34f64a4c73fcdbf37ffdf98594b950dd0373248f126611f56778ab55e3acfb5a',
  KDL_ASR_HTTP_PRE_TYPES_SOURCE: 'aad19277577c83b4acc7cfa558c3c5dda5215431fbe984db8b7fe188a10cdbd5',
  KDL_ASR_JOBS_PRE_TYPES_SOURCE: 'fd5616e6fe49c2b51b7b7c3217fd0d82d56e7601edde385269ded555569575a7',
  KDL_ASR_GATE_PRE_TYPES_SOURCE: '7ceb415dc5e4dcebd12f6c1e0222e84ddaadf4cba54e07f76a67894615b1fbd9',
  KDL_ASR_PROGRESS_PRE_TYPES_SOURCE: '85849f20793b07768bfbc3d651c054c9585c0f1dd2934de1bdd2cdb9302f0728' };
const asrServiceClosure = Object.freeze(['d636d87115620de2e988c666dcc805b16b7355f2850228aba089c4983a128b5b',
  '0de4e9cae3bd2e7f8063e4a9b8e7050cfd1c9ecd8b07b1253b7ba1ad983cf777',
  'b55b7a347504c8c3893d4866be4f3db46147b769c890cbfd9e0caebb56481300',
  '3e85d67effe9b97e981ca12db9d942950bce5df5b3e30908b53bc02b1a25e567']);
const interviewEvidenceSha256 = 'c804f542e0c69e21cda82d6ad52a1c4c45748705fb301c1b31902da9848fbcb1';
const guidancePreTypesClosure = Object.freeze([
  'f70db2a0ecdf638cef0d09750c8f6b4e852ed424eef72d8416fda3eb596c983d',
  '59af35ac545bf078d74b118bebd29153a1e673a313ff707cd599c67314d16de6',
  '439101d49a994df69619fbcc85e45ebad14fe917e50e974eccd31d2a1558cba9',
  '8ee6324a82ee9acf9097d26c418353cc9cfdd371afe0b71955039c8b84df0614',
  '1240b9065194a90b5db568e4854fd4b08e3403b071528f7a53d37c01572d9fae',
  '0fde9888053b10695424589d84467b3d39d73c26908db4ddf772ffa9bed78070',
]);
const fileHash = async path => hash(await readFile(path));

async function dependencies() {
  const pending = [...applicationReleaseRegressionFiles, 'scripts/verify-application-release.mjs',
    'backend/shared-classification-rules.json',
    'evidence/nuxt-materials-4b-20261017/selected-source-final.json',
    'evidence/nuxt-interview-4c-20261017/selected-source-final.json',
    'scripts/build-backend-core.mjs', 'scripts/build-classroom-nitro.mjs', 'scripts/build-collection-worker.mjs',
    'tests/fixtures/collection-worker-child.mjs', 'scripts/start-collection-worker.mjs',
    'evidence/nuxt-evidence-guidance-4d-20261017/selected-source-final.json',
    'scripts/build-application-release.mjs', 'scripts/build-api-release.mjs', 'scripts/stage-nuxt-frontend.mjs',
    'scripts/select-application-release.mjs', 'scripts/start-managed-release.mjs', 'tests/fixtures/release-selection-child.mjs',
    'tests/fixtures/managed-release-fixture.mjs', 'tests/fixtures/managed-api-child.mjs', 'tests/fixtures/asr-durable-child.mjs', 'tests/fixtures/browser-write-fence.mjs',
    'tests/fixtures/unmanaged-sqlite-writer.mjs', 'tests/fixtures/browser-participant-roster.mjs', 'tests/fixtures/browser-maintenance-control.mjs', 'tests/fixtures/browser-isolated-recovery.mjs',
    'tests/fixtures/browser-authenticated-stop.mjs', 'tests/fixtures/student-detail-reading.mjs', 'tests/fixtures/system-backup-schemas.mjs', 'tests/fixtures/runtime-handoff.mjs',
    'tests/fixtures/supervisor-lease-owner.mjs',
    'tests/fixtures/supervisor-runtime-child.mjs',
    'tests/fixtures/browser-supervisor-runtime-child.mjs',
    'tests/fixtures/interview-live-browser.ts',
    'tests/fixtures/ui-primitives-entry.ts',
    'scripts/helpers/hold-collection-files.ps1', 'scripts/helpers/run-collection-job.ps1', 'scripts/helpers/managed-external-bootstrap.mjs'];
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
async function historicalSources() {
  const result = {};
  for (const [key, expected] of Object.entries(baselines)) {
    if (!process.env[key] || await fileHash(process.env[key]) !== expected) throw Error('APPLICATION_RELEASE_REGRESSION_BASELINE_HASH_MISMATCH:' + key);
    result[key] = expected;
  }
  for (const [label, directory, hashes] of [
    ['interview', dirname(process.env.KDL_INTERVIEW_PRE_TYPES_SOURCE), [interviewEvidenceSha256]],
    ['guidance', dirname(process.env.KDL_GUIDANCE_PRE_TYPES_SOURCE), guidancePreTypesClosure],
    ['asr-services', process.env.KDL_ASR_SERVICES_PRE_TYPES_DIR, asrServiceClosure],
  ]) for (const expected of hashes) {
    if (await fileHash(resolve(directory, expected + '.bin')) !== expected) throw Error('APPLICATION_RELEASE_REGRESSION_CLOSURE_HASH_MISMATCH:' + label);
    result[label + ':' + expected] = expected;
  }
  // The old evidence comparison retains these unchanged local pure helpers.
  for (const [name, expected] of [['fusion/guidance-catalog.mjs', guidancePreTypesClosure[4]], ['fusion/online-evidence.mjs', guidancePreTypesClosure[5]]]) {
    if (await fileHash(resolve(appRoot, name)) !== expected) throw Error('APPLICATION_RELEASE_REGRESSION_EVIDENCE_HELPER_CHANGED:' + name);
  }
  return result;
}

async function workerRelease() {
  const path=resolve(appRoot,'dist-collection-worker/build-manifest.json');
  const manifest=await verifyCollectionWorker();
  for (const [name, expected] of Object.entries(manifest.files)) {
    if (await fileHash(resolve(appRoot, name)) !== expected) throw Error('APPLICATION_RELEASE_RELEASE_SOURCE_STALE:' + name);
  }
  return {manifestSha256:await fileHash(path),sha256:manifest.sha256,coreSourceInputsHash:manifest.coreSourceInputsHash,
    release:manifest.release,entry:manifest.entry,runtimeFiles:manifest.runtimeFiles,files:manifest.files};
}
async function decoderTools() {
  const result={};
  for(const key of ['KDL_ASR_FFMPEG','KDL_ASR_FFPROBE']) {
    const path=process.env[key];if(!path||!isAbsolute(path)) throw Error('APPLICATION_RELEASE_DECODER_REQUIRED:'+key);
    const version=execFileSync(path,['-version'],{encoding:'utf8',windowsHide:true,timeout:10000}).split(/\r?\n/)[0];
    result[key]={path,sha256:await fileHash(path),version};
  }
  return result;
}
async function applicationRelease() {
 const reference=JSON.parse(await readFile(resolve(appRoot,'dist-application/build-manifest.json'),'utf8'));
 const result=await verifyApplicationRelease(reference);
 const core=JSON.parse(await readFile(resolve(appRoot,'backend/core-build-manifest.json'),'utf8'));
 if(result.manifest.compatibility.coreSourceInputsHash!==core.sourceInputsHash)throw Error('APPLICATION_RELEASE_CURRENT_CORE_MISMATCH');
 return {reference,filesSha256:result.manifest.sha256,files:result.manifest.files,tuple:result.manifest.tuple,compatibility:result.manifest.compatibility};
}
async function handshake() {
  buildBackendCore({ checkOnly: true }); await verifyBackendCoreArtifacts();
  const runtime = await loadClassroomNitro();
  if (JSON.stringify(runtime.capabilities) !== JSON.stringify(['classroom', 'shared-materials', 'interviews', 'evidence', 'guidance', 'asr'])) throw Error('APPLICATION_RELEASE_NITRO_CAPABILITY_REQUIRED');
  const frontend = await (await import('./nuxt-frontend.mjs')).nuxtAssets();
  return { historicalSources: await historicalSources(), decoderTools: await decoderTools(), workerRelease: await workerRelease(), applicationRelease: await applicationRelease(), backendCoreManifestSha256: await fileHash(resolve(appRoot, 'backend/core-build-manifest.json')),
    nitroManifestSha256: await fileHash(resolve(appRoot, 'dist-classroom-nitro/build-manifest.json')),
    nitroBuildHash: runtime.manifest.sha256, nitroSourceInputsHash: runtime.manifest.sourceInputsHash,
    nitroEntry: runtime.manifest.entry, capabilities: runtime.capabilities,
    frontendManifestSha256: await fileHash(resolve(appRoot, 'dist-current-observation-nuxt/build-manifest.json')),
    frontendBuildHash: frontend.manifest.sha256, frontendSourceInputsHash: frontend.manifest.sourceInputsHash,
    dependencyFiles: await dependencies() };
}

/** The caller supplies isolated TLS and every byte-verified historical source closure. */
export async function verifyApplicationReleaseBackend({ evidenceDirectory = resolve(appRoot, 'evidence/application-release') } = {}) {
  if (!process.env.KDL_M023_CERT_CONFIG) throw Error('APPLICATION_RELEASE_REGRESSION_ISOLATED_CERT_REQUIRED');
  await historicalSources();
  await rehearsalCertificate();
  for (const name of applicationReleaseRegressionFiles) await stat(resolve(appRoot, name));
  const before = await handshake(), startedAt = new Date().toISOString();
  const outputDirectory = resolve(evidenceDirectory, 'regression-runs', startedAt.replaceAll(/[^0-9]/g, '') + '-' + randomUUID());
  await ensureNoLinks(appRoot, outputDirectory, { allowMissing: true }); await mkdir(outputDirectory, { recursive: true });
  await writeFile(resolve(outputDirectory, 'regression-files.txt'), applicationReleaseRegressionFiles.join('\n') + '\n', { flag: 'wx' });
  const tapPath = resolve(outputDirectory, 'regression.tap'), log = createWriteStream(tapPath, { flags: 'wx' });
  const environment = { ...process.env };
  for (const key of Object.keys(environment)) if (key.startsWith('KDL_') && !Object.hasOwn(baselines, key)
    && !['KDL_ASR_SERVICES_PRE_TYPES_DIR','KDL_ASR_FFMPEG','KDL_ASR_FFPROBE'].includes(key) && key !== 'KDL_M023_CERT_CONFIG' && !key.startsWith('KDL_TEST_')) delete environment[key];
  const args = ['--test', '--test-concurrency=1', '--test-reporter=tap', ...applicationReleaseRegressionFiles];
  const child = spawn(process.execPath, args, { cwd: appRoot, env: environment, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.pipe(log, { end: false }); child.stderr.pipe(log, { end: false });
  const result = await new Promise((done, reject) => {
    child.once('error', reject); child.once('close', (exitCode, signal) => done({ exitCode, signal }));
  });
  log.end(); await finished(log); const tap = await readFile(tapPath, 'utf8'), counts = {};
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
  const summary = { schema: 'kdl.application-release.regression.v1', startedAt, finishedAt: new Date().toISOString(),
    node: process.version, fileCount: applicationReleaseRegressionFiles.length, files: applicationReleaseRegressionFiles,
    baselineSha256: baselines, asrServiceClosure, interviewEvidenceSha256, guidancePreTypesClosure, before, after, afterError, stable, counts, ...result,
    success: result.exitCode === 0 && counts.fail === 0 && counts.todo === 0 && allowedPlatformSkip && counts.cancelled === 0 && stable,
    allCasesExecuted: counts.skipped === 0, platformLimitations, skipped,
    log: relative(appRoot, tapPath).replaceAll('\\', '/'), tapSha256: hash(tap) };
  const summaryPath = resolve(outputDirectory, 'regression.json');
  await writeFile(summaryPath, JSON.stringify(summary, null, 2) + '\n', { flag: 'wx' });
  return { ...summary, summaryPath };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 2) throw Error('APPLICATION_RELEASE_REGRESSION_UNKNOWN_ARGUMENT');
  const result = await verifyApplicationReleaseBackend();
  console.log(JSON.stringify({ success: result.success, fileCount: result.fileCount, counts: result.counts,
    stable: result.stable, allCasesExecuted: result.allCasesExecuted, platformLimitations: result.platformLimitations,
    summaryPath: result.summaryPath, log: result.log }));
  if (!result.success) process.exitCode = 1;
}
