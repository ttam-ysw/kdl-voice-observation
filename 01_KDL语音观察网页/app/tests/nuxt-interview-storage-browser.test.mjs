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
const useWebKit = process.env.KDL_INTERVIEW_STORAGE_WEBKIT === '1';
const beforeRelative = 'evidence/nuxt-interview-2d-20261016/source-before.json';
const beforeHash = '8c26eb53732ac82bf5c90ab32c455bad1b47b641f82594a93eaa79a7a7d45254';
const fixed = {
  'storage/interview-store.mjs': '639d72991c7b75aa2e95ebb4e82c54d196a69a41d3cae24db25fd4106e7bc0ec',
  'fusion/interview-session.mjs': '4a322b99b11161ee220376b722e54a0979918355b6b54253b135345bddfc27fd',
};
const fixture = '/tests/fixtures/nuxt-interview-storage.mjs';
const hash = value => createHash('sha256').update(value).digest('hex');
const typeFiles = ['frontend-pilot/src/services/interview-types.ts', 'frontend-pilot/src/services/interview-domain.d.ts',
  'frontend-pilot/src/services/interview-repository.ts', 'frontend-pilot/src/services/observation-legacy.d.ts', 'frontend-pilot/src/services/interview-strategy-legacy.d.ts'];

test('independent interview repository and public types pass strict TypeScript checking', { timeout: 30000 }, () => {
  execFileSync(process.execPath, [resolve(root, 'node_modules/typescript/bin/tsc'), '--strict', '--noEmit', '--target', 'ES2023', '--module', 'NodeNext', '--moduleResolution', 'NodeNext',
    '--allowImportingTsExtensions', '--lib', 'ES2023,DOM,DOM.Iterable', '--types', 'node,vite/client', '--skipLibCheck', ...typeFiles], { cwd: root, encoding: 'utf8', stdio: 'pipe' });
});

