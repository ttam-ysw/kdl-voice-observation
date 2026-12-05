import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, resolve, extname, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..'), projectRoot = resolve(appRoot, '../..');
const snapshotId = 'snapshot_aaefefb0758f4077924427fa9a168785';
const manifestHash = 'c81f4e2cfb37a9a9259008b59708c4bdc5fa914ae4a2748df1ebecd07490f267';
const manifestFileHash = 'e35533b782829fae915d3be60394e842b1440361088f477261c2b19eee841abc';
const fixture = '/tests/fixtures/nuxt-transcription-storage.mjs';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

test('independent TypeScript transcription journal and first-text service retain old IndexedDB data and unknown-result receipts', { timeout: 120000 }, async t => {
  const snapshot = process.env.KDL_NUXT_STORAGE_LEGACY_SNAPSHOT || resolve(projectRoot, '.co-creation/snapshots', snapshotId);
  const manifestBytes = await readFile(resolve(snapshot, 'manifest.json'));
  assert.equal(digest(manifestBytes), manifestFileHash, 'the fixed oracle manifest must not be replaced by current source');
  const manifest = JSON.parse(manifestBytes); assert.equal(manifest.id, snapshotId); assert.equal(manifest.manifestSha256, manifestHash);
  const artifacts = new Map(manifest.artifacts.filter(item => item.relativePath.startsWith('01_KDL语音观察网页/app/')).map(item => [item.relativePath.slice('01_KDL语音观察网页/app/'.length), item]));
  assert.equal(artifacts.get('transcription/task-store.mjs')?.sha256, 'ef6b666f108724b8f2ad5ac8a6aaae836f32d133e7d5f7125f20847e44bb5d19');
  assert.equal(artifacts.get('data/observation-service.mjs')?.sha256, '751692effbacf61c586f3a9ad998a9b6d35708c0795fe14632d5a6da5a81b9e9');
  const output = resolve(appRoot, process.env.KDL_NUXT_TRANSCRIPTION_STORAGE_EVIDENCE || 'evidence/nuxt-transcription-storage-' + new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(output, { recursive: true });
  const report = { scope: 'NUXT_2C_INDEPENDENT_TRANSCRIPTION_STORAGE_AND_FIRST_TEXT', snapshotId, manifestHash, manifestFileHash,
    checkedAt: new Date().toISOString(), legacyFixed: {}, sourceHashes: {}, checks: [], external: [], errors: [], serverErrors: [] };
  const sources = new Map(), currentSources = new Map();
  async function load(url) {
    if (sources.has(url)) return;
    assert.ok(url.startsWith('/') && !url.includes('..'), 'explicit browser source closure is required');
    const legacy = url.startsWith('/legacy/'), name = url.slice(legacy ? '/legacy/'.length : 1), artifact = artifacts.get(name);
    let bytes;
    if (legacy) {
      assert.ok(artifact, 'immutable oracle dependency cannot fall back to current source: ' + name);
      bytes = await readFile(resolve(snapshot, 'blobs', artifact.sha256 + '.bin')); assert.equal(digest(bytes), artifact.sha256);
      report.legacyFixed[name] = artifact.sha256;
    } else {
      bytes = await readFile(resolve(appRoot, name)); currentSources.set(name, bytes); report.sourceHashes[name] = digest(bytes);
      // Shared pure domain/contract rules are allowed; their code remains fixed.
      if (artifact && name.startsWith('data/') && name !== 'data/observation-service.mjs') assert.equal(digest(bytes), artifact.sha256, 'shared domain rule changed: ' + name);
    }
    const content = bytes.toString('utf8'); sources.set(url, content);
    const parsed = ts.createSourceFile(name, content, ts.ScriptTarget.ES2023, true, name.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS);
    const dependencies = [];
    for (const statement of parsed.statements) {
      if (ts.isImportDeclaration(statement) && !statement.importClause?.isTypeOnly && ts.isStringLiteral(statement.moduleSpecifier)) dependencies.push(statement.moduleSpecifier.text);
      if (ts.isExportDeclaration(statement) && !statement.isTypeOnly && statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)) dependencies.push(statement.moduleSpecifier.text);
    }
    for (const specifier of dependencies) {
      assert.ok(specifier.startsWith('.') || specifier.startsWith('/'), 'fixture forbids external or package source: ' + specifier);
      await load(specifier.startsWith('/') ? specifier : posix.resolve(posix.dirname(url), specifier));
    }
  }
  await load(fixture); report.testSourceSha256 = digest(await readFile(fileURLToPath(import.meta.url)));
  const server = createServer((req, res) => {
    try {
      const pathname = new URL(req.url, 'http://fictional.invalid').pathname;
      if (pathname === '/') { res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' }); res.end('<!doctype html><title>Fictional TypeScript transcription storage</title>'); return; }
      const content = sources.get(pathname);
      if (content === undefined) { report.serverErrors.push('UNREGISTERED_FIXTURE_SOURCE:' + pathname); res.writeHead(404); res.end(); return; }
      const code = extname(pathname) === '.ts' ? ts.transpileModule(content, { compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true } }).outputText : content;
      res.writeHead(200, { 'content-type': pathname.endsWith('.json') ? 'application/json' : 'text/javascript', 'cache-control': 'no-store' }); res.end(code);
    } catch (error) { report.serverErrors.push(error.message); res.writeHead(500); res.end(); }
  });
  await new Promise((done, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', done); }); t.after(() => new Promise(done => server.close(done)));
  const require = createRequire(import.meta.url), moduleRoot = process.env.KDL_TEST_MODULES || 'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
  const { chromium } = require(resolve(moduleRoot, 'playwright'));
  const browser = await chromium.launch({ executablePath: process.env.KDL_TEST_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-proxy-server'] }); t.after(() => browser.close());
  const context = await browser.newContext({ serviceWorkers: 'block' }); t.after(() => context.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  await context.route('**/*', route => { const request = route.request(), url = new URL(request.url());
    if (url.origin === origin && request.method() === 'GET') return route.continue();
    report.external.push({ origin: url.origin, path: url.pathname, method: request.method() }); return route.abort(); });
  const page = await context.newPage(); page.on('pageerror', error => report.errors.push(error.message));
  try {
    await page.goto(origin); report.browser = await page.evaluate(() => navigator.userAgent);
    report.result = await page.evaluate(async path => (await import(path)).runTranscriptionStorageChecks(), fixture); report.checks = report.result.checks;
    const before = await page.evaluate(async path => (await import(path)).transcriptionStorageCheckpoint(), fixture); await page.reload();
    const after = await page.evaluate(async path => (await import(path)).transcriptionStorageCheckpoint(), fixture);
    assert.deepEqual(after, before); report.checks.push({ name: 'actual browser reload preserves tasks first text audio bytes original receipts and schemas', passed: true });
    assert.ok(report.checks.length >= 60); assert.ok(report.checks.every(check => check.passed));
    assert.equal(report.external.length, 0); assert.equal(report.errors.length, 0); assert.equal(report.serverErrors.length, 0);
    for (const [name, bytes] of currentSources) assert.equal(digest(await readFile(resolve(appRoot, name))), digest(bytes), 'source changed during verification: ' + name);
    assert.equal(digest(await readFile(fileURLToPath(import.meta.url))), report.testSourceSha256); report.passed = true;
  } catch (failure) { report.passed = false; report.failure = failure instanceof Error ? failure.message : String(failure); throw failure; }
  finally { await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2)); t.diagnostic(output); }
});
