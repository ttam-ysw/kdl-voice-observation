import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..'), projectRoot = resolve(appRoot, '../..');
const sha = value => createHash('sha256').update(value).digest('hex');
const sourceNames = ['frontend-pilot/src/services/capture-journal.ts', 'frontend-pilot/src/services/capture-journal-types.ts',
  'frontend-pilot/src/services/recording/types.ts', 'frontend-pilot/src/services/legacy-browser-storage.ts', 'tests/fixtures/nuxt-capture-journal.mjs'];
test('actual IndexedDB capture journal retains originals through abort cancellation promotion crash and private rescue', { timeout: 90000 }, async t => {
  const snapshotRoot = resolve(projectRoot, '.co-creation/snapshots/snapshot_aaefefb0758f4077924427fa9a168785');
  const manifestBytes = await readFile(resolve(snapshotRoot, 'manifest.json'));
  assert.equal(sha(manifestBytes), 'e35533b782829fae915d3be60394e842b1440361088f477261c2b19eee841abc', 'fixed legacy data source baseline required');
  const manifest = JSON.parse(manifestBytes), prefix = '01_KDL语音观察网页/app/';
  const legacy = new Map(manifest.artifacts.filter(row => row.relativePath.startsWith(prefix + 'data/')).map(row => [row.relativePath.slice(prefix.length), row]));
  const sources = new Map(await Promise.all(sourceNames.map(async name => [name, await readFile(resolve(appRoot, name), 'utf8')])));
  const output = resolve(appRoot, 'evidence/nuxt-capture-journal-' + new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(output, { recursive: true });
  const report = { boundary: 'FICTIONAL_REAL_BROWSER_INDEXEDDB_ONLY_NO_MEDIA_OR_CLOUD', sources: Object.fromEntries([...sources].map(([name, value]) => [name, sha(value)])),
    legacy: {}, checks: [], errors: [], external: [], serverErrors: [], completed: false };
  const server = createServer(async (req, res) => {
    try {
      const pathname = new URL(req.url, 'http://fictional.invalid').pathname;
      if (pathname === '/') { res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' }); res.end('<!doctype html><title>Fictional short capture journal</title>'); return; }
      const name = pathname.slice(1);
      if (sources.has(name)) {
        const content = sources.get(name), javascript = extname(name) === '.ts' ? ts.transpileModule(content, { compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true } }).outputText : content;
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' }); res.end(javascript); return;
      }
      if (pathname.startsWith('/legacy/')) {
        const name = pathname.slice(8), entry = legacy.get(name); assert.ok(entry, 'MISSING_FIXED_LEGACY_SOURCE:' + name);
        const bytes = await readFile(resolve(snapshotRoot, 'blobs', entry.sha256 + '.bin')); assert.equal(sha(bytes), entry.sha256); report.legacy[name] = entry.sha256;
        res.writeHead(200, { 'content-type': extname(name) === '.json' ? 'application/json' : 'text/javascript', 'cache-control': 'no-store' }); res.end(bytes); return;
      }
      res.writeHead(404); res.end();
    } catch (error) { report.serverErrors.push(error.message); res.writeHead(500); res.end(); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const { chromium } = createRequire(import.meta.url)(resolve(process.env.KDL_TEST_MODULES || 'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules', 'playwright'));
  const browser = await chromium.launch({ executablePath: process.env.KDL_TEST_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-proxy-server'] });
  t.after(() => browser.close());
  const context = await browser.newContext({ serviceWorkers: 'block' }); t.after(() => context.close());
  await context.route('**/*', route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin === origin && req.method() === 'GET') return route.continue();
    report.external.push({ origin: url.origin, path: url.pathname, method: req.method() }); return route.abort();
  });
  const page = await context.newPage(); page.on('pageerror', error => report.errors.push(error.message));
  try {
    await page.goto(origin);
    const result = await page.evaluate(async () => (await import('/tests/fixtures/nuxt-capture-journal.mjs')).runCaptureJournalChecks());
    report.checks = result.checks; report.result = result;
    const before = await page.evaluate(async checkpoint => (await import('/tests/fixtures/nuxt-capture-journal.mjs')).readCaptureJournalCheckpoint(checkpoint), result.checkpoint);
    await page.reload();
    const after = await page.evaluate(async checkpoint => (await import('/tests/fixtures/nuxt-capture-journal.mjs')).readCaptureJournalCheckpoint(checkpoint), result.checkpoint);
    assert.deepEqual(after, before); report.checks.push({ name: 'actual reload preserves promotion cancellation and restored admission guard', pass: true });
    assert.ok(report.checks.length >= 25 && report.checks.every(row => row.pass));
    assert.deepEqual(report.errors, []); assert.deepEqual(report.external, []); assert.deepEqual(report.serverErrors, []);
    for (const [name, content] of sources) assert.equal(sha(await readFile(resolve(appRoot, name))), sha(content), 'SOURCE_CHANGED_DURING_CHECK:' + name);
    report.completed = true;
  } catch (error) {
    report.error = error.message; await page.screenshot({ path: resolve(output, 'failure.png') }).catch(() => {}); throw error;
  } finally { await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2)); t.diagnostic(output); }
});
