import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import https from 'node:https';
import vm from 'node:vm';
import ts from 'typescript';
import { createTeamServer } from '../backend/m025-server.mjs';
import { createNuxtFrontendPublication, validateNuxtFrontendRelease, nuxtHtmlContentSecurityPolicy } from '../backend/nuxt-frontend.mjs';
import { m014Headers } from '../backend/m014-server.mjs';
import { asrConfiguration } from '../config/asr.mjs';
import { fail } from '../backend/asr/contract.mjs';
import { rehearsalCertificate } from '../scripts/m023-certificate.mjs';

const appRoot = fileURLToPath(new URL('../', import.meta.url));
const release = Object.freeze({ schema: 'kdl.nuxt.frontend-release.v1', appShell: '/app/index.html',
  pages: ['/app/', '/app/recovery'], rootShell: '/pairing-root.html', pairingShell: '/m027-connect.html', pairingScript: '/m025-connect.js' });
const memberToken = 'A'.repeat(43), member = 'fictional-observer';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const beforeHash = '8930472528c13b566271d52484e490752079289cbee94f582717d1958e36e0a6';
let certificatePromise;
async function certificate() {
  return certificatePromise ??= (async () => {
    if (process.env.KDL_M023_CERT_CONFIG) return rehearsalCertificate();
    assert.equal(process.platform, 'win32', 'Provide KDL_M023_CERT_CONFIG outside Windows.');
    const result = execFileSync(process.env.KDL_TEST_POWERSHELL || 'pwsh.exe',
      ['-NoProfile', '-File', resolve(appRoot, 'scripts/prepare-m023-certificate.ps1')],
      { encoding: 'utf8', windowsHide: true, timeout: 30000 });
    return rehearsalCertificate(JSON.parse(result.trim()).configPath);
  })();
}

async function sourceAssets() {
  const pairing = ts.transpileModule(await readFile(new URL('../frontend-pilot/entries/pairing.ts', import.meta.url), 'utf8'),
    { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext } }).outputText;
  return new Map([
    ['/local-transcription.html', { bytes: Buffer.from('fictional legacy local records'), type: 'text/html; charset=utf-8' }],
    ['/fusion-live.html', { bytes: Buffer.from('fictional legacy workbench'), type: 'text/html; charset=utf-8' }],
    ['/app/index.html', { bytes: Buffer.from('<!doctype html><html><body>fictional Nuxt shell<script>window.__fictionalNuxt={ready:true}</script></body></html>'), type: 'text/html; charset=utf-8' }],
    ['/app/unlisted.html', { bytes: Buffer.from('must not become a page'), type: 'text/html' }],
    ['/app/chunk.js', { bytes: Buffer.from('/* fictional exact public chunk */'), type: 'text/javascript' }],
    ['/m025-connect.js', { bytes: Buffer.from(pairing), type: 'text/javascript; charset=utf-8' }],
    ['/pairing-root.html', { bytes: await readFile(new URL('../frontend-pilot/entries/pairing-root.html', import.meta.url)), type: 'text/html; charset=utf-8' }],
    ['/m027-connect.html', { bytes: await readFile(new URL('../frontend-pilot/entries/pairing.html', import.meta.url)), type: 'text/html; charset=utf-8' }],
  ]);
}

async function runtime(factory, assets, options = {}) {
  let providerCalls = 0;
  const tls = await certificate();
  const server = await factory({ certificate: tls, assets, manifest: { sha256: 'fictional-nuxt-foundation' },
    configuration: asrConfiguration({}), authorization: { enabled: false,
      expiresAt: new Date(Date.now() + 3600000).toISOString(), remaining: () => 0,
      allow() { throw Error('FICTIONAL_PROVIDER_FORBIDDEN'); } },
    members: { check: () => 1, list: () => [{ id: member }], active(id) { if (id !== member) fail('UNAUTHORIZED'); },
      authenticate(token) { if (token !== memberToken) fail('UNAUTHORIZED'); return member; }, rate() {} },
    // Session is handled locally by the existing gateway. No request is sent to this unused port.
    fusionBackend: { host: '127.0.0.1', port: 1, key: Buffer.alloc(32) },
    dependencies: { async transcribe() { providerCalls++; throw Error('FICTIONAL_PROVIDER_FORBIDDEN'); } },
    ...options,
  });
  return { ...server, certificate: tls, providerCalls: () => providerCalls };
}

