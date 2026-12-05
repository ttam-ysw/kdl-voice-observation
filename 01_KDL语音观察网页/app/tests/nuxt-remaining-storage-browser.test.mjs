import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { dirname, resolve, extname, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const beforeRelative = 'evidence/nuxt-sync-export-3a-20261016/source-before.json';
const beforeHash = 'ea0933ed26d815553be3b4eaafcbef227c9bb3440221684e4ad86a9a2eeac006';
const fixed = {
  'frontend/fusion-portal-store.js': 'ed5593bc763230b47f29c467b8d70d63985009d581c0aa748b78a0421fd920cd',
  'data/session-navigation.mjs': '5888277b74208ae5d6c79514359550c52134a7f130ea3cf59d17b31c360b7fd1',
  'fusion/derived-store.mjs': 'f95c76eda705a00a0b7be054de02ad353df41dfcaf750fdc4935008c0938435c',
  'fusion/guidance-store.mjs': 'ce9caed3c630733e7db95214c117680cfe4bd8daee5ebda1addb80f4263f8514',
};
const fixture = '/tests/fixtures/nuxt-remaining-storage.mjs';
const hash = value => createHash('sha256').update(value).digest('hex');
const types = ['storage-repository-types.ts', 'storage-domain.d.ts', 'observation-legacy.d.ts', 'portal-repository.ts',
  'navigation-contract.ts', 'navigation-repository.ts', 'derived-repository.ts', 'guidance-repository.ts'].map(name => 'frontend-pilot/src/services/' + name);

test('four independent repositories and navigation contract pass strict unused-checked TypeScript', { timeout: 30000 }, () => {
  execFileSync(process.execPath, [resolve(root, 'node_modules/typescript/bin/tsc'), '--strict', '--noEmit', '--noUnusedLocals', '--noUnusedParameters',
    '--target', 'ES2023', '--module', 'NodeNext', '--moduleResolution', 'NodeNext', '--allowImportingTsExtensions', '--lib', 'ES2023,DOM,DOM.Iterable', '--types', 'node', '--skipLibCheck', ...types],
    { cwd: root, encoding: 'utf8', stdio: 'pipe' });
});

test('independent remaining TypeScript stores preserve fixed-old real IndexedDB CAS transactions identities and bidirectional v1 schemas', { timeout: 90000 }, async t => {
  const beforeFile = resolve(root, process.env.KDL_NUXT_REMAINING_SOURCE_BEFORE || beforeRelative), beforeBytes = await readFile(beforeFile);
  assert.equal(hash(beforeBytes), beforeHash, 'fixed pre-migration source bytes cannot be replaced by current implementation');
  const before = JSON.parse(beforeBytes), oracle = new Map(before.files.map(row => [row.path, row]));
  for (const [name, expected] of Object.entries(fixed)) assert.equal(oracle.get(name)?.sha256, expected);
  const output = resolve(root, process.env.KDL_NUXT_REMAINING_STORAGE_EVIDENCE || 'evidence/nuxt-remaining-storage-' + new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(output, { recursive: true });
  const report = { scope: 'NUXT_3A_FOUR_INDEPENDENT_REMAINING_REPOSITORIES', sourceBefore: beforeRelative, sourceBeforeSha256: beforeHash,
    checkedAt: new Date().toISOString(), fixedLegacySources: {}, currentSources: {}, checks: [], errors: [], external: [], serverErrors: [] };
  const sources = new Map(), current = new Map();
  async function load(url) {
    if (sources.has(url)) return;
    assert.ok(url.startsWith('/') && !url.includes('..'), 'explicit fixture source closure is required');
    const legacy = url.startsWith('/legacy/'), name = url.slice(legacy ? 8 : 1); let bytes;
    if (legacy) {
      const entry = oracle.get(name); assert.ok(entry, 'fixed oracle dependency cannot fall back to current source: ' + name);
      bytes = Buffer.from(entry.base64, 'base64'); assert.equal(hash(bytes), entry.sha256); report.fixedLegacySources[name] = hash(bytes);
    } else {
      bytes = await readFile(resolve(root, name)); current.set(name, bytes); report.currentSources[name] = hash(bytes);
      if (name.startsWith('data/') || name.startsWith('fusion/')) assert.equal(hash(bytes), oracle.get(name)?.sha256, 'shared pure rules must retain original source bytes: ' + name);
    }
    const source = bytes.toString('utf8'); sources.set(url, source);
    const parsed = ts.createSourceFile(name, source, ts.ScriptTarget.ES2023, true, name.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS);
    for (const statement of parsed.statements) {
      const imported = ts.isImportDeclaration(statement) && !statement.importClause?.isTypeOnly;
      const exported = ts.isExportDeclaration(statement) && !statement.isTypeOnly;
      if ((!imported && !exported) || !statement.moduleSpecifier || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
      const dependency = statement.moduleSpecifier.text;
      assert.ok(dependency.startsWith('.') || dependency.startsWith('/'), 'fixture cannot load external/package source: ' + dependency);
      await load(dependency.startsWith('/') ? dependency : posix.resolve(posix.dirname(url), dependency));
    }
  }
  await load(fixture);
  for (const name of Object.keys(fixed)) assert.ok(!report.currentSources[name], 'new repositories cannot call or import the old store: ' + name);
  report.testSourceSha256 = hash(await readFile(fileURLToPath(import.meta.url)));
  const server = createServer((req, res) => {
    try {
      const pathname = new URL(req.url, 'http://fictional.invalid').pathname;
      if (pathname === '/') { res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' }); res.end('<!doctype html><title>Fictional four-repository compatibility</title>'); return; }
      const source = sources.get(pathname);
      if (source === undefined) { report.serverErrors.push('UNREGISTERED_SOURCE:' + pathname); res.writeHead(404); res.end(); return; }
      const code = extname(pathname) === '.ts' ? ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true } }).outputText : source;
      res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' }); res.end(code);
    } catch (error) { report.serverErrors.push(error.message); res.writeHead(500); res.end(); }
  });
  await new Promise((done, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', done); }); t.after(() => new Promise(done => server.close(done)));
  const require = createRequire(import.meta.url), modules = process.env.KDL_TEST_MODULES || 'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
  const { chromium } = require(resolve(modules, 'playwright'));
  const browser = await chromium.launch({ executablePath: process.env.KDL_TEST_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-proxy-server'] }); t.after(() => browser.close());
  const context = await browser.newContext({ serviceWorkers: 'block' }); t.after(() => context.close()); const origin = 'http://127.0.0.1:' + server.address().port;
  await context.route('**/*', route => { const req = route.request(), url = new URL(req.url());
    if (url.origin === origin && req.method() === 'GET') return route.continue(); report.external.push({ origin: url.origin, path: url.pathname, method: req.method() }); return route.abort(); });
  const page = await context.newPage(); page.on('pageerror', error => report.errors.push(error.message));
  try {
    await page.goto(origin); report.browser = await page.evaluate(() => navigator.userAgent);
    report.result = await page.evaluate(async path => (await import(path)).runRemainingStorageChecks(), fixture); report.checks = report.result.checks;
    const beforeReload = await page.evaluate(async path => (await import(path)).remainingStorageCheckpoint(), fixture); await page.reload();
    const afterReload = await page.evaluate(async path => (await import(path)).remainingStorageCheckpoint(), fixture);
    assert.deepEqual(afterReload, beforeReload); report.checks.push({ name: 'actual browser reload preserves all eight exact original-format database checkpoints', passed: true });
    assert.ok(report.checks.length >= 80); assert.ok(report.checks.every(row => row.passed));
    assert.equal(report.external.length, 0); assert.equal(report.errors.length, 0); assert.equal(report.serverErrors.length, 0);
    for (const [name, bytes] of current) assert.equal(hash(await readFile(resolve(root, name))), hash(bytes), 'source changed during verification: ' + name);
    assert.equal(hash(await readFile(beforeFile)), beforeHash); assert.equal(hash(await readFile(fileURLToPath(import.meta.url))), report.testSourceSha256); report.passed = true;
  } catch (error) { report.passed = false; report.failure = error instanceof Error ? error.message : String(error); throw error; }
  finally { await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2)); t.diagnostic(output); }
});
