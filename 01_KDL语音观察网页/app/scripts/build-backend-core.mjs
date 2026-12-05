import ts from 'typescript';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildInterviewWebsocket, interviewWebsocketAssets } from './build-interview-websocket.mjs';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const backendCoreSources = Object.freeze([
  'contracts/interview-question-bank.ts',
  'contracts/interview-stream-contracts.ts',
  'backend/core/interview-stream.mts',
  'backend/core/interview-stream-gateway.mts',
  'contracts/interview-speech-contracts.ts',
  'backend/core/iflytek-protocol.mts',
  'backend/core/iflytek-realtime.mts',
  'backend/core/iflytek-voiceprint.mts',
  'backend/core/iflytek-isv.mts',
  'backend/core/iflytek-runtime.mts',
  'backend/core/interview-speech.mts',
  'contracts/teacher-account-contracts.ts',
  'backend/core/teacher-accounts.mts',
  'contracts/tgmd-contracts.ts',
  'contracts/tgmd-collaboration-contracts.ts',
  'backend/core/tgmd-collaboration-store.mts',
  'backend/core/tgmd-store.mts',
  'backend/core/tgmd-api.mts',
  'backend/core/selection-journal.mts',
  'backend/core/selection-stream.mts',
  'backend/core/online-classroom-store.mts',
  'backend/core/online-classroom-api.mts',
  'backend/core/online-classroom-service.mts',
  'backend/core/shared-material-store.mts',
  'backend/core/shared-material-api.mts',
  'backend/core/shared-material-service.mts',
  'backend/core/interview-quality.mts',
  'backend/core/interview-store.mts',
  'backend/core/interview-api.mts',
  'backend/core/interview-service.mts',
  'backend/core/evidence-store.mts',
  'backend/core/evidence-api.mts',
  'backend/core/evidence-service.mts',
  'backend/core/guidance-store.mts',
  'backend/core/guidance-api.mts',
  'backend/core/guidance-service.mts',
  'backend/core/classroom-guidance.mts',
  'backend/core/stage-guidance.mts',
  'backend/core/asr-contract.mts',
  'backend/core/asr-fair-gate.mts',
  'backend/core/asr-jobs.mts',
  'backend/core/asr-journal.mts',
  'backend/core/writer-maintenance.mts',
  'backend/core/asr-first-text-ack.mts',
  'backend/core/collection-consistent-backup.mts',
  'backend/core/writer-inventory.mts',
  'backend/core/external-writer-verification.mts',
  'backend/core/writer-stop-verification.mts',
  'backend/core/browser-stop-verification.mts',
  'backend/core/collection-backup-source-scope.mts',
  'backend/core/collection-system-backup.mts',
  'backend/core/takeover-preparation.mts',
  'backend/core/supervisor-lease.mts',
  'backend/core/runtime-admission.mts',
  'backend/core/recovery-admission.mts',
  'backend/core/runtime-handoff.mts',
  'backend/core/native-control-helper.mts',
  'backend/core/file-storage-fence.mts',
  'backend/core/managed-external-program.mts',
  'backend/core/sqlite-storage-fence.mts',
  'backend/core/recovery-isolation.mts',
    'backend/core/collection-recovery-rehearsal.mts',
    'backend/core/collection-cohort-backup.mts',
  'backend/core/asr-api.mts',
  'backend/core/asr-service.mts',
  'backend/core/task-execution.mts',
  'backend/core/background-lease.mts',
  'backend/core/background-worker.mts',
  'backend/core/release-integrity.mts',
  'backend/core/release-activation.mts',
  'backend/core/frontend-release.mts',
  'backend/core/frontend-stage.mts',
  'backend/core/frontend-publication.mts',
  'backend/nitro/bridge.mts',
  'backend/nitro/load-classroom-nitro.mts',
]);
export const backendDeclarationSources = Object.freeze(['config/asr.mjs', 'config/asr-hotwords.mjs']);
const manifestPath = resolve(app, 'backend/core-build-manifest.json');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const name = path => relative(app, path).replaceAll('\\', '/');
const fail = code => { throw Object.assign(Error(code), { code }); };