function request(server, path, { method = 'GET', body, cookie, csrf, headers = {} } = {}) {
  const bytes = body === undefined ? undefined : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
  return new Promise((done, reject) => {
    const call = https.request(server.origin + path, { method, ca: server.certificate.ca, servername: 'localhost', agent: false,
      headers: { origin: server.origin, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1',
        ...(cookie ? { cookie } : {}), ...(csrf ? { 'x-csrf-token': csrf } : {}),
        ...(bytes ? { 'content-type': Buffer.isBuffer(body) ? 'audio/webm' : 'application/json', 'content-length': bytes.length } : {}), ...headers } }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk)); response.on('error', reject);
      response.on('end', () => done({ status: response.statusCode, headers: response.headers, bytes: Buffer.concat(chunks) }));
    });
    call.on('error', reject); call.setTimeout(5000, () => call.destroy(Error('FICTIONAL_GATEWAY_TIMEOUT'))); call.end(bytes);
  });
}

function normalized(result) {
  let value;
  try { value = JSON.parse(result.bytes.toString('utf8')); } catch {}
  if (value?.csrfToken) value.csrfToken = '<csrf>';
  return { status: result.status, body: value ?? result.bytes.toString('utf8'),
    headers: Object.fromEntries(['content-type', 'content-length', 'content-security-policy', 'cache-control', 'referrer-policy', 'x-kdl-build-sha256']
      .map(name => [name, result.headers[name]])) };
}

