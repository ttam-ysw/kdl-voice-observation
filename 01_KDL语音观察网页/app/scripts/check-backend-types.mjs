import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { buildBackendCore } from './build-backend-core.mjs';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const checkedJavaScript = [
  "backend/m028-online-api.mjs",
  "backend/m028-shared-api.mjs",
  "backend/m028-interview-api.mjs",
  "backend/m028-online-store.mjs",
  "backend/m028-shared-store.mjs",
  "backend/asr/contract.mjs",
  "fusion/guidance-catalog.mjs",
  "config/asr.mjs",
  "config/asr-hotwords.mjs",
  "backend/m028-interview-store.mjs",
  "fusion/online-evidence.mjs",
  "backend/asr-server.mjs",
  "adapters/asr-http.mjs",
  "adapters/node-http.mjs",
  "backend/core.mjs",
  "config/server.mjs",
  "backend/asr/aliyun.mjs",
  "backend/asr/doubao.mjs",
  "backend/asr/audio.mjs",
  "backend/asr/audio-diagnostics.mjs",
  "backend/asr/jobs.mjs",
  "backend/asr/fair-gate.mjs",
  "backend/asr/progress-log.mjs",
  "backend/local-server.mjs",
  "backend/m025-server.mjs",
  "backend/nuxt-frontend.mjs",
  "backend/m014-server.mjs",
  "backend/fusion-gateway.mjs",
  "config/site-registration.mjs",
  "backend/m025-members.mjs",
  "backend/m014-authorization.mjs",
  "backend/legacy-write-admission.mjs",
  "backend/m020-authorization.mjs",
  "backend/m021-unlimited-authorization.mjs",
  "backend/m024-authorization.mjs",
  "backend/m027-service-authorization.mjs",
  "backend/collection-recovery.mjs",
  "backend/m028-evidence-api.mjs",
  "backend/m028-evidence-store.mjs",
  "backend/m028-existing-budget.mjs",
  "backend/m028-guidance-api.mjs",
  "backend/m028-guidance-store.mjs",
  "backend/m028-classroom-guidance.mjs",
  "backend/m028-stage-guidance.mjs",
  "fusion/guidance-prompts.mjs",
  "backend/deployment-server.mjs",
  "backend/m014-iphone.mjs",
  "scripts/serve-iphone-lan.mjs",
  "scripts/build-m011-local.mjs",
  "scripts/serve.mjs",
  "config/development.mjs",
  "scripts/files.mjs",
  "config/deployment.mjs",
  "scripts/start-m023-deployment.mjs",
  "scripts/start-m024-production.mjs",
  "scripts/collection-maintenance.mjs",
  "scripts/start-collection-worker.mjs",
  "scripts/start-managed-release.mjs",
  "scripts/select-application-release.mjs",
  "backend/m028-classification-runtime.mjs",
  "backend/m028-secret-files.mjs",
  "backend/m028-deepseek-classifier.mjs",
  "backend/m028-deepseek-advisor.mjs",
  "backend/m028-provider-response.mjs",
  "fusion/interview-document.mjs",
  "data/value.mjs"
];
const requiredTypes = [
  'contracts/interview-stream-contracts.ts',
  'backend/core/interview-stream.mts',
  'backend/core/interview-stream-gateway.mts',
  'backend/types/interview-stream.ts',
  'contracts/interview-speech-contracts.ts',
  'backend/core/iflytek-protocol.mts',
  'backend/core/iflytek-realtime.mts',
  'backend/core/iflytek-voiceprint.mts',
  'backend/core/iflytek-isv.mts',
  'backend/core/iflytek-runtime.mts',
  'backend/core/interview-speech.mts',
  'backend/types/interview-speech.ts',
  'backend/types/asr-first-text-ack.ts',
  'backend/core/online-classroom-store.mts',
  'backend/core/online-classroom-api.mts',
  'backend/core/online-classroom-service.mts',
  'backend/core/shared-material-store.mts',
  'backend/core/shared-material-api.mts',
  'backend/core/shared-material-service.mts',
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
  "backend/types/collection-api.ts",
  "backend/types/online-store.ts",
  "backend/types/online-store.type-test.ts",
  "backend/types/shared-store.ts",
  "backend/types/shared-store.type-test.ts",
  "backend/types/asr-contract.ts",
  "contracts/collection-contracts.ts",
  "contracts/collection-contracts.type-test.ts",
  "backend/types/interview-store.ts",
  "backend/types/interview-store.type-test.ts",
  "backend/types/online-evidence.ts",
  "backend/types/asr-providers.ts",
  "backend/types/asr-audio.ts",
  "backend/types/asr-jobs.ts",
  "backend/types/asr-jobs.type-test.ts",
  "backend/types/asr-http.ts",
  "backend/types/asr-http.type-test.ts",
  "backend/types/persistent-state.ts",
  "backend/types/persistent-state.type-test.ts",
  "backend/types/team-gateway.ts",
  "backend/types/team-gateway.type-test.ts",
  "backend/types/nuxt-frontend.ts",
  "backend/types/nuxt-frontend.type-test.ts",
  "backend/types/evidence-store.ts",
  "backend/types/evidence-store.type-test.ts",
  "backend/types/existing-budget.ts",
  "backend/types/existing-budget.type-test.ts",
  "backend/types/guidance-store.ts",
  "backend/types/guidance-store.type-test.ts",
  "backend/types/classification-providers.ts",
  "backend/types/classification-providers.type-test.ts",
  "backend/types/classification-runtime.ts",
  "backend/types/classification-runtime.type-test.ts",
  "backend/types/deployment-entry.ts",
  "backend/types/deployment-entry.type-test.ts",
  "backend/types/deployment-transport.ts",
  "backend/types/interview-document.ts",
  "backend/types/secret-files.ts",
  "backend/types/secret-files.type-test.ts",
  "backend/types/deployment-transport.type-test.ts"
];
const name = path => relative(app, path).replaceAll('\\', '/');
const fingerprint = path => createHash('sha256').update(readFileSync(join(app, path))).digest('hex');
const fail = code => { throw Object.assign(Error(code), { code }); };