test('independent TypeScript interview repository retains fixed-old real IndexedDB sources and bidirectional v1 compatibility', { timeout: useWebKit ? 180000 : 90000 }, async t => {
  const beforeFile = resolve(root, process.env.KDL_NUXT_INTERVIEW_SOURCE_BEFORE || beforeRelative), beforeBytes = await readFile(beforeFile);
  assert.equal(hash(beforeBytes), beforeHash, 'fixed pre-migration bytes cannot be replaced by current source');
  const before = JSON.parse(beforeBytes);
  const output = resolve(root, process.env.KDL_NUXT_INTERVIEW_STORAGE_EVIDENCE || 'evidence/nuxt-interview-storage-' + (useWebKit ? 'webkit-' : '') + new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(output, { recursive: true });
  const report = { scope: 'NUXT_2D_INDEPENDENT_INTERVIEW_REPOSITORY', sourceBefore: beforeRelative, sourceBeforeSha256: beforeHash,
    checkedAt: new Date().toISOString(), fixedLegacySources: {}, currentSources: {}, checks: [], errors: [], external: [], serverErrors: [] };
  const sources = new Map(), current = new Map();
  async function load(url) {
    if (sources.has(url)) return;
    assert.ok(url.startsWith('/') && !url.includes('..'), 'explicit local source closure required');
    const legacy = url.startsWith('/legacy/'), name = url.slice(legacy ? 8 : 1);
    let bytes;
    if (legacy) {
      const oracle = before.files[name]; assert.ok(oracle && fixed[name], 'missing fixed oracle dependency: ' + name);
      assert.equal(oracle.sha256, fixed[name]); bytes = Buffer.from(oracle.base64, 'base64'); assert.equal(hash(bytes), fixed[name]);
      report.fixedLegacySources[name] = hash(bytes);
    } else {
      bytes = await readFile(resolve(root, name)); current.set(name, bytes); report.currentSources[name] = hash(bytes);
      if (name === 'fusion/interview-session.mjs') assert.equal(hash(bytes), fixed[name], 'shared pure validators must remain unchanged');
    }
    const source = bytes.toString('utf8'); sources.set(url, source);
    const parsed = ts.createSourceFile(name, source, ts.ScriptTarget.ES2023, true, name.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS);
    for (const statement of parsed.statements) {
      const imported = ts.isImportDeclaration(statement) && !statement.importClause?.isTypeOnly;
      const exported = ts.isExportDeclaration(statement) && !statement.isTypeOnly;
      if ((!imported && !exported) || !statement.moduleSpecifier || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
      const dependency = statement.moduleSpecifier.text;
      assert.ok(dependency.startsWith('.') || dependency.startsWith('/'), 'browser fixture cannot load external/package dependency: ' + dependency);
      await load(dependency.startsWith('/') ? dependency : posix.resolve(posix.dirname(url), dependency));
    }
  }
  await load(fixture);
  assert.ok(!report.currentSources['storage/interview-store.mjs'], 'new repository must own its IDB requests independently of the old store');
  report.testSourceSha256 = hash(await readFile(fileURLToPath(import.meta.url)));
  const server = createServer((req, res) => {
    try {
      const pathname = new URL(req.url, 'http://fictional.invalid').pathname;
      if (pathname === '/') { res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' }); res.end('<!doctype html><title>Fictional Nuxt interview storage</title>'); return; }
      const source = sources.get(pathname);
      if (source === undefined) { report.serverErrors.push('UNREGISTERED_SOURCE:' + pathname); res.writeHead(404); res.end(); return; }
      const code = extname(pathname) === '.ts' ? ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true } }).outputText : source;
      res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' }); res.end(code);
    } catch (error) { report.serverErrors.push(error.message); res.writeHead(500); res.end(); }
  });
  await new Promise((done, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', done); }); t.after(() => new Promise(done => server.close(done)));
  const require = createRequire(import.meta.url), modules = process.env.KDL_TEST_MODULES || 'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
  const { chromium, webkit } = require(resolve(modules, 'playwright'));
  const browser = useWebKit ? null : await chromium.launch({ executablePath: process.env.KDL_TEST_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-proxy-server'] });
  if (browser) t.after(() => browser.close());
  const context = useWebKit
    ? await webkit.launchPersistentContext(resolve(root, '../../.tmp-interview-webkit-profiles', 'storage-range-' + Date.now()), { headless: true, serviceWorkers: 'block' })
    : await browser.newContext({ serviceWorkers: 'block' });
  t.after(() => context.close());
  report.environment = useWebKit ? 'WINDOWS_WEBKIT_PERSISTENT_ASCII_PROFILE_REAL_IDB' : 'CHROME_REAL_IDB';
  const origin = 'http://127.0.0.1:' + server.address().port;
  await context.route('**/*', route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin === origin && req.method() === 'GET') return route.continue();
    report.external.push({ origin: url.origin, path: url.pathname, method: req.method() }); return route.abort();
  });
  const page = await context.newPage(); page.on('pageerror', error => report.errors.push(error.message));
  try {
    await page.goto(origin); report.browser = await page.evaluate(() => navigator.userAgent);
    report.result = await page.evaluate(async path => (await import(path)).runInterviewStorageChecks(), fixture); report.checks = report.result.checks;
    const checkpoint = await page.evaluate(async path => (await import(path)).interviewStorageCheckpoint(), fixture); await page.reload();
    const recovered = await page.evaluate(async path => (await import(path)).interviewStorageCheckpoint(), fixture);
    assert.deepEqual(recovered, checkpoint); report.checks.push({ name: 'actual browser reload preserves both complete raw database checkpoints', passed: true });
    assert.ok(report.checks.length >= 50); assert.ok(report.checks.every(check => check.passed));
    assert.equal(report.external.length, 0); assert.equal(report.errors.length, 0); assert.equal(report.serverErrors.length, 0);
    for (const [name, bytes] of current) assert.equal(hash(await readFile(resolve(root, name))), hash(bytes), 'source changed during verification: ' + name);
    assert.equal(hash(await readFile(beforeFile)), beforeHash); assert.equal(hash(await readFile(fileURLToPath(import.meta.url))), report.testSourceSha256); report.passed = true;
  } catch (error) {
    report.passed = false; report.failure = error instanceof Error ? error.message : String(error);
    report.checks = await page.evaluate(async path => (await import(path)).interviewStorageProgress(), fixture).catch(() => report.checks);
    throw error;
  }
  finally { await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2)); t.diagnostic(output); }
});
