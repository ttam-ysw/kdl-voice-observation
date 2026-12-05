import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, posix } from 'node:path';
import ts from 'typescript';

const fixturePath = '/tests/fixtures/browser-write-fence.mjs', output = process.env.KDL_BROWSER_WRITE_FENCE_EVIDENCE || 'evidence/nuxt-recovery-closure-6e-20261018';
const runId = new Date().toISOString().replace(/[:.]/g, '-') + '-' + process.pid;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
async function browserFixture(t, label) {
  const sources = new Map(), hashes = {}, external = [], errors = [];
  async function load(path) {
    if (sources.has(path)) return; assert.ok(path.startsWith('/') && !path.includes('..'));
    const bytes = await readFile(resolve('.' + path)), source = bytes.toString(); hashes[path] = digest(bytes);
    const parsed = ts.createSourceFile(path, source, ts.ScriptTarget.ES2023, true, path.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS);
    sources.set(path, path.endsWith('.ts') ? ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true } }).outputText : source);
    for (const item of parsed.statements) {
      if (!(ts.isImportDeclaration(item) && !item.importClause?.isTypeOnly || ts.isExportDeclaration(item) && !item.isTypeOnly) || !item.moduleSpecifier || !ts.isStringLiteral(item.moduleSpecifier)) continue;
      const dependency = item.moduleSpecifier.text; assert.ok(dependency.startsWith('.'), dependency);
      await load(posix.resolve(posix.dirname(path), dependency));
    }
  }
  await load(fixturePath);
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://fictional.invalid').pathname;
    if (path === '/') { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>Fictional managed writer maintenance</title>'); return; }
    const content = sources.get(path); if (content === undefined) { errors.push('UNREGISTERED_SOURCE:' + path); res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' }); res.end(content);
  });
  await new Promise((done, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', done); });
  t.after(() => new Promise(done => { server.close(done); server.closeAllConnections(); }));
  const require = createRequire(import.meta.url), moduleRoot = process.env.KDL_TEST_MODULES || 'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
  const { chromium } = require(resolve(moduleRoot, 'playwright'));
  const browser = await chromium.launch({ executablePath: process.env.KDL_TEST_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-proxy-server'] });
  t.after(() => browser.close()); const context = await browser.newContext({ serviceWorkers: 'block' }); t.after(() => context.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  await context.route('**/*', route => { const request = route.request(), url = new URL(request.url()); if (url.origin === origin && request.method() === 'GET') return route.continue(); external.push({ origin: url.origin, method: request.method() }); return route.abort(); });
  const actor = await context.newPage(), operator = await context.newPage(); for (const page of [actor, operator]) { page.on('pageerror', error => errors.push(error.message)); await page.goto(origin); }
  const report = { schema: 'kdl.browser-write-fence-checks.v1', label, sourceHashes: hashes, node: process.version, external, errors, checks: [], scope: 'owned-managed-cohort', excluded: ['old-unmanaged-JS', 'other-devices-or-profiles', 'backend-writers'] };
  t.after(async () => { for (const [path, hash] of Object.entries(hashes)) assert.equal(digest(await readFile(resolve('.' + path))), hash, 'source changed during check: ' + path); await mkdir(output, { recursive: true }); await writeFile(output + '/browser-write-fence-' + label + '-' + runId + '.json', JSON.stringify(report, null, 2)); });
  const call = (page, method, ...args) => page.evaluate(async ({ path, method, args }) => (await import(path))[method](...args), { path: fixturePath, method, args });
  return { actor, operator, call, report, async check(name, value) { assert.ok(value, name); report.checks.push({ name, passed: true }); }, finish() { assert.deepEqual(external, []); assert.deepEqual(errors, []); report.passed = true; } };
}

test('real Chrome native locks fence nine actual repositories, settle the original first text, and verify one v3 snapshot', { timeout: 120000 }, async t => {
  const f = await browserFixture(t, 'nine-repositories'), prepared = await f.call(f.actor, 'prepareNine');
  await f.check('all nine original database and journal names exist', prepared.databases.length === 9);
  await f.check('nine actual connections have native lifetime owners', prepared.nativeWriters === 9);
  await f.check('committed first text with lost receipt stays unconfirmed', prepared.state === 'save-text-unknown');
  const before = await f.call(f.operator, 'begin'); await f.check('native cross-tab query observes all nine live repository owners', before.filter(issue => issue.code === 'ORIGIN_WRITER_BUSY').length === 9);
  await f.check('unconfirmed first text and live repositories cannot issue a proof', !(await f.call(f.operator, 'attemptProof')).ok);
  await f.check('a newly opened writer is refused while maintenance is pending', (await f.call(f.actor, 'newWriteAttempt')).code === 'ORIGIN_WRITES_FROZEN');
  const closed = await f.call(f.actor, 'confirmAndClose');
  await f.check('original first-text commit and fresh receipt readback are local only', closed.local.scope === 'browser-local-saved' && closed.local.serverMaterialSaved === false);
  await f.check('original command is idempotently reconciled once without new paid work', closed.committed === 2 && closed.paid.reserve === 0 && closed.paid.upload === 0);
  await f.check('first text and one task keep original identity', closed.records.length === 1 && closed.row.tasks.length === 1 && closed.row.tasks[0].state === 'completed');
  await f.check('original first text preserves whitespace and unicode', closed.records[0].rawText === '  虚构首文原字节😀。\n');
  await f.check('native exclusive proof is available only after explicit transaction settlement and close', (await f.call(f.operator, 'attemptProof')).ok);
  const backup = await f.call(f.operator, 'backup');
  await f.check('v3 includes all nine schemas without a missing store', backup.databases === 9 && backup.missing.length === 0);
  await f.check('v3 explicitly limits its consistency claim to the managed cohort', backup.scope === 'owned-managed-cohort' && backup.excluded.includes('unregistered-legacy-pages'));
  await f.check('first-text receipt is cross-checked against real stored command fingerprint', backup.firstTextReceipts.length === 1);
  await f.check('original audio bytes survive the consistent snapshot', backup.sourceBytes.some(bytes => bytes.length === 128 && bytes.every(value => value === 29)));
  await f.check('original finishCapture operation identifiers are in the precise metadata whitelist', backup.localMetadata.some(row => row.value.includes('fictional-original-finish')));
  await f.check('cookie or unrelated localStorage secrets are excluded', backup.secretExcluded);
  await f.check('a JSON archive receipt cannot be reused as native ownership', backup.forgedRejected);
  await f.check('rehashed replacement first text cannot impersonate the original operation receipt', (await f.call(f.operator, 'tamperedFirstTextReceipt')).code === 'PRIVATE_BACKUP_FIRST_TEXT_UNCONFIRMED');
  const old = await f.call(f.operator, 'oldBackupCompatibility'); await f.check('v1 and v2 formats remain readable', old[0] === 'kdl.private-browser-backup.v1' && old[1] === 'kdl.private-browser-backup.v2');
  await f.check('malformed recovery metadata aborts backup without releasing maintenance', !(await f.call(f.operator, 'corruptMetadataAndBackup')).ok);
  await f.check('writer admission stays frozen after failed backup', (await f.call(f.actor, 'newWriteAttempt')).code === 'ORIGIN_WRITES_FROZEN');
  await f.check('explicit release invalidates the live proof', (await f.call(f.operator, 'release')).rejected);
  await f.check('full mode remains blocked even in a clean controlled browser context', (await f.call(f.operator, 'begin', 'full')).some(issue => issue.code === 'UNVERIFIED_LEGACY_CLIENTS'));
  await f.check('full mode cannot claim all origins or offline devices', !(await f.call(f.operator, 'attemptProof')).ok);
  await f.call(f.operator, 'release'); f.finish();
});

test('real Chrome preserves an interview RAM tail and its original owner across maintenance until explicit save retry', { timeout: 120000 }, async t => {
  const f = await browserFixture(t, 'retained-interview'), prepared = await f.call(f.actor, 'prepareRetainedInterview');
  await f.check('a committed chunk with lost acknowledgement remains in its original recorder', prepared.snapshot.canRetrySave && prepared.snapshot.pendingCount > 0);
  await f.call(f.operator, 'begin'); await f.check('retained interview writer blocks exclusive proof', !(await f.call(f.operator, 'attemptProof')).ok);
  const reconciled = await f.call(f.actor, 'reconcileRetainedInterview');
  await f.check('retry reconciles the original chunk and completion receipt', !reconciled.snapshot.canRetrySave && reconciled.snapshot.pendingCount === 0);
  await f.check('maintenance and retry do not acquire another microphone', reconciled.mediaCalls === 1);
  await f.check('proof is available only after the retained original instance settles', (await f.call(f.operator, 'attemptProof')).ok);
  await f.call(f.operator, 'release'); f.finish();
});
