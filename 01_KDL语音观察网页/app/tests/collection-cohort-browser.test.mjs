import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, posix } from 'node:path';
import ts from 'typescript';
import { verifyCollectedBrowserSnapshot } from '../backend/core/collection-cohort-backup.mjs';

const fixturePath = '/tests/fixtures/browser-write-fence.mjs';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
test('a real Chrome export from all nine original repositories passes the independent Node archive verifier', { timeout: 120000 }, async t => {
  const sources = new Map(), hashes = new Map(), errors = [], external = [];
  async function load(path) {
    if (sources.has(path)) return; assert.ok(path.startsWith('/') && !path.includes('..'));
    const bytes = await readFile(resolve('.' + path)), source = bytes.toString(); hashes.set(path, sha(bytes));
    sources.set(path, path.endsWith('.ts') ? ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true } }).outputText : source);
    const parsed = ts.createSourceFile(path, source, ts.ScriptTarget.ES2023, true, path.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS);
    for (const item of parsed.statements) {
      if (!(ts.isImportDeclaration(item) && !item.importClause?.isTypeOnly || ts.isExportDeclaration(item) && !item.isTypeOnly) || !item.moduleSpecifier || !ts.isStringLiteral(item.moduleSpecifier)) continue;
      const dependency = item.moduleSpecifier.text; assert.ok(dependency.startsWith('.')); await load(posix.resolve(posix.dirname(path), dependency));
    }
  }
  await load(fixturePath);
  const server = createServer((request, response) => {
    const path = new URL(request.url, 'http://fictional.invalid').pathname;
    if (path === '/') { response.writeHead(200, { 'content-type': 'text/html' }); response.end('<!doctype html><title>Fictional source-format verification</title>'); return; }
    const source = sources.get(path); if (source === undefined) { errors.push('UNREGISTERED_SOURCE:' + path); response.writeHead(404); response.end(); return; }
    response.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' }); response.end(source);
  });
  await new Promise((done, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', done); });
  t.after(() => new Promise(done => { server.close(done); server.closeAllConnections(); }));
  const require = createRequire(import.meta.url), moduleRoot = process.env.KDL_TEST_MODULES || 'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
  const { chromium } = require(resolve(moduleRoot, 'playwright'));
  const browser = await chromium.launch({ executablePath: process.env.KDL_TEST_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-proxy-server'] }); t.after(() => browser.close());
  const context = await browser.newContext({ serviceWorkers: 'block' }); t.after(() => context.close()); const origin = 'http://127.0.0.1:' + server.address().port;
  await context.route('**/*', route => { const url = new URL(route.request().url()); if (url.origin === origin && route.request().method() === 'GET') return route.continue(); external.push(url.origin); return route.abort(); });
  const actor = await context.newPage(), operator = await context.newPage();
  for (const page of [actor, operator]) { page.on('pageerror', error => errors.push(error.message)); await page.goto(origin); }
  const call = (page, method) => page.evaluate(async ({ path, method }) => (await import(path))[method](), { path: fixturePath, method });
  const prepared = await call(actor, 'prepareNine'); assert.equal(prepared.databases.length, 9);
  await call(operator, 'begin'); await call(actor, 'confirmAndClose'); assert.equal((await call(operator, 'attemptProof')).ok, true);
  const archive = await operator.evaluate(async () => {
    const { beginOriginQuiescence } = await import('/frontend-pilot/src/services/origin-write-fence.ts');
    const { createConsistentBrowserBackup, verifyConsistentBrowserBackup } = await import('/frontend-pilot/src/services/browser-consistent-backup.ts');
    const proof = await (await beginOriginQuiescence()).prove(), saved = await createConsistentBrowserBackup({ proof });
    await verifyConsistentBrowserBackup(saved); return saved;
  });
  const verified = verifyCollectedBrowserSnapshot(archive);
  assert.equal(verified.origin, origin); assert.equal(verified.sha256, archive.sha256); assert.deepEqual(verified.missing, []); assert.equal(verified.remoteContinuingQuiescence, false);
  assert.equal(archive.firstTextReceipts.length, 1); assert.equal(archive.firstTextReceipts[0].textSha256, sha('  虚构首文原字节😀。\n'));
  assert.equal(archive.storage.databases.length, 9); assert.equal(archive.localMetadata.some(value => value.value.includes('fictional-original-finish')), true);
  await call(operator, 'release');
  for (const [path, expected] of hashes) assert.equal(sha(await readFile(resolve('.' + path))), expected, 'Source changed during real Chrome check: ' + path);
  assert.deepEqual(errors, []); assert.deepEqual(external, []);
  t.diagnostic(JSON.stringify({ scope: 'fictional-real-Chrome-export', databases: 9, firstTextReceipts: 1, networkMutations: 0, supplierCalls: 0, remoteContinuingQuiescence: false, sourceFiles: hashes.size }));
});
