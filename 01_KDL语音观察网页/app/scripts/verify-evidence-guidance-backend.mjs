import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { finished } from 'node:stream/promises';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { resolve, relative, isAbsolute, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { interviewRegressionFiles } from './verify-interview-backend.mjs';
import { buildBackendCore } from './build-backend-core.mjs';
import { loadClassroomNitro, verifyBackendCoreArtifacts } from '../backend/nitro/load-classroom-nitro.mjs';
import { appRoot, ensureNoLinks } from './files.mjs';
import { rehearsalCertificate } from './m023-certificate.mjs';

// Preserve the complete 86-file 4C scope, add both new derived owners and
// services, real Nitro integration, historical sources and existing adapters.
export const evidenceGuidanceRegressionFiles = Object.freeze([...new Set([...interviewRegressionFiles,
  'tests/evidence-core-migration.test.mjs', 'tests/guidance-core-migration.test.mjs',
  'tests/evidence-service.test.mjs', 'tests/guidance-service.test.mjs',
  'tests/nuxt-evidence-guidance-nitro.test.mjs',
  'tests/evidence-budget-type-migration.test.mjs', 'tests/guidance-store-type-migration.test.mjs',
  'tests/m028-evidence-provider.test.mjs', 'tests/m028-evidence-schema.test.mjs',
  'tests/m028-coverage-guidance.test.mjs', 'tests/m028-deepseek-advisor.test.mjs',
])].sort());
const hash = value => createHash('sha256').update(value).digest('hex');
const baselines = { KDL_ONLINE_PRE_TYPES_SOURCE: '94177679fa46734b0a22211cb0cb9d59244dae5fd847914320a581cf292daadb',
  KDL_SHARED_PRE_TYPES_SOURCE: 'dfc4089b5751eb69cec173e4cb1d5328b6faba74556e154416e827c9ade35fad',
  KDL_INTERVIEW_PRE_TYPES_SOURCE: 'bf14f0945310042c9ca56030667180008b852d4b52cbe95b9529aa4871295409',
  KDL_EVIDENCE_PRE_TYPES_SOURCE: 'f816644acffd94f8f96190beffcd8a15dc7bd78f5f8c3ac994fa019fa493b5a9',
  KDL_BUDGET_PRE_TYPES_SOURCE: '922732b30874022e7600d02028c8dc8ef991038b48a63f708b65a34848ee37d0',
  KDL_EVIDENCE_API_PRE_TYPES_SOURCE: '2e4b5bc1471400be6688ef3aadf02af555690681ff8767362a9c7e0bbbd7a6eb',
  KDL_GUIDANCE_PRE_TYPES_SOURCE: '4e999284fec03c194c87146f8560175fa2b72245c57401544fdda56f46902952' };
const interviewEvidenceSha256 = 'c804f542e0c69e21cda82d6ad52a1c4c45748705fb301c1b31902da9848fbcb1';
const guidancePreTypesClosure = Object.freeze([
  'f70db2a0ecdf638cef0d09750c8f6b4e852ed424eef72d8416fda3eb596c983d',
  '59af35ac545bf078d74b118bebd29153a1e673a313ff707cd599c67314d16de6',
  '439101d49a994df69619fbcc85e45ebad14fe917e50e974eccd31d2a1558cba9',
  '8ee6324a82ee9acf9097d26c418353cc9cfdd371afe0b71955039c8b84df0614',
  '1240b9065194a90b5db568e4854fd4b08e3403b071528f7a53d37c01572d9fae',
  '0fde9888053b10695424589d84467b3d39d73c26908db4ddf772ffa9bed78070',
]);
const evidenceRoot = resolve(appRoot, 'evidence/nuxt-evidence-guidance-4d-20261017');
const fileHash = async path => hash(await readFile(path));

async function dependencies() {
  const pending = [...evidenceGuidanceRegressionFiles, 'scripts/verify-evidence-guidance-backend.mjs',
    'backend/shared-classification-rules.json',
    'evidence/nuxt-materials-4b-20261017/selected-source-final.json',
    'evidence/nuxt-interview-4c-20261017/selected-source-final.json',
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
async function historicalSources() {
  const result = {};
  for (const [key, expected] of Object.entries(baselines)) {
    if (!process.env[key] || await fileHash(process.env[key]) !== expected) throw Error('EVIDENCE_GUIDANCE_REGRESSION_BASELINE_HASH_MISMATCH:' + key);
    result[key] = expected;
  }
  for (const [label, directory, hashes] of [
    ['interview', dirname(process.env.KDL_INTERVIEW_PRE_TYPES_SOURCE), [interviewEvidenceSha256]],
    ['guidance', dirname(process.env.KDL_GUIDANCE_PRE_TYPES_SOURCE), guidancePreTypesClosure],
  ]) for (const expected of hashes) {
    if (await fileHash(resolve(directory, expected + '.bin')) !== expected) throw Error('EVIDENCE_GUIDANCE_REGRESSION_CLOSURE_HASH_MISMATCH:' + label);
    result[label + ':' + expected] = expected;
  }
  // The old evidence comparison retains these unchanged local pure helpers.
  for (const [name, expected] of [['fusion/guidance-catalog.mjs', guidancePreTypesClosure[4]], ['fusion/online-evidence.mjs', guidancePreTypesClosure[5]]]) {
    if (await fileHash(resolve(appRoot, name)) !== expected) throw Error('EVIDENCE_GUIDANCE_REGRESSION_EVIDENCE_HELPER_CHANGED:' + name);
  }
  return result;
}

async function handshake() {
  buildBackendCore({ checkOnly: true }); await verifyBackendCoreArtifacts();
  const runtime = await loadClassroomNitro();
  if (JSON.stringify(runtime.capabilities) !== JSON.stringify(['classroom', 'shared-materials', 'interviews', 'evidence', 'guidance'])) throw Error('EVIDENCE_GUIDANCE_NITRO_CAPABILITY_REQUIRED');
  const frontend = await (await import('./nuxt-frontend.mjs')).nuxtAssets();
  return { historicalSources: await historicalSources(), backendCoreManifestSha256: await fileHash(resolve(appRoot, 'backend/core-build-manifest.json')),
    nitroManifestSha256: await fileHash(resolve(appRoot, 'dist-classroom-nitro/build-manifest.json')),
    nitroBuildHash: runtime.manifest.sha256, nitroSourceInputsHash: runtime.manifest.sourceInputsHash,
    nitroEntry: runtime.manifest.entry, capabilities: runtime.capabilities,
    frontendManifestSha256: await fileHash(resolve(appRoot, 'dist-current-observation-nuxt/build-manifest.json')),
    frontendBuildHash: frontend.manifest.sha256, frontendSourceInputsHash: frontend.manifest.sourceInputsHash,
    dependencyFiles: await dependencies() };
}

/** The caller supplies isolated TLS and every byte-verified historical source closure. */
export async function verifyEvidenceGuidanceBackend() {
  if (!process.env.KDL_M023_CERT_CONFIG) throw Error('EVIDENCE_GUIDANCE_REGRESSION_ISOLATED_CERT_REQUIRED');
  await historicalSources();
  await rehearsalCertificate();
  for (const name of evidenceGuidanceRegressionFiles) await stat(resolve(appRoot, name));
  const before = await handshake(), startedAt = new Date().toISOString();
  const outputDirectory = resolve(evidenceRoot, 'regression-runs', startedAt.replaceAll(/[^0-9]/g, '') + '-' + randomUUID());
  await ensureNoLinks(appRoot, outputDirectory, { allowMissing: true }); await mkdir(outputDirectory, { recursive: true });
  await writeFile(resolve(outputDirectory, 'regression-files.txt'), evidenceGuidanceRegressionFiles.join('\n') + '\n', { flag: 'wx' });
  const tapPath = resolve(outputDirectory, 'regression.tap'), log = createWriteStream(tapPath, { flags: 'wx' });
  const environment = { ...process.env };
  for (const key of Object.keys(environment)) if (key.startsWith('KDL_') && !Object.hasOwn(baselines, key)
    && key !== 'KDL_M023_CERT_CONFIG' && !key.startsWith('KDL_TEST_')) delete environment[key];
  const args = ['--test', '--test-concurrency=1', '--test-reporter=tap', ...evidenceGuidanceRegressionFiles];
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
  const summary = { schema: 'kdl.evidence-guidance.regression.v1', startedAt, finishedAt: new Date().toISOString(),
    node: process.version, fileCount: evidenceGuidanceRegressionFiles.length, files: evidenceGuidanceRegressionFiles,
    baselineSha256: baselines, interviewEvidenceSha256, guidancePreTypesClosure, before, after, afterError, stable, counts, ...result,
    success: result.exitCode === 0 && counts.fail === 0 && counts.todo === 0 && allowedPlatformSkip && counts.cancelled === 0 && stable,
    allCasesExecuted: counts.skipped === 0, platformLimitations, skipped,
    log: relative(appRoot, tapPath).replaceAll('\\', '/'), tapSha256: hash(tap) };
  const summaryPath = resolve(outputDirectory, 'regression.json');
  await writeFile(summaryPath, JSON.stringify(summary, null, 2) + '\n', { flag: 'wx' });
  return { ...summary, summaryPath };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 2) throw Error('EVIDENCE_GUIDANCE_REGRESSION_UNKNOWN_ARGUMENT');
  const result = await verifyEvidenceGuidanceBackend();
  console.log(JSON.stringify({ success: result.success, fileCount: result.fileCount, counts: result.counts,
    stable: result.stable, allCasesExecuted: result.allCasesExecuted, platformLimitations: result.platformLimitations,
    summaryPath: result.summaryPath, log: result.log }));
  if (!result.success) process.exitCode = 1;
}
