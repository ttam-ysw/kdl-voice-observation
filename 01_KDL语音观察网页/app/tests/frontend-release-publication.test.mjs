import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { readFile, writeFile, mkdir, mkdtemp, cp, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import ts from 'typescript';
import { createTeamServer } from '../backend/m025-server.mjs';
import { openOnlineClassroomStore } from '../backend/m028-online-store.mjs';
import { loadFrontendStage, loadLegacyFrontendStage, createFrontendPublicationRegistry } from '../backend/nuxt-frontend.mjs';
import { frontendStageId, verifyFrontendDependencyClosure } from '../backend/core/frontend-stage.mjs';
import { startBackgroundWorker } from '../backend/core/background-worker.mjs';
import { m014Headers } from '../backend/m014-server.mjs';
import { buildFrontendStage, buildLegacyFrontendRelease } from '../scripts/stage-nuxt-frontend.mjs';
import { rehearsalCertificate } from '../scripts/m023-certificate.mjs';
import { appRoot } from '../scripts/files.mjs';
import { browserDependencies } from './m028/online-browser-fixture.mjs';
import { config, metadata, until } from './m013/helpers.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const token = 'A'.repeat(43), sourceDirectory = resolve(appRoot, 'dist-current-observation-nuxt');
const rawBytes = Buffer.from('FICTIONAL_RELEASE_ASR_AUDIO_BYTES');
let certificate, a, b, source, frontendRef, legacyRef;
const sorted = entries => Object.fromEntries(entries.sort(([left], [right]) => left.localeCompare(right, 'en')));
before(async () => {
  frontendRef = await buildFrontendStage(); legacyRef = await buildLegacyFrontendRelease();
  source = JSON.parse(await readFile(resolve(sourceDirectory, 'build-manifest.json'), 'utf8'));
  a = await candidate('A'); b = await candidate('B');
  if (process.env.KDL_M023_CERT_CONFIG) certificate = await rehearsalCertificate();
  else { const output = execFileSync(process.env.KDL_TEST_POWERSHELL || 'pwsh.exe', ['-NoProfile', '-File', resolve(appRoot, 'scripts/prepare-m023-certificate.ps1')],
    { encoding: 'utf8', windowsHide: true, timeout: 30000 }); certificate = await rehearsalCertificate(JSON.parse(output.trim()).configPath); }
});
async function candidate(label, { changedLegacy = false, compatibility } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'kdl-release-candidate-')), directory = join(root, 'bundle'); await mkdir(directory);
  const files = { ...source.files };
  for (const name of Object.keys(files)) { const target = join(directory, name); await mkdir(dirname(target), { recursive: true }); await writeFile(target, await readFile(join(sourceDirectory, name))); }
  const pairing = ts.transpileModule(await readFile(resolve(appRoot, 'frontend-pilot/entries/pairing.ts'), 'utf8'), { fileName: 'pairing.ts', compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  const pairingBytes = Buffer.from(pairing + '\n/* isolated release ' + label + ' */\n'); await writeFile(join(directory, 'm025-connect.js'), pairingBytes); files['m025-connect.js'] = hash(pairingBytes);
  // The actual built Nuxt tree stays intact; the synthetic probe models a lazy
  // module requested by an already-open page after activation of another tree.
  const lazyBytes = Buffer.from('export default ' + JSON.stringify(label) + ';\n'), lazy = 'app/_nuxt/release-probe.' + hash(lazyBytes) + '.js';
  await writeFile(join(directory, lazy), lazyBytes); files[lazy] = hash(lazyBytes);
  for (const name of Object.keys(files).filter(name => name.startsWith('app/') && name.endsWith('.html'))) {
    const html = (await readFile(join(directory, name), 'utf8')).replace('</head>', `<script type="module">document.documentElement.dataset.releaseProbe=${JSON.stringify(label)};window.loadReleaseProbe=()=>import(${JSON.stringify('/' + lazy)}).then(module=>module.default)</script></head>`);
    const bytes = Buffer.from(html); await writeFile(join(directory, name), bytes); files[name] = hash(bytes);
  }
  if (changedLegacy) { const name = Object.keys(files).find(name => !name.includes('/') && name.endsWith('.css')); const bytes = Buffer.from((await readFile(join(directory, name), 'utf8')) + '\n/* changed fictional legacy bytes */'); await writeFile(join(directory, name), bytes); files[name] = hash(bytes); }
  const ordered = sorted(Object.entries(files)), manifest = { ...source, files: ordered, sha256: hash(JSON.stringify(ordered)), fixture: 'actual Nuxt resources plus isolated ' + label + ' probe' };
  await writeFile(join(directory, 'build-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  const ref = await buildFrontendStage({ bundleDirectory: directory, outputDirectory: join(root, 'stage'), ...(compatibility ? { compatibility } : {}) });
  const stage = await loadFrontendStage({ directory: ref.directory, expectedId: ref.releaseId, expectedManifestSha256: ref.manifestSha256 });
  return { root, directory, ref, stage, lazy: '/' + lazy };
}
function registry(stage = a.stage) {
  return createFrontendPublicationRegistry({ legacy: { assets: new Map([...stage.assets, ['/m025-connect.js', { bytes: Buffer.from('/* pinned old pairing program */'), type: 'text/javascript; charset=utf-8' }]]), buildSha256: stage.manifest.buildSha256 }, initial: stage,
    contentSecurityPolicy: m014Headers['Content-Security-Policy'] });
}
async function mutableCopy(stage = a.stage) { const root = await mkdtemp(join(tmpdir(), 'kdl-release-negative-')), directory = join(root, 'public'); await cp(stage.directory, directory, { recursive: true }); return directory; }
async function repack(directory, mutate) {
  const manifest = JSON.parse(await readFile(join(directory, 'frontend-stage.json'), 'utf8')), build = JSON.parse(await readFile(join(directory, 'build-manifest.json'), 'utf8'));
  await mutate(manifest, build); build.files = manifest.files; build.sha256 = hash(JSON.stringify(manifest.files)); build.frontendRelease = manifest.release;
  const buildBytes = Buffer.from(JSON.stringify(build, null, 2) + '\n'); await writeFile(join(directory, 'build-manifest.json'), buildBytes);
  manifest.buildSha256 = build.sha256; manifest.buildManifestSha256 = hash(buildBytes); const { id: _id, ...descriptor } = manifest;
  manifest.id = frontendStageId(descriptor); const bytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n'); await writeFile(join(directory, 'frontend-stage.json'), bytes);
  return { directory, expectedId: manifest.id, expectedManifestSha256: hash(bytes) };
}

test('actual Nuxt and independent legacy public trees verify with external pins and repeat staging is immutable', async () => {
  const staged = await loadFrontendStage({ directory: frontendRef.directory, expectedId: frontendRef.releaseId, expectedManifestSha256: frontendRef.manifestSha256 });
  const legacy = await loadLegacyFrontendStage({ directory: legacyRef.directory, expectedId: legacyRef.releaseId, expectedManifestSha256: legacyRef.manifestSha256 });
  assert.equal(staged.assets.size, Object.keys(source.files).length + 1); assert.ok(staged.assets.size >= 197); assert.ok(legacy.assets.size > 100);
  assert.deepEqual(await buildFrontendStage(), frontendRef); assert.deepEqual(await buildLegacyFrontendRelease(), legacyRef);
  const before = await readFile(join(frontendRef.directory, 'frontend-stage.json')); await buildFrontendStage(); assert.deepEqual(await readFile(join(frontendRef.directory, 'frontend-stage.json')), before);
  await assert.rejects(loadFrontendStage({ directory: frontendRef.directory, expectedManifestSha256: '0'.repeat(64) }), /MANIFEST_CHANGED/);
});

test('CAS staging and A to B to A switch complete snapshots and retain both immutable lazy resources', () => {
  const r = registry(), old = r.snapshot(); r.stage(b.stage); assert.equal(r.snapshot(), old);
  const first = r.activate({ stageId: b.stage.id, expectedActiveId: a.stage.id }); assert.equal(first.generation, 1); assert.equal(r.snapshot().activeId, b.stage.id);
  assert.match(r.snapshot().asset('/app/').bytes.toString(), /releaseProbe="B"/); assert.match(old.asset('/app/').bytes.toString(), /releaseProbe="A"/);
  assert.equal(r.snapshot().asset(a.lazy).bytes.toString(), 'export default "A";\n');
  assert.throws(() => r.activate({ stageId: a.stage.id, expectedActiveId: a.stage.id }), /ACTIVATION_CONFLICT/);
  const second = r.rollback({ stageId: a.stage.id, expectedActiveId: b.stage.id }); assert.equal(second.action, 'rollback'); assert.equal(second.generation, 2);
  assert.equal(r.snapshot().asset(b.lazy).bytes.toString(), 'export default "B";\n'); assert.equal(r.snapshot().asset('/m025-connect.js').bytes.toString(), '/* pinned old pairing program */');
  assert.equal(r.snapshot().asset('/frontend-stage.json'), undefined); assert.equal(r.snapshot().asset('/app/unlisted.html'), undefined);
});

test('caller buffers and descriptor mutation cannot alter a privately verified stage or active snapshot', async () => {
  const stage = await loadFrontendStage({ directory: a.ref.directory, expectedManifestSha256: a.ref.manifestSha256 });
  stage.assets.get('/app/index.html').bytes.fill(0); stage.manifest.release.pages.splice(0); stage.manifest.files['app/index.html'] = '0'.repeat(64);
  const r = registry(stage), bytes = r.snapshot().asset('/app/').bytes; assert.match(bytes.toString(), /releaseProbe="A"/); bytes.fill(0);
  assert.match(r.snapshot().asset('/app/').bytes.toString(), /releaseProbe="A"/);
  assert.throws(() => r.stage({ ...b.stage }), /NOT_VALIDATED/);
});

test('stable legacy differences, compatibility differences and immutable URL collisions cannot activate', async () => {
  const changed = await candidate('changed-legacy', { changedLegacy: true }), r = registry(), initial = r.snapshot();
  assert.throws(() => r.stage(changed.stage), /LEGACY_RESOURCE_CONFLICT/);
  const incompatible = await candidate('incompatible', { compatibility: { ...a.stage.compatibility, collectionContractSha256: '0'.repeat(64) } });
  assert.throws(() => r.stage(incompatible.stage), /INCOMPATIBLE_RELEASE/);
  const directory = await mutableCopy(); const collision = await repack(directory, async manifest => {
    const name = a.lazy.slice(1), bytes = Buffer.from('export default "changed-same-url";\n'); await writeFile(join(directory, name), bytes); manifest.files[name] = hash(bytes);
  }); const stage = await loadFrontendStage(collision); assert.throws(() => r.stage(stage), /IMMUTABLE_RESOURCE_CONFLICT/);
  assert.equal(r.snapshot(), initial);
});

test('extra public files, changed bytes, private paths, case collisions and descriptor changes are rejected', async () => {
  const extra = await mutableCopy(); await writeFile(join(extra, 'not-listed.js'), 'private'); await assert.rejects(loadFrontendStage({ directory: extra }), /EXTRA_FILE/);
  const changed = await mutableCopy(); await writeFile(join(changed, 'app/index.html'), 'changed'); await assert.rejects(loadFrontendStage({ directory: changed }), /ASSET_CHANGED/);
  for (const mutate of [manifest => { manifest.files['backend/private.js'] = 'a'.repeat(64); }, manifest => { manifest.files['LOCAL-TRANSCRIPTION.HTML'] = manifest.files['local-transcription.html']; }, manifest => { manifest.release.pages.push('/api/private'); }]) {
    const directory = await mutableCopy(), options = await repack(directory, mutate); await assert.rejects(loadFrontendStage(options), /FILES_INVALID|PAGE_INVALID/);
  }
  const mutated = await mutableCopy(); await repack(mutated, manifest => { manifest.compatibility.mediaOwnerVersion = 'unverified'; }); await assert.rejects(loadFrontendStage({ directory: mutated }), /COMPATIBILITY_INVALID/);
});

test('closure checks catch recomputed manifests with missing HTML/importmap/ESM/CSS dependencies and remote scripts', async () => {
  const cases = ['<script type="module" src="/app/_nuxt/missing.js"></script>', '<script type="importmap">{"imports":{"#missing":"/app/_nuxt/missing.js"}}</script>',
    '<script src="https://external.invalid/not-permitted.js"></script>'];
  for (const script of cases) { const directory = await mutableCopy(), options = await repack(directory, async manifest => {
    const bytes = Buffer.from((await readFile(join(directory, 'app/index.html'), 'utf8')).replace('</head>', script + '</head>')); await writeFile(join(directory, 'app/index.html'), bytes); manifest.files['app/index.html'] = hash(bytes);
  }); await assert.rejects(loadFrontendStage(options), /RESOURCE_MISSING|REFERENCE_INVALID/); }
  for (const [name, text] of [['/entry.js', 'import "./not-here.js";'], ['/entry.js', 'export {missing} from "./not-here.js";'], ['/entry.js', 'const next=()=>import("./not-here.js");'], ['/entry.css', 'body{background:url("./not-here.png")}']])
    assert.throws(() => verifyFrontendDependencyClosure(new Map([[name, { bytes: Buffer.from(text), type: 'text/plain' }]])), /RESOURCE_MISSING/);
});

test('junction ancestors are rejected before any stage metadata or public files are read', async () => {
  const root = await mkdtemp(join(tmpdir(), 'kdl-release-link-')), linked = join(root, 'linked'); await symlink(a.ref.directory, linked, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(loadFrontendStage({ directory: linked }), /LINK_INVALID/);
});

test('initial mutable legacy bytes and unverified stage objects are rejected before creating an ASR listener', async () => {
  const assets = new Map(a.stage.assets), name = Object.keys(a.stage.manifest.legacyFiles).find(name => name.endsWith('.js'));
  assets.set('/' + name, { ...assets.get('/' + name), bytes: Buffer.from('changed before host construction') });
  const options = { certificate, assets, manifest: { sha256: a.stage.manifest.buildSha256 }, frontendStage: a.stage,
    configuration: config(), authorization: { enabled: false, remaining: () => 0, allow() {} },
    members: { check() { assert.fail('rejected publication must not reach runtime ownership'); } } };
  await assert.rejects(createTeamServer(options), /LEGACY_RESOURCE_CONFLICT/);
  await assert.rejects(createTeamServer({ ...options, frontendStage: { ...a.stage } }), /NOT_VALIDATED/);
});

function call(runtime, target, { method = 'GET', body, raw, type, nonce, headers = {} } = {}) {
  const data = raw ?? (body === undefined ? undefined : Buffer.from(JSON.stringify(body)));
  return new Promise((done, reject) => { const req = https.request(runtime.origin + target, { path: target, method, ca: certificate.ca, servername: 'localhost', agent: false,
    headers: { origin: runtime.origin, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1', cookie: 'kdl_team=' + token,
      ...(nonce ? { 'x-kdl-page': nonce } : {}), ...(data ? { 'content-type': type ?? 'application/json', 'content-length': data.length } : {}), ...headers } }, res => {
    const chunks = []; res.on('data', chunk => chunks.push(chunk)); res.on('error', reject); res.on('end', () => { const bytes = Buffer.concat(chunks); let value; try { value = JSON.parse(bytes.toString()); } catch {} done({ status: res.statusCode, headers: res.headers, bytes, value }); });
  }); req.on('error', reject); req.setTimeout(8000, () => req.destroy(Error('FICTIONAL_RELEASE_TIMEOUT'))); req.end(data); });
}
async function serverFixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'kdl-release-https-')), members = { check: () => 1, list: () => [{ id: 'alice' }], active(id) { assert.equal(id, 'alice'); }, authenticate(input) { if (input !== token) throw Error('FICTIONAL_BAD_TOKEN'); return 'alice'; }, rate() {} };
  const online = openOnlineClassroomStore({ directory, members }); online.initializeAdmin('alice');
  let providers = 0, releaseProvider, polls = 0, stops = 0, held = true; const charged = new Set(), now = Date.now();
  const worker = startBackgroundWorker({ lease: { held: true, path: 'fictional-only', release() { held = false; } }, pollMs: 10,
    controllers: [{ start() {}, async drainQueued() { polls++; }, stopClaiming() { stops++; }, async idle() {} }], close() {} }); await worker.activated;
  const runtime = await createTeamServer({ certificate, port: 0, assets: a.stage.assets, manifest: { sha256: a.stage.manifest.buildSha256 }, frontendStage: a.stage,
    members, onlineClassrooms: online, configuration: { ...config(), ready: true, code: null },
    authorization: { enabled: true, expiresAt: new Date(now + 3600000).toISOString(), sessionCreatedAfter: now - 1000, remaining: () => 10,
      allow(ticket) { charged.add(ticket); } }, dependencies: { validateAudio: async bytes => ({ bytes: Buffer.from(bytes), evidence: {} }),
      transcribe: async () => { providers++; await new Promise(done => { releaseProvider = done; }); return { text: '发布前启动的虚构首文' }; } } });
  t.after(async () => { releaseProvider?.(); await runtime.stop(); await worker.stop(); online.close(); });
  return { runtime, worker, charged, get providers() { return providers; }, get polls() { return polls; }, get stops() { return stops; }, get held() { return held; }, release() { releaseProvider?.(); }, get providerStarted() { return Boolean(releaseProvider); } };
}

test('same HTTPS listener swaps actual Nuxt stages A B A while one ASR ticket and independent worker continue', async t => {
  const f = await serverFixture(t), { runtime } = f, registry = runtime.frontendPublications, inner = runtime.inner, server = runtime.server, instanceId = inner.manager.instanceId;
  const connected = await call(runtime, '/api/m014/connect', { method: 'POST', body: { sessionId: 'fictional-session', createdAt: new Date().toISOString() } }), nonce = connected.value.pageNonce;
  const input = metadata(instanceId, rawBytes), reserved = await call(runtime, '/api/v1/asr/jobs', { method: 'POST', nonce, body: input }), ticket = reserved.value.job.ticket;
  assert.equal((await call(runtime, '/api/v1/asr/jobs/' + ticket + '/audio', { method: 'PUT', nonce, raw: rawBytes, type: input.mimeType })).status, 202); await until(() => f.providerStarted);
  const oldAlias = await call(runtime, '/m025-connect.js'), pollBefore = f.polls; registry.stage(b.stage);
  for (const [to, from, action] of [[b.stage, a.stage, 'activate'], [a.stage, b.stage, 'rollback']]) {
    registry[action]({ stageId: to.id, expectedActiveId: from.id }); const response = await call(runtime, '/app/'); assert.match(response.bytes.toString(), new RegExp('releaseProbe="' + (to === a.stage ? 'A' : 'B') + '"'));
    assert.equal(response.headers['x-kdl-build-sha256'], to.manifest.buildSha256); assert.equal(response.headers['cache-control'], 'no-store');
    for (const target of [a.lazy, b.lazy]) assert.equal((await call(runtime, target)).status, 200);
    assert.deepEqual((await call(runtime, '/m025-connect.js')).bytes, oldAlias.bytes);
    assert.equal(runtime.server, server); assert.equal(runtime.inner, inner); assert.equal(inner.manager.instanceId, instanceId); assert.equal(inner.manager.query(ticket).state, 'processing');
  }
  assert.match(oldAlias.bytes.toString(), /import \{teamCopy\}/); await until(() => f.polls > pollBefore); assert.equal(f.stops, 0); assert.equal(f.worker.state, 'running'); assert.equal(f.held, true);
  f.release(); await until(() => inner.manager.query(ticket).state === 'succeeded');
  const recovered = await call(runtime, '/api/m014/recover', { method: 'POST', body: { ticket, metadata: input } }); assert.equal(recovered.value.job.result.text, '发布前启动的虚构首文');
  assert.equal(f.providers, 1); assert.equal(f.charged.size, 1);
});

test('staged HTTPS retains HEAD, no-store, exact SPA/query, CSP, minimal pairing and root API boundaries', async t => {
  const f = await serverFixture(t), runtime = f.runtime;
  for (const path of ['/app/', '/app/recovery', '/app/management', '/app/classes/fictional-class', '/app/?compatibility=1']) assert.equal((await call(runtime, path)).status, 200);
  for (const path of ['/app/unlisted.html', '/app/_nuxt/missing.js', '/frontend-stage.json', '/backend/private.mjs', '/api/online/not-a-route']) assert.equal((await call(runtime, path)).status, 404);
  assert.equal((await call(runtime, '/app/?x=1')).status, 400); assert.equal((await call(runtime, '/app/%2e%2e/private.js')).status, 400);
  assert.equal((await call(runtime, '/app/', { method: 'POST', body: {} })).status, 405); assert.equal((await call(runtime, '/app/', { headers: { origin: 'https://outside.invalid' } })).status, 403);
  const head = await call(runtime, '/app/', { method: 'HEAD' }); assert.equal(head.status, 200); assert.equal(head.bytes.length, 0); assert.equal(head.headers['content-length'], '0');
  const root = await call(runtime, '/'), html = root.bytes.toString(); assert.match(html, /data-kdl-pairing="local-or-pair"/); assert.ok(html.includes(a.stage.manifest.pairingScript));
  assert.equal((await call(runtime, a.stage.manifest.pairingScript)).status, 200); assert.equal(root.headers['x-frame-options'], 'DENY'); assert.equal(root.headers['cache-control'], 'no-store');
  const shell = await call(runtime, '/app/'); assert.match(shell.headers['content-security-policy'], /script-src 'self' 'sha256-/); assert.doesNotMatch(shell.headers['content-security-policy'], /script-src[^;]*(unsafe-inline|unsafe-eval)/);
  assert.equal((await call(runtime, '/api/online/session')).status, 200); assert.equal((await call(runtime, '/api/online/workspace')).status, 200); assert.equal(f.providers, 0);
});

test('actual Chrome keeps opened Nuxt A lazy imports after B activation, loads B new routes and returns after rollback', { timeout: 120000 }, async t => {
  const f = await serverFixture(t), registry = f.runtime.frontendPublications, { chromium, executablePath } = browserDependencies();
  const spki = createHash('sha256').update(new X509Certificate(certificate.cert).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--no-proxy-server', '--disable-background-networking', '--ignore-certificate-errors-spki-list=' + spki] }); t.after(() => browser.close());
  const context = await browser.newContext({ serviceWorkers: 'block' }); t.after(() => context.close()); const external = [], errors = [], resources = [];
  await context.addCookies([{ name: 'kdl_team', value: token, url: f.runtime.origin, httpOnly: true, secure: true, sameSite: 'Strict' }]);
  await context.route('**/*', route => { if (new URL(route.request().url()).origin === f.runtime.origin) return route.continue(); external.push(route.request().url()); return route.abort(); });
  const page = await context.newPage(); page.on('pageerror', error => errors.push(error.message)); page.on('response', response => { resources.push({ url: new URL(response.url()).pathname, status: response.status() }); });
  await page.goto(f.runtime.origin + '/app/'); await page.waitForFunction(() => document.documentElement.dataset.releaseProbe === 'A');
  await page.waitForFunction(() => document.querySelector('#__nuxt')?.childElementCount > 0);
  registry.stage(b.stage); registry.activate({ stageId: b.stage.id, expectedActiveId: a.stage.id });
  assert.equal(await page.evaluate(() => window.loadReleaseProbe()), 'A'); assert.equal(await page.evaluate(() => document.documentElement.dataset.releaseProbe), 'A', 'activation must not force-refresh a recording page');
  const next = await context.newPage(); next.on('pageerror', error => errors.push(error.message)); await next.goto(f.runtime.origin + '/app/recovery');
  await next.waitForFunction(() => document.documentElement.dataset.releaseProbe === 'B'); assert.equal(await next.evaluate(() => window.loadReleaseProbe()), 'B');
  registry.rollback({ stageId: a.stage.id, expectedActiveId: b.stage.id }); await next.goto(f.runtime.origin + '/app/management'); await next.waitForFunction(() => document.documentElement.dataset.releaseProbe === 'A');
  assert.equal(await next.evaluate(() => window.loadReleaseProbe()), 'A'); await page.goto(f.runtime.origin + '/'); await page.waitForURL(f.runtime.origin + '/app/');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.releaseProbe), 'A'); assert.deepEqual(external, []); assert.deepEqual(errors, []);
  assert.ok(resources.some(item => item.url === a.lazy && item.status === 200)); assert.equal(f.providers, 0); assert.equal(f.worker.state, 'running');
});

test('actual Chrome finishes an old hashed pairing script after activation using collection-only session, messages and return', { timeout: 120000 }, async t => {
  const f = await serverFixture(t), registry = f.runtime.frontendPublications, { chromium, executablePath } = browserDependencies();
  const spki = createHash('sha256').update(new X509Certificate(certificate.cert).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--no-proxy-server', '--disable-background-networking', '--ignore-certificate-errors-spki-list=' + spki] }); t.after(() => browser.close());
  const context = await browser.newContext({ serviceWorkers: 'block' }); t.after(() => context.close()); const errors = [], external = [], calls = [];
  await context.route('**/*', route => { const request = route.request(); if (new URL(request.url()).origin === f.runtime.origin) { calls.push({ method: request.method(), path: new URL(request.url()).pathname }); return route.continue(); } external.push(request.url()); return route.abort(); });
  let allowScript, announce; const scriptRequested = new Promise(done => { announce = done; });
  await context.route(f.runtime.origin + a.stage.manifest.pairingScript, async route => { announce(); await new Promise(done => { allowScript = done; }); await route.continue(); });
  const page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
  const navigation = page.goto(f.runtime.origin + '/m027-connect.html#member=' + token);
  await scriptRequested; registry.stage(b.stage); registry.activate({ stageId: b.stage.id, expectedActiveId: a.stage.id }); allowScript(); await navigation;
  await page.waitForURL(f.runtime.origin + '/app/'); await page.waitForFunction(() => document.documentElement.dataset.releaseProbe === 'B');
  assert.equal(calls.filter(row => row.method === 'POST' && row.path === '/m025-connect').length, 1);
  assert.equal(calls.filter(row => row.path === '/api/fusion/session').length, 1); assert.ok(calls.some(row => row.path === '/api/online/session'));
  await page.getByTestId('online-tab-notifications').click(); await page.getByTestId('pilot-messages').waitFor({ state: 'visible' });
  await page.getByTestId('pilot-messages').getByRole('button', { name: '返回', exact: true }).click(); await page.getByTestId('pilot-messages').waitFor({ state: 'hidden' });
  assert.equal(new URL(page.url()).hash, ''); registry.rollback({ stageId: a.stage.id, expectedActiveId: b.stage.id });
  await page.goto(f.runtime.origin + '/app/recovery'); await page.waitForFunction(() => document.documentElement.dataset.releaseProbe === 'A');
  await page.getByTestId('nuxt-return-workspace').click(); await page.waitForURL(f.runtime.origin + '/app/');
  assert.deepEqual(errors, []); assert.deepEqual(external, []); assert.equal(f.providers, 0); assert.equal(f.worker.state, 'running');
});