test('default constructor keeps fixed pre-Nuxt HTTP behavior and APIs', async () => {
  const beforeDirectory = process.env.KDL_NUXT_FOUNDATION_PRE_DIRECTORY || fileURLToPath(new URL('../../../.co-creation/snapshots/snapshot_2aa59c5ffc734952a6a6a5c46a64c7e3/blobs/', import.meta.url));
  const bytes = await readFile(resolve(beforeDirectory, beforeHash + '.bin'));
  assert.equal(digest(bytes), beforeHash);
  const source = bytes.toString('utf8').replace(/from (['"])([^'"]+)\1/g, (match, quote, path) =>
    path.startsWith('.') ? `from ${JSON.stringify(new URL(path, new URL('../backend/m025-server.mjs', import.meta.url)).href)}` : match);
  const old = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
  async function exercise(factory) {
    const server = await runtime(factory, await sourceAssets());
    try {
      const responses = [];
      for (const path of ['/', '/m025-connect.js', '/fusion-live.html', '/app/', '/app/recovery', '/app/?compatibility=1', '/app/chunk.js', '/healthz', '/api/fusion/session', '/api/unknown'])
        responses.push(normalized(await request(server, path)));
      const paired = await request(server, '/m025-connect', { method: 'POST', body: { token: memberToken } });
      assert.equal(paired.status, 200);
      assert.match(paired.headers['set-cookie'][0], /HttpOnly; Secure; SameSite=Strict;.*Path=\//);
      const cookie = paired.headers['set-cookie'][0].split(';')[0];
      responses.push(normalized(await request(server, '/api/fusion/session', { cookie })));
      responses.push(normalized(await request(server, '/api/fusion/session', { cookie, headers: { 'x-forwarded-for': 'fictional' } })));
      assert.equal(server.providerCalls(), 0);
      return responses;
    } finally { await server.stop(); }
  }
  assert.deepEqual(await exercise(createTeamServer), await exercise(old.createTeamServer));
});

test('explicit publication allows only listed pages and exact public resources, preserving root APIs', async () => {
  const server = await runtime(createTeamServer, await sourceAssets(), { frontendRelease: release });
  try {
    for (const path of ['/app/', '/app/recovery', '/app/?compatibility=1', '/app/recovery?compatibility=1']) {
      const result = await request(server, path);
      assert.equal(result.status, 200); assert.match(result.bytes.toString(), /fictional Nuxt shell/);
      assert.match(result.headers['content-security-policy'], /script-src 'self' 'sha256-/);
      assert.doesNotMatch(result.headers['content-security-policy'], /script-src[^;]*(?:unsafe-inline|unsafe-eval)/);
      assert.equal((await request(server, path, { method: 'HEAD' })).bytes.length, 0);
    }
    for (const path of ['/app', '/app/recovery/', '/app/index.html', '/app/unlisted.html', '/app/unknown', '/app/api/fusion/session', '/app/missing.js', '/api/unknown', '/server/index.mjs',
      '/app/?unknown=1', '/app/?compatibility=2', '/app/?compatibility=1&compatibility=1', '/app/unknown?compatibility=1', '/fusion-live.html?compatibility=1'])
      assert.notEqual((await request(server, path)).status, 200, path);
    assert.equal((await request(server, '/app/chunk.js')).status, 200);
    assert.equal((await request(server, '/app/recovery', { method: 'POST', body: {} })).status, 405);
    for (const path of ['/', '/fusion-live.html']) {
      const result = await request(server, path);
      assert.equal(result.status, 200); assert.match(result.bytes.toString(), /data-kdl-pairing="local-or-pair"/);
      assert.equal(result.headers.location, undefined, 'No redirect can inherit the capability fragment.');
    }
    assert.match((await request(server, '/m027-connect.html')).bytes.toString(), /data-kdl-pairing="session-or-pair"/);
    const paired = await request(server, '/m025-connect', { method: 'POST', body: { token: memberToken } });
    assert.equal(paired.status, 200);
    const cookie = paired.headers['set-cookie'][0].split(';')[0];
    const session = await request(server, '/api/fusion/session', { cookie });
    assert.equal(session.status, 200); assert.equal(JSON.parse(session.bytes).memberId, member);
    assert.equal((await request(server, '/app/api/fusion/session', { cookie })).status, 404);
    assert.equal(server.providerCalls(), 0);
  } finally { await server.stop(); }
});

test('invalid release fails before opening listeners, and private/encoded/page fallback declarations are rejected', async () => {
  for (const pages of [['/app/', '/api/online/workspace'], ['/app/', '/app/x.html'], ['/app/', '/app/%2e'], ['/app/', '/app/../secret'], ['/app/', '/app/'], []])
    assert.throws(() => validateNuxtFrontendRelease({ ...release, pages }), /NUXT_FRONTEND_/);
  assert.throws(() => validateNuxtFrontendRelease({ ...release, appShell: '/server/index.mjs' }), /NUXT_FRONTEND_/);
  assert.throws(() => validateNuxtFrontendRelease({ ...release, unexpected: true }), /NUXT_FRONTEND_/);
  const assets = await sourceAssets(); assets.delete('/m025-connect.js');
  assert.throws(() => createNuxtFrontendPublication({ assets, release, contentSecurityPolicy: m014Headers['Content-Security-Policy'] }), /NUXT_FRONTEND_ASSET_MISSING/);
  await assert.rejects(createTeamServer({ frontendRelease: { ...release, pages: ['/api/'] } }), /NUXT_FRONTEND_/);
});

test('publication keeps existing CSRF checks and byte-accurate audio Range responses', async () => {
  const audio = Buffer.from('fictional-audio-range-bytes');
  let writes = 0;
  const server = await runtime(createTeamServer, await sourceAssets(), { frontendRelease: release,
    onlineClassrooms: { execute() { writes++; return { protocol: 'kdl.online.v1', revision: 1 }; } },
    onlineMaterials: { audio() { return { bytes: audio, mimeType: 'audio/webm', sha256: digest(audio) }; } },
  });
  try {
    assert.equal((await request(server, '/api/online/commands', { method: 'POST', body: {} })).status, 401);
    const paired = await request(server, '/m025-connect', { method: 'POST', body: { token: memberToken } });
    const cookie = paired.headers['set-cookie'][0].split(';')[0];
    const session = await request(server, '/api/fusion/session', { cookie });
    const csrf = JSON.parse(session.bytes).csrfToken;
    assert.equal((await request(server, '/api/online/commands', { method: 'POST', cookie, body: {} })).status, 403);
    assert.equal(writes, 0);
    assert.equal((await request(server, '/api/online/commands', { method: 'POST', cookie, csrf, body: {} })).status, 200);
    assert.equal(writes, 1);
    const range = await request(server, '/api/online/materials/capture/audio', { cookie, headers: { range: 'bytes=2-7' } });
    assert.equal(range.status, 206); assert.deepEqual(range.bytes, audio.subarray(2, 8));
    assert.equal(range.headers['content-range'], `bytes 2-7/${audio.length}`);
    const invalid = await request(server, '/api/online/materials/capture/audio', { cookie, headers: { range: 'bytes=999-' } });
    assert.equal(invalid.status, 416); assert.equal(invalid.headers['content-range'], `bytes */${audio.length}`);
    assert.equal(server.providerCalls(), 0);
  } finally { await server.stop(); }
});

test('CSP hashes exact emitted inline bytes; registration remains server-rendered on minimal entries', async () => {
  const assets = await sourceAssets(), base = m014Headers['Content-Security-Policy'];
  const output = createNuxtFrontendPublication({ assets, release, contentSecurityPolicy: base, registration: '<footer>fictional filing</footer>' });
  assert.match(output.asset('/').bytes.toString(), /<footer>fictional filing<\/footer>/);
  assert.equal(output.asset('/m025-connect.js'), assets.get('/m025-connect.js'));
  const hash = createHash('sha256').update('window.__fictionalNuxt={ready:true}').digest('base64');
  assert.ok(output.asset('/app/').headers['Content-Security-Policy'].includes(`'sha256-${hash}'`));
  assert.notEqual(nuxtHtmlContentSecurityPolicy(Buffer.from('<script>changed()</script>'), base), output.asset('/app/').headers['Content-Security-Policy']);
});

async function pairingHarness({ mode = 'session-or-pair', hash = '', replies = [], hold = false, script } = {}) {
  const calls = [], navigations = [], events = {}, pending = [], nodes = {};
  class Button { hidden = true; disabled = false; textContent = ''; addEventListener(name, fn) { this[name] = fn; } }
  nodes.status = { textContent: '' }; nodes.help = { textContent: '' }; nodes.retry = new Button();
  const location = { hash, pathname: mode === 'local-or-pair' ? '/' : '/m027-connect.html', replace(path) { navigations.push(path); } };
  let cleared = false;
  class Xhr {
    headers = {}; status = 0; responseText = ''; aborted = false;
    open(method, path) { this.method = method; this.path = path; }
    setRequestHeader(name, value) { this.headers[name] = value; }
    send(body) {
      calls.push({ method: this.method, path: this.path, body, cleared, hash: location.hash }); pending.push(this);
      if (!hold) queueMicrotask(() => this.respond());
    }
    respond(reply = replies.shift() ?? { status: 200, value: { memberId: member, csrfToken: 'b'.repeat(64) } }) {
      if (this.aborted) return;
      if (reply.event) { this['on' + reply.event](); return; }
      this.status = reply.status; this.responseText = reply.text ?? JSON.stringify(reply.value); this.onload();
    }
    abort() { this.aborted = true; this.onabort(); }
  }
  const context = vm.createContext({ location, URLSearchParams, HTMLButtonElement: Button, XMLHttpRequest: Xhr,
    history: { replaceState(_state, _title, path) { assert.equal(path, location.pathname); location.hash = ''; cleared = true; } },
    document: { getElementById(id) { return nodes[id] ?? null; }, documentElement: { getAttribute() { return mode; } } },
    window: { addEventListener(name, fn) { events[name] = fn; } },
  });
  if (!script) script = (await sourceAssets()).get('/m025-connect.js').bytes.toString();
  vm.runInContext(script, context);
  const settle = async () => { for (let i = 0; i < 24; i++) await Promise.resolve(); };
  await settle();
  return { calls, navigations, nodes, pending, events, location, settle };
}

test('one TS pairing entry clears Hash before any request, confirms cookie and navigates once', async () => {
  for (const mode of ['local-or-pair', 'session-or-pair']) {
    const page = await pairingHarness({ mode, hash: '#member=' + memberToken,
      replies: [{ status: 200, value: { ok: true } }, { status: 200, value: { memberId: member, csrfToken: 'b'.repeat(64) } }] });
    assert.deepEqual(page.calls.map(call => call.path), ['/m025-connect', '/api/fusion/session']);
    assert.ok(page.calls.every(call => call.cleared && call.hash === ''));
    assert.deepEqual(page.navigations, ['/app/']);
    assert.ok(!JSON.stringify(page.nodes).includes(memberToken));
  }
  const local = await pairingHarness({ mode: 'local-or-pair' });
  assert.deepEqual(local.calls, []); assert.deepEqual(local.navigations, ['/app/']);
  const session = await pairingHarness();
  assert.deepEqual(session.calls.map(call => call.path), ['/api/fusion/session']); assert.deepEqual(session.navigations, ['/app/']);
});

test('pairing malformed input, failed session and pagehide cannot leak a capability into Nuxt', async () => {
  for (const hash of ['#member=wrong', `#member=${memberToken}&member=${memberToken}`, `#member=${memberToken}%0A`]) {
    const page = await pairingHarness({ hash });
    assert.equal(page.location.hash, ''); assert.deepEqual(page.calls, []); assert.deepEqual(page.navigations, []);
  }
  const denied = await pairingHarness({ hash: '#member=' + memberToken,
    replies: [{ status: 200, value: { ok: true } }, { status: 401, value: { error: 'fictional' } }] });
  assert.deepEqual(denied.navigations, []); assert.equal(denied.nodes.retry.hidden, false);
  const invalid = await pairingHarness({ replies: [{ status: 200, value: null }] });
  assert.deepEqual(invalid.navigations, []);
  const leaving = await pairingHarness({ hash: '#member=' + memberToken, hold: true });
  leaving.events.pagehide(); await leaving.settle();
  assert.equal(leaving.pending[0].aborted, true); assert.deepEqual(leaving.navigations, []);
  leaving.events.pageshow({ persisted: true }); await leaving.settle();
  assert.equal(leaving.calls.at(-1).path, '/api/fusion/session', 'A restored page checks the cookie without replaying the cleared capability.');
});

test('minimal pairing falls back once to collection session only on explicit legacy 404 or 503', async () => {
  for (const status of [404, 503]) {
    const page = await pairingHarness({ hash: '#member=' + memberToken, replies: [{ status: 200, value: { ok: true } },
      { status, text: 'unavailable non-JSON legacy service' }, { status: 200, value: { protocol: 'kdl.online.v1', member: { id: member }, csrfToken: 'b'.repeat(64) } }] });
    assert.deepEqual(page.calls.map(call => [call.method, call.path]), [['POST', '/m025-connect'], ['GET', '/api/fusion/session'], ['GET', '/api/online/session']]);
    assert.ok(page.calls.every(call => call.cleared && call.hash === '')); assert.deepEqual(page.navigations, ['/app/']);
  }
});

test('session denial, timeout, network errors and malformed success never fall back or replay pairing', async () => {
  for (const reply of [{ status: 401, value: {} }, { status: 403, value: {} }, { status: 500, value: {} },
    { event: 'timeout' }, { event: 'error' }, { status: 200, text: 'malformed' }, { status: 200, value: null }, { status: 200, value: { memberId: member, csrfToken: 'bad' } }]) {
    const page = await pairingHarness({ hash: '#member=' + memberToken, replies: [{ status: 200, value: { ok: true } }, reply] });
    assert.deepEqual(page.calls.map(call => call.path), ['/m025-connect', '/api/fusion/session']); assert.deepEqual(page.navigations, []);
  }
});

test('unavailable pairing POST and unavailable collection fallback never start another request', async () => {
  for (const status of [404, 503]) {
    const denied = await pairingHarness({ hash: '#member=' + memberToken, replies: [{ status, text: 'unavailable' }] });
    assert.deepEqual(denied.calls.map(call => call.path), ['/m025-connect']); assert.deepEqual(denied.navigations, []);
    const page = await pairingHarness({ replies: [{ status: 404, value: {} }, { status, text: 'unavailable' }] });
    assert.deepEqual(page.calls.map(call => call.path), ['/api/fusion/session', '/api/online/session']); assert.deepEqual(page.navigations, []);
  }
  for (const value of [{ memberId: member, csrfToken: 'b'.repeat(64) }, { protocol: 'wrong', member: { id: member }, csrfToken: 'b'.repeat(64) },
    { protocol: 'kdl.online.v1', member: null, csrfToken: 'b'.repeat(64) }, { protocol: 'kdl.online.v1', member: { id: '' }, csrfToken: 'b'.repeat(64) },
    { protocol: 'kdl.online.v1', member: { id: member }, csrfToken: 'invalid' }]) {
    const page = await pairingHarness({ replies: [{ status: 404, text: 'not available' }, { status: 200, value }] });
    assert.deepEqual(page.calls.map(call => call.path), ['/api/fusion/session', '/api/online/session']); assert.deepEqual(page.navigations, []);
  }
});

test('registered classroom templates allow full-length IDs without relaxing API URL guards', async () => {
  const {frontendRelease} = await import('../scripts/nuxt-frontend.mjs');
  const server = await runtime(createTeamServer, await sourceAssets(), {frontendRelease});
  try {
    const id='a'.repeat(160);
    for (const path of ['/app/management','/app/rosters','/app/accounts',`/app/classes/${id}/handoff?compatibility=1`,`/app/local/${id}`])
      assert.equal((await request(server,path)).status,200,path);
    for (const path of [`/app/classes/${id}/handoff?compatibility=1&x=1`,`/app/classes/${id}/unknown`,
      '/app/api/online/workspace','/api/online/classes/'+id+'/long-invalid-suffix',`/app/classes/${id}a`])
      assert.notEqual((await request(server,path)).status,200,path);
    assert.equal(server.providerCalls(),0);
  } finally {await server.stop();}
});

test('actual Nuxt release bytes are served under page allowlist with CSP and the compiled authority entry', async context => {
  const { nuxtAssets } = await import('../scripts/nuxt-frontend.mjs');
  const bundle = await nuxtAssets(process.env.KDL_NUXT_FOUNDATION_RELEASE_DIRECTORY
    ? { outputDirectory: process.env.KDL_NUXT_FOUNDATION_RELEASE_DIRECTORY } : {});
  context.diagnostic(JSON.stringify({ buildHash: bundle.manifest.sha256,
    publicAssets: bundle.assets.size, pairingScriptSha256: digest(bundle.assets.get('/m025-connect.js').bytes) }));
  const server = await runtime(createTeamServer, bundle.assets, { manifest: bundle.manifest, frontendRelease: bundle.frontendRelease });
  try {
    const shell = bundle.assets.get('/app/index.html');
    assert.ok(shell); assert.match(shell.bytes.toString(), /__nuxt/);
    for (const path of ['/app/', '/app/recovery', '/app/?compatibility=1', '/app/recovery?compatibility=1']) {
      const result = await request(server, path);
      assert.equal(result.status, 200); assert.deepEqual(result.bytes, shell.bytes);
      assert.equal(result.headers['content-security-policy'], nuxtHtmlContentSecurityPolicy(shell.bytes, m014Headers['Content-Security-Policy']));
    }
    assert.equal((await request(server, '/app/unknown')).status, 404);
    const generated = await request(server, '/m025-connect.js');
    assert.deepEqual(generated.bytes, bundle.assets.get('/m025-connect.js').bytes);
    const pairing = await pairingHarness({ script: generated.bytes.toString(), hash: '#member=' + memberToken,
      replies: [{ status: 200, value: { ok: true } }, { status: 200, value: { memberId: member, csrfToken: 'b'.repeat(64) } }] });
    assert.deepEqual(pairing.navigations, ['/app/']); assert.ok(pairing.calls.every(call => call.cleared));
    assert.equal(server.providerCalls(), 0);
  } finally { await server.stop(); }
});
