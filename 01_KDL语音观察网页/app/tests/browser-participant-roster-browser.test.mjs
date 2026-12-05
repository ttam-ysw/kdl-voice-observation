import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, posix } from 'node:path';
import ts from 'typescript';

const fixture = '/tests/fixtures/browser-participant-roster.mjs', hash = bytes => createHash('sha256').update(bytes).digest('hex');
const runId = new Date().toISOString().replace(/[:.]/g, '-') + '-' + process.pid;
async function setup(t, label) {
  const sources = new Map(), fingerprints = {}, external = [], errors = [], checks = [];
  async function load(path) {
    if (sources.has(path)) return; assert.ok(path.startsWith('/') && !path.includes('..'));
    const bytes = await readFile(resolve('.' + path)); fingerprints[path] = hash(bytes); const source = bytes.toString();
    sources.set(path, path.endsWith('.ts') ? ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true } }).outputText : source);
    for (const node of ts.createSourceFile(path, source, ts.ScriptTarget.ES2023, true).statements) {
      if (!(ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly || ts.isExportDeclaration(node) && !node.isTypeOnly) || !node.moduleSpecifier || !ts.isStringLiteral(node.moduleSpecifier)) continue;
      const dependency = node.moduleSpecifier.text; assert.ok(dependency.startsWith('.'), dependency); await load(posix.resolve(posix.dirname(path), dependency));
    }
  }
  await load(fixture);
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://fictional.invalid').pathname;
    if (path === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>Fictional browser participant maintenance</title>'); return; }
    if (!sources.has(path)) { errors.push('UNREGISTERED_SOURCE:' + path); res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' }); res.end(sources.get(path));
  });
  await new Promise((done, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', done); });
  t.after(() => new Promise(done => { server.close(done); server.closeAllConnections(); }));
  const require = createRequire(import.meta.url), moduleRoot = process.env.KDL_TEST_MODULES || 'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
  const { chromium } = require(resolve(moduleRoot, 'playwright')), browser = await chromium.launch({ executablePath: process.env.KDL_TEST_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-proxy-server'] }); t.after(() => browser.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  async function context() {
    const value = await browser.newContext({ serviceWorkers: 'block' }); t.after(() => value.close());
    await value.route('**/*', route => { const url = new URL(route.request().url()); if (url.origin === origin && route.request().method() === 'GET') return route.continue(); external.push({ origin: url.origin, method: route.request().method() }); return route.abort(); }); return value;
  }
  const main = await context();
  async function page(ctx = main) { const value = await ctx.newPage(); value.on('pageerror', error => errors.push(error.message)); await value.goto(origin); return value; }
  t.after(async () => {
    for (const [path, fingerprint] of Object.entries(fingerprints)) assert.equal(hash(await readFile(resolve('.' + path))), fingerprint, path + ' changed during browser check');
    const output = process.env.KDL_BROWSER_PARTICIPANT_EVIDENCE_DIRECTORY || 'evidence/nuxt-recovery-closure-6e-20261018'; await mkdir(output, { recursive: true });
    await writeFile(output + '/browser-participant-' + label + '-' + runId + '.json', JSON.stringify({ schema: 'kdl.browser-participant-checks.v1', label, fingerprints, checks, external, errors,
      passed: checks.length > 0 && external.length === 0 && errors.length === 0, scope: 'known-local-browser-profiles-only', allDevicesStopped: false }, null, 2));
  });
  return { page, context, call: (target, method, ...args) => target.evaluate(async ({ fixture, method, args }) => (await import(fixture))[method](...args), { fixture, method, args }),
    check(name, value) { assert.ok(value, name); checks.push({ name, passed: true }); }, finish() { assert.deepEqual(external, []); assert.deepEqual(errors, []); } };
}

test('real Chrome legacy seven-store adapter joins native lifetime locks and preserves original transactions under maintenance', { timeout: 120000 }, async t => {
  const f = await setup(t, 'legacy-seven'), actor = await f.page(), operator = await f.page(), prepared = await f.call(actor, 'prepareLegacySeven');
  f.check('seven original v1 schemas stay separate from the new private roster', prepared.originalSchemas === 7);
  f.check('each real old factory owns a native lifetime writer lock', prepared.nativeOwners === 7);
  f.check('profile identity is independent of classroom device ids', prepared.profileId.startsWith('profile-'));
  f.check('registration never means all devices have stopped', prepared.inventory.allDevicesStopped === false && prepared.inventory.participants.length === 1);
  const frozen = await f.call(operator, 'begin');
  f.check('maintenance intent is persisted before any snapshot', JSON.parse(frozen.persisted).epoch === frozen.epoch);
  f.check('seven actual legacy owners block the new browser proof', frozen.issues.filter(row => row.code === 'ORIGIN_WRITER_BUSY').length === 7 && !(await f.call(operator, 'prove')).ok);
  f.check('a newly requested legacy connection is refused', (await f.call(actor, 'newLegacyWriter')).code === 'ORIGIN_WRITES_FROZEN');
  const settled = await f.call(actor, 'settleAndClose'); f.check('original persistence finishes with no paid replay', settled.revision === 2 && settled.paidRequests === 0);
  f.check('only explicit close and transaction settlement unlocks a proof', (await f.call(operator, 'prove')).ok);
  const captured = await f.call(operator, 'capture');
  f.check('v3 snapshot retains all original databases and operation id', captured.schema === 'kdl.private-browser-backup.v3' && captured.originalSchemas === 7 && captured.missing.length === 2 && captured.hasOriginalOperation);
  f.check('exported device description is explicitly not a live stop proof', captured.receipt.liveProof === false && captured.receipt.allDevicesStopped === false);
  f.check('the exact current epoch and verified archive hash are bound', captured.receipt.epoch === frozen.epoch && captured.receipt.backupSha256 === captured.sha256);
  f.check('even a snapshot keeps the known profile unresolved for cross-device claims', captured.inventory.participants[0].status === 'unresolved-until-same-profile-current-epoch-proof');
  f.check('all-system mode is still blocked for unregistered pages and offline devices', (await f.call(operator, 'release')).persisted === null && (await f.call(operator, 'begin', 'full')).issues.some(row => row.code === 'UNVERIFIED_LEGACY_CLIENTS'));
  await f.call(operator, 'release'); f.finish();
});

test('real Chrome reload preserves maintenance epoch and a browser snapshot prevents release during asynchronous reads', { timeout: 120000 }, async t => {
  const f = await setup(t, 'reload-readers'), actor = await f.page(), operator = await f.page(); await f.call(actor, 'prepareLegacySeven'); await f.call(actor, 'settleAndClose');
  const first = await f.call(operator, 'begin'); f.check('initial native proof exists after settlement', (await f.call(operator, 'prove')).ok);
  await operator.reload(); f.check('reloaded realm still denies legacy admission', (await f.call(operator, 'newLegacyWriter')).code === 'ORIGIN_WRITES_FROZEN');
  const recovered = await f.call(operator, 'begin'); f.check('native re-enrollment reuses the original persisted epoch', recovered.epoch === first.epoch && (await f.call(operator, 'prove')).ok);
  const reader = await f.call(operator, 'readerReleaseProbe'); f.check('release is refused while actual asynchronous snapshot work is active', reader.code === 'ORIGIN_BACKUP_READER_BUSY' && reader.proofRetained);
  await f.call(operator, 'release'); f.check('only explicit safe release admits the old factory again', (await f.call(actor, 'newLegacyWriter')).ok); f.finish();
});

test('real Chrome isolated offline profile cannot turn saved descriptions or another profile proof into a live writer proof', { timeout: 120000 }, async t => {
  const f = await setup(t, 'offline-profile'), actor = await f.page(), operator = await f.page();
  const first = await f.call(actor, 'prepareLegacySeven'); await f.call(actor, 'settleAndClose'); await f.call(operator, 'begin'); const native = await f.call(operator, 'prove'), snapshot = await f.call(operator, 'capture');
  const other = await f.context(), offline = await f.page(other), second = await f.call(offline, 'prepareLegacySeven');
  f.check('separate browser profiles receive distinct persistent identities', first.profileId !== second.profileId);
  f.check('JSON copy cannot convey the original native proof to another profile', (await f.call(offline, 'forgedProof', native.proof)).code === 'ORIGIN_WRITE_PROOF_INVALID');
  await other.setOffline(true); const inventory = await f.call(offline, 'inventory');
  f.check('offline local originals and unresolved participant remain retained', inventory.participants.length === 1 && inventory.participants[0].instances.length === 1 && inventory.allDevicesStopped === false);
  f.check('a persisted snapshot description is never accepted as live proof', (await f.call(operator, 'forgedProof', snapshot.receipt)).code === 'ORIGIN_WRITE_PROOF_INVALID');
  await other.setOffline(false); await f.call(offline, 'settleAndClose'); await f.call(operator, 'release');
  const resumed = await f.call(operator, 'inventory'); f.check('native proof release does not expire or delete the registered profile', resumed.participants.length === 1 && resumed.participants[0].snapshots.length === 1 && resumed.retirementPolicy === 'never-expire-or-delete'); f.finish();
});

test('real Chrome legacy entry retains a document lifetime owner after repository close instead of assuming RAM is settled', { timeout: 120000 }, async t => {
  const f = await setup(t, 'legacy-document'), actor = await f.page(), operator = await f.page(); await f.call(actor, 'admitLegacyEntry');
  await f.call(actor, 'prepareLegacySeven'); await f.call(operator, 'begin'); await f.call(actor, 'settleAndClose');
  const before = await f.call(operator, 'prove'); f.check('closing legacy repositories cannot certify unknown legacy controller RAM', !before.ok && before.issues.some(row => row.writer?.includes('legacy-client-runtime')));
  await actor.close(); f.check('document destruction releases the native lifetime owner without an automatic refresh', (await f.call(operator, 'prove')).ok);
  const captured = await f.call(operator, 'capture'); f.check('original stored operation and local profile remain available after document close', captured.hasOriginalOperation && captured.inventory.participants.length === 1);
  await f.call(operator, 'release'); f.finish();
});
