import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { browserVueBundle } from './fixtures/browser-vue-bundle.mjs';

const fixture = '/tests/fixtures/browser-maintenance-control.mjs', hash = bytes => createHash('sha256').update(bytes).digest('hex');
const runId = new Date().toISOString().replace(/[:.]/g, '-') + '-' + process.pid;
async function setup(t, label) {
  const {sources,fingerprints,styles:componentStyles} = await browserVueBundle(fixture);
  const checks = [], external = [], errors = [], requests = [];
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://fictional.invalid').pathname; requests.push({ path, method: req.method });
    if (req.method !== 'GET') { errors.push('WRITE_REQUEST:' + path); res.writeHead(405); res.end(); return; }
    if (path === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><meta name="viewport" content="width=device-width"><style>html,body,#mount{height:100%;margin:0;font-family:system-ui,sans-serif}#mount{box-sizing:border-box;width:100%;height:100%}.online-button{border:1px solid #dce4ea;border-radius:12px;background:white;padding:10px;font:inherit}' + componentStyles + '</style><div id="mount"></div>'); return; }
    if (!sources.has(path)) { errors.push('UNREGISTERED_SOURCE:' + path); res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' }); res.end(sources.get(path));
  });
  await new Promise((done, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', done); });
  t.after(() => new Promise(done => { server.close(done); server.closeAllConnections(); }));
  const require = createRequire(import.meta.url), moduleRoot = process.env.KDL_TEST_MODULES || 'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
  const { chromium } = require(resolve(moduleRoot, 'playwright')), browser = await chromium.launch({ executablePath: process.env.KDL_TEST_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-proxy-server'] }); t.after(() => browser.close());
  const origin = 'http://127.0.0.1:' + server.address().port, context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' }); t.after(() => context.close());
  await context.route('**/*', route => { const url = new URL(route.request().url()); if (url.origin === origin && route.request().method() === 'GET') return route.continue(); external.push({ origin: url.origin, method: route.request().method() }); return route.abort(); });
  async function page() { const target = await context.newPage(); target.on('pageerror', error => errors.push(error.message)); await target.goto(origin); return target; }
  t.after(async () => {
    for (const [path, fingerprint] of Object.entries(fingerprints)) assert.equal(hash(await readFile(resolve('.' + path))), fingerprint, path + ' changed during check');
    const output = 'evidence/nuxt-takeover-closure-6f-20261018'; await mkdir(output, { recursive: true });
    await writeFile(output + '/browser-' + label + '-' + runId + '.json', JSON.stringify({ schema: 'kdl.browser-maintenance-checks.v1', label, fingerprints, checks, requests, external, errors,
      passed: checks.length > 0 && external.length === 0 && errors.length === 0, scope: 'this-browser-profile-only', remoteVerified: false, productionSelected: false }, null, 2));
  });
  return { context, page, async screenshot(target, state) { const output = 'evidence/nuxt-takeover-closure-6f-20261018'; await mkdir(output, { recursive: true }); await target.screenshot({ path: output + '/' + state + '-' + runId + '.png', fullPage: true }); }, call: (target, method, ...args) => target.evaluate(async ({ fixture, method, args }) => (await import(fixture))[method](...args), { fixture, method, args }),
    check(name, value) { assert.ok(value, name); checks.push({ name, passed: true }); }, finish() { assert.deepEqual(external, []); assert.deepEqual(errors, []); } };
}

test('real Chrome maintenance reload opens a read-only screen and verifies only after original legacy persistence settles', { timeout: 120000 }, async t => {
  const f = await setup(t, 'maintenance-reload'), actor = await f.page(), operator = await f.page();
  const prepared = await f.call(actor, 'prepareLegacySeven'), round = await f.call(operator, 'begin'); await operator.reload();
  const mounted = await f.call(operator, 'mount');
  f.check('maintenance screen mounts without opening a business database or creating a profile', JSON.stringify(mounted.before) === JSON.stringify(mounted.after) && mounted.storageBefore === mounted.storageAfter);
  f.check('reloaded maintenance exposes status/recovery/verification without any resume or release method', mounted.exposedMethods.join(',') === 'recoverOriginalMaintenance,status,verifyLocalStop');
  f.check('the original maintenance epoch and independent profile remain visible', mounted.state.epoch === round.epoch && mounted.state.profileId === prepared.profileId);
  await operator.locator('[data-testid="maintenance-verify"]').click(); await operator.waitForFunction(() => !document.querySelector('[data-testid="maintenance-verify"]').disabled);
  const blocked = await f.call(operator, 'status'); f.check('actual legacy owners prevent local certification', !blocked.localVerified && blocked.blockers.some(row => row.code === 'ORIGIN_WRITER_BUSY'));
  const layout = await operator.evaluate(() => { const view = document.querySelector('[data-testid="browser-maintenance"]'); return { body: document.body.scrollHeight, screen: view.clientHeight, content: view.scrollHeight, lastButton: document.querySelector('[data-testid="maintenance-report"]').getBoundingClientRect().bottom }; });
  f.check('blockers scroll locally while context and both actions fit a single mobile screen', layout.body <= 844 && layout.content <= layout.screen && layout.lastButton <= 844);
  await f.screenshot(operator, 'maintenance-390-busy');
  await operator.setViewportSize({ width: 320, height: 480 });
  const narrow = await operator.evaluate(() => { const list = document.querySelector('[data-testid="maintenance-blockers"]'), verify = document.querySelector('[data-testid="maintenance-verify"]').getBoundingClientRect(), download = document.querySelector('[data-testid="maintenance-report"]').getBoundingClientRect(); list.scrollTop = list.scrollHeight; return { page: document.body.scrollHeight, listMoves: list.scrollTop > 0, verify: verify.bottom <= innerHeight, download: download.bottom <= innerHeight, width: document.body.scrollWidth }; });
  f.check('320px short-screen content remains fully reachable in a local list with fixed actions', narrow.page <= 480 && narrow.width <= 320 && narrow.listMoves && narrow.verify && narrow.download);
  await f.screenshot(operator, 'maintenance-320-short'); await operator.setViewportSize({ width: 390, height: 844 });
  f.check('new legacy admission remains denied', (await f.call(actor, 'newLegacyWriter')).code === 'ORIGIN_WRITES_FROZEN');
  const settled = await f.call(actor, 'settleAndClose'); const repeated = await f.call(operator, 'verifyTwice'), verified = repeated.first;
  f.check('concurrent explicit verification joins the same native round', repeated.first.localVerified && repeated.second.localVerified && repeated.first.epoch === repeated.second.epoch);
  f.check('original transactions finish and only the explicit native check verifies the managed local cohort', settled.revision === 2 && settled.paidRequests === 0 && verified.localVerified);
  f.check('a successful local check never claims remote or all-device stop', verified.remoteVerified === false && verified.allDevicesStopped === false && verified.blocked);
  const download = operator.waitForEvent('download'); await operator.locator('[data-testid="maintenance-report"]').click(); f.check('explicit export contains only a local descriptive report', (await download).suggestedFilename() === 'kdl-local-maintenance-report.json');
  await operator.reload(); const after = await f.call(operator, 'mount'); f.check('reload never auto-resumes or preserves a lost native proof', after.state.epoch === round.epoch && after.state.blocked && !after.state.localVerified);
  await f.context.setOffline(true); f.check('offline inspection retains the original round without sending writes', (await f.call(operator, 'status')).epoch === round.epoch); await f.context.setOffline(false);
  f.check('reconnection alone does not restart a writer', (await f.call(actor, 'newLegacyWriter')).code === 'ORIGIN_WRITES_FROZEN'); f.finish();
});

test('real Chrome persists full and unknown-device blockers across reload and cannot request a weaker recovery', { timeout: 120000 }, async t => {
  const f = await setup(t, 'scope-recovery'), operator = await f.page(); const round = await f.call(operator, 'begin', 'full', ['offline-original-device']); await operator.reload();
  const mounted = await f.call(operator, 'mount'); f.check('read-only maintenance boot creates no identity or database', mounted.before.length === 0 && mounted.after.length === 0 && mounted.storageAfter === null);
  f.check('unknown device and full scope survive realm destruction', mounted.state.scope === 'full' && mounted.state.epoch === round.epoch && mounted.state.blockers.some(row => row.writer === 'offline-original-device'));
  f.check('an explicit weaker scope is rejected rather than overwriting durable intent', (await f.call(operator, 'weakerRecovery')).code === 'ORIGIN_MAINTENANCE_SCOPE_CHANGED');
  const verified = await f.call(operator, 'verify'); f.check('the original full/unknown round remains blocked and cannot become a local proof', !verified.localVerified && verified.blockers.some(row => row.code === 'UNVERIFIED_LEGACY_CLIENTS') && verified.blockers.some(row => row.writer === 'offline-original-device'));
  f.finish();
});

test('real Chrome reads legacy v1 maintenance without upgrading unrecorded scope or silently creating data', { timeout: 120000 }, async t => {
  const f = await setup(t, 'legacy-intent'), operator = await f.page(), old = await f.call(operator, 'seedLegacyIntent'); await operator.reload();
  const mounted = await f.call(operator, 'mount'); const verified = await f.call(operator, 'verify');
  f.check('the original v1 round is preserved byte for byte', JSON.parse(mounted.raw).schema === old.schema && mounted.state.epoch === old.epoch);
  f.check('unrecorded legacy scope remains a blocker after explicit native recovery', mounted.state.scope === 'legacy-unrecorded' && !verified.localVerified && verified.blockers.some(row => row.code === 'ORIGIN_MAINTENANCE_SCOPE_UNRECORDED'));
  f.check('maintenance boot and verification did not create original business databases or profile identity', mounted.before.length === 0 && mounted.after.length === 0 && mounted.storageAfter === null); f.finish();
});