export function checkBackendTypes() {
  buildBackendCore({ checkOnly: true });
  const configPath = join(app, 'tsconfig.backend.json');
  const read = ts.readConfigFile(configPath, ts.sys.readFile);
  if (read.error) fail('BACKEND_TYPES_CONFIGURATION_INVALID');
  const config = ts.parseJsonConfigFileContent(read.config, ts.sys, app, undefined, configPath);
  for (const option of ['strict', 'allowJs', 'checkJs', 'noEmit', 'allowImportingTsExtensions', 'verbatimModuleSyntax']) {
    if (config.options[option] !== true) fail('BACKEND_TYPES_REQUIRED_OPTION_' + option);
  }
  if (config.options.noCheck || config.options.skipLibCheck || config.options.module !== ts.ModuleKind.NodeNext
    || config.options.moduleResolution !== ts.ModuleResolutionKind.NodeNext)
    fail('BACKEND_TYPES_CHECK_DISABLED_OR_MODULE_CHANGED');
  const packageJson = JSON.parse(readFileSync(join(app, 'package.json'), 'utf8'));
  const lock = JSON.parse(readFileSync(join(app, 'package-lock.json'), 'utf8'));
  const nodeTypes = JSON.parse(readFileSync(join(app, 'node_modules/@types/node/package.json'), 'utf8'));
  for (const [dependency, version] of [['typescript', ts.version], ['@types/node', nodeTypes.version]]) {
    if (packageJson.devDependencies?.[dependency] !== version
      || lock.packages?.['']?.devDependencies?.[dependency] !== version
      || lock.packages?.['node_modules/' + dependency]?.version !== version)
      fail('BACKEND_TYPES_VERSION_LOCK_MISMATCH');
  }
  const roots = config.fileNames.map(name);
  if ([...checkedJavaScript, ...requiredTypes].some(path => !roots.includes(path))) fail('BACKEND_TYPES_SCOPE_INCOMPLETE');
  const program = ts.createProgram({ rootNames: config.fileNames, options: config.options });
  const sources = program.getSourceFiles().filter(source => !source.isDeclarationFile
    && !name(source.fileName).startsWith('../') && !name(source.fileName).startsWith('node_modules/'));
  const javascript = sources.filter(source => /\.[cm]?js$/.test(source.fileName));
  if (javascript.length !== checkedJavaScript.length
    || javascript.some(source => !checkedJavaScript.includes(name(source.fileName)))) fail('BACKEND_TYPES_UNDECLARED_JAVASCRIPT_SCOPE');
  for (const source of sources) {
    if (/^[ \t]*\/\/\s*@ts-(?:nocheck|ignore)\b/m.test(source.text)) fail('BACKEND_TYPES_CHECK_SUPPRESSION');
    if (!source.fileName.endsWith('.type-test.ts') && /@ts-expect-error\b/.test(source.text)) fail('BACKEND_TYPES_UNEXPECTED_ERROR_SUPPRESSION');
    if (!/\.[cm]?js$/.test(source.fileName)) continue;
    for (const statement of source.statements) {
      if ((ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement))
        && statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)
        && /\.[cm]?ts$/.test(statement.moduleSpecifier.text)) fail('BACKEND_TYPES_RUNTIME_TS_IMPORT');
    }
  }
  const inputs = [...new Set(['tsconfig.backend.json', 'package.json', 'package-lock.json',
    'scripts/check-backend-types.mjs', ...sources.map(source => name(source.fileName))])].sort();
  const before = inputs.map(path => ({ path, sha256: fingerprint(path) }));
  // Compare against the text actually loaded by the compiler, not just two
  // later disk reads: another chat may edit a shared file while it is checked.
  if (sources.some(source => createHash('sha256').update(source.text).digest('hex') !== fingerprint(name(source.fileName))))
    fail('BACKEND_TYPES_SOURCE_CHANGED_DURING_CHECK');
  const diagnostics = [...config.errors, ...ts.getPreEmitDiagnostics(program)];
  if (diagnostics.length) {
    process.stderr.write(ts.formatDiagnosticsWithColorAndContext(diagnostics,
      { getCurrentDirectory: () => app, getCanonicalFileName: path => path, getNewLine: () => '\n' }));
    fail('BACKEND_TYPES_DIAGNOSTICS');
  }
  if (before.some(entry => fingerprint(entry.path) !== entry.sha256)) fail('BACKEND_TYPES_SOURCE_CHANGED_DURING_CHECK');
  return { status: 'BACKEND_TYPES_PASSED', typescript: ts.version, nodeTypes: nodeTypes.version,
    strict: true, checkJs: true, noEmit: true, checkedJavaScript,
    checkedTypeScript: sources.filter(source => /\.[cm]?ts$/.test(source.fileName)).map(source => name(source.fileName)).sort(),
    inputs: before, limitations: ['Selected collection HTTPS/deployment/LAN gateways, current deployment startup, provider activation/assembly and complete static dependencies, stores, authorization, recovery, standalone ASR and connected Iflytek interview/voiceprint core; historical pilot CLIs and Python remain outside this check.',
      'Compile-time frontend DTO compatibility does not replace runtime validation, device checks or user acceptance.'] };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 2) fail('BACKEND_TYPES_UNKNOWN_ARGUMENT');
    console.log(JSON.stringify(checkBackendTypes(), null, 2));
  } catch (error) {
    console.error(JSON.stringify({ status: 'BACKEND_TYPES_FAILED', code: error.code ?? 'BACKEND_TYPES_ERROR', message: error.message }));
    process.exitCode = 1;
  }
}