// Compile the actual framework-independent sources; only these fixed modules
// are emitted. Imported legacy modules are checked, never copied or rewritten.
export function buildBackendCore({ checkOnly = false } = {}) {
  buildInterviewWebsocket(app, checkOnly);
  const configPath = resolve(app, 'tsconfig.backend-core.json');
  const read = ts.readConfigFile(configPath, ts.sys.readFile);
  if (read.error) fail('BACKEND_CORE_CONFIG_INVALID');
  const config = ts.parseJsonConfigFileContent(read.config, ts.sys, app, undefined, configPath);
  if (!config.options.strict || !config.options.checkJs || config.options.noCheck || config.options.skipLibCheck
    || !config.options.noEmitOnError || config.options.noEmit || !config.options.declaration
    || config.options.module !== ts.ModuleKind.NodeNext || config.options.moduleResolution !== ts.ModuleResolutionKind.NodeNext)
    fail('BACKEND_CORE_STRICT_CONFIG_REQUIRED');
  const roots = [...backendCoreSources, ...backendDeclarationSources];
  if (config.fileNames.length !== roots.length || roots.some(path => !config.fileNames.map(name).includes(path)))
    fail('BACKEND_CORE_SOURCE_SCOPE_CHANGED');
  // Resolve these JS authorities directly even if an older generated declaration
  // exists beside them. Their declarations are outputs, never compiler inputs.
  const declarationPaths = new Set(backendDeclarationSources.map(path => resolve(app, path.replace(/\.mjs$/, '.d.mts'))));
  const host = ts.createCompilerHost(config.options);
  const fileExists = host.fileExists.bind(host);
  host.fileExists = path => !declarationPaths.has(resolve(path)) && fileExists(path);
  const program = ts.createProgram({ rootNames: config.fileNames, options: config.options, host });
  const diagnostics = [...config.errors, ...ts.getPreEmitDiagnostics(program)];
  if (diagnostics.length) {
    process.stderr.write(ts.formatDiagnosticsWithColorAndContext(diagnostics, {
      getCurrentDirectory: () => app, getCanonicalFileName: path => path, getNewLine: () => '\n',
    }));
    fail('BACKEND_CORE_TYPE_ERRORS');
  }
  const sources = program.getSourceFiles().filter(source => !source.isDeclarationFile
    && !name(source.fileName).startsWith('../') && !name(source.fileName).startsWith('node_modules/'));
  for (const source of sources) {
    if (/^[ \t]*\/\/\s*@ts-(?:nocheck|ignore)\b/m.test(source.text)
      || /@ts-expect-error\b/.test(source.text)) fail('BACKEND_CORE_SUPPRESSION');
    if (hash(source.text) !== hash(readFileSync(source.fileName))) fail('BACKEND_CORE_SOURCE_CHANGED');
  }
  const inputs = [...new Set(['tsconfig.backend.json', 'tsconfig.backend-core.json', 'scripts/build-backend-core.mjs',
    'package.json', 'package-lock.json', 'scripts/build-interview-websocket.mjs', ...interviewWebsocketAssets, ...sources.map(source => name(source.fileName))])].sort()
    .map(path => ({ path, sha256: hash(readFileSync(resolve(app, path))) }));
  const outputPaths = new Set([...backendCoreSources.flatMap(path => path.endsWith('.mts') ? [path.replace(/\.mts$/, '.mjs'), path.replace(/\.mts$/, '.d.mts')] : [path.replace(/\.ts$/, '.js'), path.replace(/\.ts$/, '.d.ts')]),
    ...backendDeclarationSources.map(path => path.replace(/\.mjs$/, '.d.mts'))]);
  const outputs = new Map();
  const emitted = program.emit(undefined, (path, contents) => {
    const target = relative(config.options.outDir, path).replaceAll('\\', '/');
    if (outputPaths.has(target)) outputs.set(target, '// Generated by scripts/build-backend-core.mjs; edit the adjacent source.\n' + contents);
  });
  if (emitted.emitSkipped || emitted.diagnostics.length || outputs.size !== outputPaths.size) fail('BACKEND_CORE_EMIT_INCOMPLETE');
  const manifest = { schema: 'kdl.backend.core-build.v1', typescript: ts.version, node: '>=24',
    sourceInputsHash: hash(JSON.stringify(inputs)), inputs,
    outputs: [...outputs].map(([path, contents]) => ({ path, sha256: hash(contents) })).sort((a, b) => a.path.localeCompare(b.path)) };
  const manifestBytes = JSON.stringify(manifest, null, 2) + '\n';
  if (inputs.some(input => hash(readFileSync(resolve(app, input.path))) !== input.sha256)) fail('BACKEND_CORE_SOURCE_CHANGED');
  if (checkOnly) {
    if (!existsSync(manifestPath) || readFileSync(manifestPath, 'utf8') !== manifestBytes
      || [...outputs].some(([path, contents]) => !existsSync(resolve(app, path)) || readFileSync(resolve(app, path), 'utf8') !== contents))
      fail('BACKEND_CORE_BUILD_STALE');
  } else {
    for (const [path, contents] of outputs) writeFileSync(resolve(app, path), contents);
    writeFileSync(manifestPath, manifestBytes);
  }
  return { status: checkOnly ? 'BACKEND_CORE_CURRENT' : 'BACKEND_CORE_BUILT', ...manifest };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.slice(2).some(arg => arg !== '--check')) fail('BACKEND_CORE_UNKNOWN_ARGUMENT');
    console.log(JSON.stringify(buildBackendCore({ checkOnly: process.argv.includes('--check') }), null, 2));
  } catch (error) {
    console.error(JSON.stringify({ status: 'BACKEND_CORE_FAILED', code: error.code ?? 'BUILD_ERROR', message: error.message }));
    process.exitCode = 1;
  }
}
