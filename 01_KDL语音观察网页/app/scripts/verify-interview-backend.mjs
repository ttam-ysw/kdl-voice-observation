import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { finished } from 'node:stream/promises';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { resolve, relative, isAbsolute, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { sharedMaterialRegressionFiles } from './verify-shared-material-backend.mjs';
import { buildBackendCore } from './build-backend-core.mjs';
import { loadClassroomNitro, verifyBackendCoreArtifacts } from '../backend/nitro/load-classroom-nitro.mjs';
import { appRoot, ensureNoLinks } from './files.mjs';
import { rehearsalCertificate } from './m023-certificate.mjs';

// Preserve all 81 files from 4B and require the complete interview batch and
// byte-verified historical database comparison. Earlier evidence is not an input.
export const interviewRegressionFiles = Object.freeze([...new Set([...sharedMaterialRegressionFiles,
  'tests/interview-core-migration.test.mjs', 'tests/interview-service.test.mjs',
  'tests/interview-store-type-migration.test.mjs', 'tests/nuxt-interview-nitro.test.mjs',
  'tests/interview-audio-contract.test.mjs',
])].sort());
const hash = value => createHash('sha256').update(value).digest('hex');
const baselines = { KDL_ONLINE_PRE_TYPES_SOURCE: '94177679fa46734b0a22211cb0cb9d59244dae5fd847914320a581cf292daadb',
  KDL_SHARED_PRE_TYPES_SOURCE: 'dfc4089b5751eb69cec173e4cb1d5328b6faba74556e154416e827c9ade35fad',
  KDL_INTERVIEW_PRE_TYPES_SOURCE: 'bf14f0945310042c9ca56030667180008b852d4b52cbe95b9529aa4871295409' };
const interviewEvidenceSha256 = 'c804f542e0c69e21cda82d6ad52a1c4c45748705fb301c1b31902da9848fbcb1';
const evidenceRoot = resolve(appRoot, 'evidence/nuxt-interview-4c-20261017');
const fileHash = async path => hash(await readFile(path));

async function dependencies() {
  const pending = [...interviewRegressionFiles, 'scripts/verify-interview-backend.mjs',
    'evidence/nuxt-materials-4b-20261017/selected-source-final.json',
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
  if (JSON.stringify(runtime.capabilities) !== JSON.stringify(['classroom', 'shared-materials', 'interviews'])) throw Error('INTERVIEW_NITRO_CAPABILITY_REQUIRED');
  const frontend = await (await import('./nuxt-frontend.mjs')).nuxtAssets();
  return { backendCoreManifestSha256: await fileHash(resolve(appRoot, 'backend/core-build-manifest.json')),
    nitroManifestSha256: await fileHash(resolve(appRoot, 'dist-classroom-nitro/build-manifest.json')),
    nitroBuildHash: runtime.manifest.sha256, nitroSourceInputsHash: runtime.manifest.sourceInputsHash,
    nitroEntry: runtime.manifest.entry, capabilities: runtime.capabilities,
    frontendManifestSha256: await fileHash(resolve(appRoot, 'dist-current-observation-nuxt/build-manifest.json')),
    frontendBuildHash: frontend.manifest.sha256, frontendSourceInputsHash: frontend.manifest.sourceInputsHash,
    dependencyFiles: await dependencies() };
}

/** The caller supplies isolated TLS and all three byte-verified historical sources. */
export async function verifyInterviewBackend() {
  if (!process.env.KDL_M023_CERT_CONFIG) throw Error('INTERVIEW_REGRESSION_ISOLATED_CERT_REQUIRED');
  for (const [key, expected] of Object.entries(baselines)) {
    if (!process.env[key] || await fileHash(process.env[key]) !== expected) throw Error('INTERVIEW_REGRESSION_BASELINE_HASH_MISMATCH:' + key);
  }
  const interviewEvidencePath = resolve(dirname(process.env.KDL_INTERVIEW_PRE_TYPES_SOURCE), interviewEvidenceSha256 + '.bin');
  if (await fileHash(interviewEvidencePath) !== interviewEvidenceSha256) throw Error('INTERVIEW_REGRESSION_EVIDENCE_BASELINE_HASH_MISMATCH');
  await rehearsalCertificate();
  for (const name of interviewRegressionFiles) await stat(resolve(appRoot, name));
  const before = await handshake(), startedAt = new Date().toISOString();
  const outputDirectory = resolve(evidenceRoot, 'regression-runs', startedAt.replaceAll(/[^0-9]/g, '') + '-' + randomUUID());
  await ensureNoLinks(appRoot, outputDirectory, { allowMissing: true }); await mkdir(outputDirectory, { recursive: true });
  await writeFile(resolve(outputDirectory, 'regression-files.txt'), interviewRegressionFiles.join('\n') + '\n', { flag: 'wx' });
  const tapPath = resolve(outputDirectory, 'regression.tap'), log = createWriteStream(tapPath, { flags: 'wx' });
  const environment = { ...process.env };
  for (const key of Object.keys(environment)) if (key.startsWith('KDL_') && !Object.hasOwn(baselines, key)
    && key !== 'KDL_M023_CERT_CONFIG' && !key.startsWith('KDL_TEST_')) delete environment[key];
  const args = ['--test', '--test-concurrency=1', '--test-reporter=tap', ...interviewRegressionFiles];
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
  const summary = { schema: 'kdl.interview.regression.v1', startedAt, finishedAt: new Date().toISOString(),
    node: process.version, fileCount: interviewRegressionFiles.length, files: interviewRegressionFiles,
    baselineSha256: baselines, interviewEvidenceSha256, before, after, afterError, stable, counts, ...result,
    success: result.exitCode === 0 && counts.fail === 0 && counts.todo === 0 && allowedPlatformSkip && counts.cancelled === 0 && stable,
    allCasesExecuted: counts.skipped === 0, platformLimitations, skipped,
    log: relative(appRoot, tapPath).replaceAll('\\', '/'), tapSha256: hash(tap) };
  const summaryPath = resolve(outputDirectory, 'regression.json');
  await writeFile(summaryPath, JSON.stringify(summary, null, 2) + '\n', { flag: 'wx' });
  return { ...summary, summaryPath };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 2) throw Error('INTERVIEW_REGRESSION_UNKNOWN_ARGUMENT');
  const result = await verifyInterviewBackend();
  console.log(JSON.stringify({ success: result.success, fileCount: result.fileCount, counts: result.counts,
    stable: result.stable, allCasesExecuted: result.allCasesExecuted, platformLimitations: result.platformLimitations,
    summaryPath: result.summaryPath, log: result.log }));
  if (!result.success) process.exitCode = 1;
}
