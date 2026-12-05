import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..'), projectRoot = resolve(appRoot, '../..');
const snapshotId = 'snapshot_aaefefb0758f4077924427fa9a168785';
const manifestSha256 = 'c81f4e2cfb37a9a9259008b59708c4bdc5fa914ae4a2748df1ebecd07490f267';
const manifestFileSha256 = 'e35533b782829fae915d3be60394e842b1440361088f477261c2b19eee841abc';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const sourceNames = ['frontend-pilot/src/services/legacy-browser-storage.ts', 'frontend-pilot/src/services/legacy-store-adapters.ts',
  'frontend-pilot/src/services/transcription-task-repository.ts', 'frontend-pilot/src/services/transcription-types.ts',
  'frontend-pilot/src/services/observation-types.ts', 'frontend-pilot/src/services/observation-legacy.d.ts',
  'frontend-pilot/src/services/origin-write-fence.ts',
  'frontend-pilot/src/services/media-ownership-legacy.d.ts',
  'data/browser-write-intent.mjs', 'data/browser-write-intent.d.mts', 'data/browser-participant-roster.mjs', 'data/browser-participant-roster.d.mts',
  'data/value.mjs', 'tests/helpers/restore-fictional-indexeddb.ts', 'tests/fixtures/nuxt-storage-compatibility.mjs'];

test('new legacy storage ports and private backup helpers pass independent strict TypeScript checking', { timeout: 30000 }, () => {
  execFileSync(process.execPath, [resolve(appRoot, 'node_modules/typescript/bin/tsc'), '--strict', '--noEmit', '--target', 'ES2023', '--module', 'NodeNext', '--moduleResolution', 'NodeNext',
    '--allowImportingTsExtensions', '--lib', 'ES2023,DOM,DOM.Iterable', '--types', 'node', '--skipLibCheck', ...sourceNames.filter(name => name.endsWith('.ts'))], { cwd: appRoot, encoding: 'utf8', stdio: 'pipe' });
});

test('seven real IndexedDB databases preserve old/new compatibility and isolated private restoration', { timeout: 90000 }, async t => {
  const snapshotRoot = process.env.KDL_NUXT_STORAGE_LEGACY_SNAPSHOT || resolve(projectRoot, '.co-creation/snapshots', snapshotId);
  const manifestBytes = await readFile(resolve(snapshotRoot, 'manifest.json'));
  assert.equal(digest(manifestBytes), manifestFileSha256, 'must use the fixed pre-migration source manifest; missing baselines cannot pass or skip');
  const manifest = JSON.parse(manifestBytes);
  assert.equal(manifest.id, snapshotId);
  assert.equal(manifest.manifestSha256, manifestSha256);
  const artifacts = new Map(manifest.artifacts.filter(item => item.relativePath.startsWith('01_KDL语音观察网页/app/')).map(item => [item.relativePath.slice('01_KDL语音观察网页/app/'.length), item]));
  const sources = new Map(await Promise.all(sourceNames.map(async name => [name, await readFile(resolve(appRoot, name), 'utf8')])));
  const output = resolve(appRoot, process.env.KDL_NUXT_STORAGE_EVIDENCE || 'evidence/nuxt-storage-compatibility-' + new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(output, { recursive: true });
  const report = { scope: 'BATCH_0_FICTIONAL_REAL_INDEXEDDB_COMPATIBILITY', checkedAt: new Date().toISOString(), snapshotId, manifestSha256, manifestFileSha256,
    legacyFiles: {}, sources: Object.fromEntries([...sources].map(([name, content]) => [name, digest(content)])), checks: [], external: [], errors: [], serverErrors: [] };
  const server = createServer(async (req, res) => {
    try {
      const pathname = new URL(req.url, 'http://fictional.invalid').pathname;
      if (pathname === '/') { res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' }); res.end('<!doctype html><title>Fictional seven database compatibility</title>'); return; }
      const name = pathname.slice(1);
      if (sources.has(name)) {
        const content = sources.get(name);
        const js = extname(name) === '.ts' ? ts.transpileModule(content, { compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true } }).outputText : content;
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' }); res.end(js); return;
      }
      if (pathname.startsWith('/legacy/')) {
        const legacyName = pathname.slice('/legacy/'.length), artifact = artifacts.get(legacyName);
        if (!artifact) { report.serverErrors.push('MISSING_FIXED_LEGACY_SOURCE:' + legacyName); res.writeHead(404); res.end(); return; }
        const bytes = await readFile(resolve(snapshotRoot, 'blobs', artifact.sha256 + '.bin'));
        assert.equal(digest(bytes), artifact.sha256); report.legacyFiles[legacyName] = artifact.sha256;
        res.writeHead(200, { 'content-type': extname(legacyName) === '.json' ? 'application/json' : 'text/javascript', 'cache-control': 'no-store' }); res.end(bytes); return;
      }
      res.writeHead(404); res.end();
    } catch (error) { report.serverErrors.push(error.message); res.writeHead(500); res.end(); }
  });
  await new Promise((done, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', done); });
  t.after(() => new Promise(done => server.close(done)));
  const origin = `http://127.0.0.1:${server.address().port}`, require = createRequire(import.meta.url);
  const { chromium } = require(resolve(process.env.KDL_TEST_MODULES || 'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules', 'playwright'));
  const browser = await chromium.launch({ executablePath: process.env.KDL_TEST_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-proxy-server'] });
  t.after(() => browser.close());
  const context = await browser.newContext({ serviceWorkers: 'block' }); t.after(() => context.close());
  await context.route('**/*', route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin === origin && request.method() === 'GET') return route.continue();
    report.external.push({ origin: url.origin, path: url.pathname, method: request.method() }); return route.abort();
  });
  const page = await context.newPage(); page.on('pageerror', error => report.errors.push(error.message));
  try {
    await page.goto(origin);
    report.browser = await page.evaluate(() => navigator.userAgent);
    report.result = await page.evaluate(async () => (await import('/tests/fixtures/nuxt-storage-compatibility.mjs')).runStorageCompatibility());
    report.checks = report.result.checks;
    const beforeReload = await page.evaluate(async () => (await import('/tests/fixtures/nuxt-storage-compatibility.mjs')).readStorageCompatibilityCheckpoint());
    await page.reload();
    const afterReload = await page.evaluate(async () => (await import('/tests/fixtures/nuxt-storage-compatibility.mjs')).readStorageCompatibilityCheckpoint());
    assert.deepEqual(afterReload, beforeReload);
    report.checks.push({ name: 'actual browser page reload retains all seven original database rows hashes and domain identities', pass: true });
    assert.ok(report.checks.length >= 35); assert.ok(report.checks.every(check => check.pass));
    assert.equal(report.external.length, 0); assert.equal(report.errors.length, 0); assert.equal(report.serverErrors.length, 0);
    // Concurrent edits cannot silently inherit evidence produced by another source.
    for (const [name, content] of sources) assert.equal(digest(await readFile(resolve(appRoot, name))), digest(content), 'source changed during verification: ' + name);
    report.completed = true;
  } finally {
    await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
    t.diagnostic(output);
  }
});
