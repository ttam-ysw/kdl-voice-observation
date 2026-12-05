import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import https from 'node:https';
import ts from 'typescript';
import { rehearsalCertificate } from '../scripts/m023-certificate.mjs';
import { createDeploymentServer } from '../backend/deployment-server.mjs';
import { createM014IphoneServer, checkPhoneBoundary } from '../backend/m014-iphone.mjs';
import * as lan from '../scripts/serve-iphone-lan.mjs';
import { parsePort } from '../config/development.mjs';
import { asrConfiguration } from '../config/asr.mjs';

const beforeDirectory = process.env.KDL_DEPLOYMENT_PRE_TYPES_DIRECTORY;
const required = { skip: !beforeDirectory && 'Set KDL_DEPLOYMENT_PRE_TYPES_DIRECTORY to the verified before snapshot blobs.' };
const baselines = Object.freeze({
  'backend/deployment-server.mjs': 'a7e652b5bbc0cf48bbdd2baf266b4db4221aa0516adb7fe8640a90d713fcd122',
  'backend/m014-iphone.mjs': 'd7f00394ddf314e96b93b63d513792ffc8b0a99519216299f499dfe881e77ea7',
  'scripts/serve-iphone-lan.mjs': 'b4c0825dbcf78e7b1ae9e50a96deacfd0642e3d6604083de8f7ee3a93c933128',
  'scripts/build-m011-local.mjs': 'ea782e9864157dc67818de7f697f4cb89b3872b396a784fe88859eba4b9f74b4',
  'scripts/serve.mjs': '8276312ea02d2570608778c2d59919dc586903827f69f0aeb08884b20ac0c894',
  'config/development.mjs': '2dfa6a1b4c0046f371711a5235e39eba1abda6c10ace87c83af2b1142e56eb05',
});
const digest = value => createHash('sha256').update(value).digest('hex');
function original(path) {
  const bytes = readFileSync(join(beforeDirectory, baselines[path] + '.bin'));
  assert.equal(digest(bytes), baselines[path], 'The baseline must be exact pre-migration bytes.');
  return bytes.toString('utf8');
}
function syntax(source) {
  const file = ts.createSourceFile('transport.mjs', source, ts.ScriptTarget.ES2022, false, ts.ScriptKind.JS);
  assert.equal(file.parseDiagnostics.length, 0);
  function n(node) {
    if (ts.isParenthesizedExpression(node)) return n(node.expression);
    if (ts.isVariableStatement(node)) return node.declarationList.declarations.map(declaration =>
      [ts.SyntaxKind.VariableStatement, node.declarationList.flags & ts.NodeFlags.BlockScoped, n(declaration)]);
    const children = [];
    ts.forEachChild(node, child => { const value = n(child); if (ts.isVariableStatement(child)) children.push(...value); else children.push(value); });
    const text = ts.isIdentifier(node) || ts.isStringLiteral(node) || ts.isNumericLiteral(node) || ts.isRegularExpressionLiteral(node)
      || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) ? node.text : null;
    return [node.kind, text, children];
  }
  return n(file);
}
for (const path of Object.keys(baselines)) test(`${path}: complete runtime AST matches frozen original`, required, () => {
  assert.deepEqual(syntax(readFileSync(new URL('../' + path, import.meta.url), 'utf8')), syntax(original(path)));
});

let oldModules;
async function originals() {
  if (oldModules) return oldModules;
  const urls = new Map(), app = new URL('../', import.meta.url);
  function sourceUrl(path) {
    if (urls.has(path)) return urls.get(path);
    const location = new URL(path, app);
    // Import resolution and import.meta.url refer to the original source file.
    // A data URL must not accidentally activate a historical CLI entry guard.
    const source = original(path).replace(/from ('[^']+')/g, (text, literal) => {
      const specifier = literal.slice(1, -1); if (!specifier.startsWith('.')) return text;
      const absolute = new URL(specifier, location), dependency = absolute.pathname.slice(app.pathname.length);
      return 'from ' + JSON.stringify(baselines[dependency] ? sourceUrl(dependency) : absolute.href);
    }).replaceAll('import.meta.url', JSON.stringify(location.href));
    const url = 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
    urls.set(path, url); return url;
  }
  oldModules = { deployment: await import(sourceUrl('backend/deployment-server.mjs')),
    phone: await import(sourceUrl('backend/m014-iphone.mjs')), lan: await import(sourceUrl('scripts/serve-iphone-lan.mjs')),
    development: await import(sourceUrl('config/development.mjs')) };
  return oldModules;
}
const outcome = action => { try { return { value: action() }; } catch (error) { return { name: error.name, code: error.code, message: error.message }; } };
test('LAN IPv4/subnet and development-port boundaries preserve coercion and rejected inputs', required, async () => {
  const old = await originals();
  const values = [undefined, null, true, false, 0, 1, 4173, 65535, 65536, '', '1', '0001', '1e3', '65536', ' 1', '1.5', {}, ['127.0.0.1'],
    '127.0.0.1', '10.0.0.5', '172.16.0.5', '172.31.0.5', '172.32.0.5', '192.168.0.5', '192.168.01.5', '192.168.0.256', '::1', '::ffff:127.0.0.1'];
  for (const value of values) {
    assert.deepEqual(outcome(() => lan.ipv4(value)), outcome(() => old.lan.ipv4(value)));
    assert.deepEqual(outcome(() => parsePort(value)), outcome(() => old.development.parsePort(value)));
    assert.deepEqual(outcome(() => lan.allowedPeer(value, { mask: -256, subnet: lan.ipv4('192.168.0.0') | 0 })),
      outcome(() => old.lan.allowedPeer(value, { mask: -256, subnet: old.lan.ipv4('192.168.0.0') | 0 })));
  }
  for (const address of ['10.0.0.5', '172.16.0.5', '192.168.0.5', '127.0.0.1', '8.8.8.8', '192.168.01.5']) {
    const interfaces = { fictional: [{ family: 'IPv4', internal: false, address, netmask: '255.255.255.0' }] };
    assert.deepEqual(outcome(() => lan.lanBoundary(address, interfaces)), outcome(() => old.lan.lanBoundary(address, interfaces)));
    for (const change of [{ internal: true }, { family: 'IPv6' }, { netmask: '0.0.0.0' }, { netmask: 'bad' }]) {
      const invalid = { fictional: [{ ...interfaces.fictional[0], ...change }] };
      assert.deepEqual(outcome(() => lan.lanBoundary(address, invalid)), outcome(() => old.lan.lanBoundary(address, invalid)));
    }
  }
});
test('phone request boundary and deployment origin/loopback guards retain exact failures', required, async () => {
  const old = await originals(), origin = 'https://127.0.0.1:4174', boundary = { mask: -1, subnet: 0x7f000001 };
  const request = patch => ({ url: '/api/m014/connect', method: 'POST', socket: { encrypted: true, remoteAddress: '127.0.0.1' },
    rawHeaders: ['host', '127.0.0.1:4174'], headers: { host: '127.0.0.1:4174' }, ...patch });
  for (const patch of [{}, { socket: { encrypted: false, remoteAddress: '127.0.0.1' } }, { socket: { encrypted: true, remoteAddress: '127.0.0.2' } },
    { headers: { host: 'attacker.invalid' } }, { rawHeaders: ['Host', '127.0.0.1:4174', 'host', '127.0.0.1:4174'] },
    ...['origin', 'cookie', 'x-kdl-page', 'content-length', 'x-kdl-audio-sha256'].map(name => ({ rawHeaders: [name, 'x', name, 'x'] })),
    ...['authorization', 'transfer-encoding', 'content-encoding'].map(name => ({ headers: { host: '127.0.0.1:4174', [name]: 'fictional' } })),
    { url: '/api/a?x=1' }, { url: '/api/%2e' }, { url: '/api/../x' }, { url: 'x'.repeat(181) }, { url: undefined }]) {
    assert.deepEqual(outcome(() => checkPhoneBoundary(request(patch), origin, boundary)), outcome(() => old.phone.checkPhoneBoundary(request(patch), origin, boundary)));
  }
  for (const options of [{ bindAddress: '0.0.0.0' }, { origin: 'http://example.invalid' }, { origin: 'https://example.invalid/path' },
    { origin: 'https://user:pass@example.invalid' }, { origin: 'https://example.invalid/' }]) {
    async function rejected(factory) { try { await factory(options); return 'unexpected'; } catch (error) { return { name: error.name, message: error.message }; } }
    assert.deepEqual(await rejected(createDeploymentServer), await rejected(old.deployment.createDeploymentServer));
  }
});

function request(runtime, certificate, path, { body, method = body === undefined ? 'GET' : 'POST', cookie, page, headers = {} } = {}) {
  const bytes = body === undefined ? undefined : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const req = https.request(runtime.origin + path, { method, ca: certificate.ca, servername: 'localhost', agent: false,
      headers: { origin: runtime.origin, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1',
        ...(cookie ? { cookie } : {}), ...(page ? { 'x-kdl-page': page } : {}),
        ...(bytes ? { 'content-type': Buffer.isBuffer(body) ? 'audio/webm;codecs=opus' : 'application/json', 'content-length': bytes.length } : {}), ...headers } }, response => {
      const chunks = []; response.on('data', chunk => chunks.push(chunk)); response.on('error', reject);
      response.on('end', () => { const text = Buffer.concat(chunks).toString('utf8'); let value; try { value = JSON.parse(text); } catch {}
        resolve({ status: response.statusCode, headers: response.headers, text, value }); });
    });
    req.setTimeout(5000, () => req.destroy(Error('FICTIONAL_PHONE_TIMEOUT'))); req.on('error', reject); req.end(bytes);
  });
}
function normalized(response) {
  const value = response.value && JSON.parse(JSON.stringify(response.value, (key, item) =>
    ['csrfToken', 'ticket', 'instanceId', 'grantId', 'pageNonce'].includes(key) ? `<${key}>` : item));
  const cookies = response.headers['set-cookie']?.map(text => text.replace(/kdl_phone_\d+=[^;]+/, 'kdl_phone_<PORT>=<PAIRING>')
    .replace(/kdl_m014_\d+=[^;]+/, 'kdl_m014_<PORT>=<GATEWAY>'));
  return { status: response.status, value, text: response.value === undefined ? response.text : undefined, cookies,
    headers: Object.fromEntries(['cache-control', 'x-content-type-options', 'referrer-policy', 'content-security-policy', 'strict-transport-security',
      'x-kdl-transport', 'content-type', 'x-kdl-build-sha256'].filter(key => response.headers[key] !== undefined).map(key => [key, response.headers[key]])) };
}
const tlsRequired = { skip: required.skip || !process.env.KDL_M023_CERT_CONFIG && 'Set the isolated loopback certificate config.' };
test('deployment persistent pairing and default phone wrapper preserve HTTPS/proxy/recovery behavior', tlsRequired, async () => {
  const certificate = await rehearsalCertificate(), old = await originals();
  async function exercise(factory, persistent) {
    const clock = Date.now(), managerTime = 1000000, events = [], responses = [], bytes = Buffer.from('fictional source audio');
    const pairing = { token: 'p'.repeat(43), cookie: 'c'.repeat(43), expiresAt: new Date(clock + 3600000).toISOString() };
    const runtime = await factory({ certificate: { ...certificate, boundary: { address: '127.0.0.1', netmask: '255.255.255.255', mask: -1, subnet: 0x7f000001 } },
      assets: new Map([['/local-transcription.html', { bytes: Buffer.from('fictional local records'), type: 'text/html' }]]), manifest: { sha256: 'fictional-build' },
      ...(persistent ? { persistentPairing: pairing } : {}), now: () => clock,
      configuration: { ...asrConfiguration({}), ready: true, enabled: true, code: null, apiKey: 'PUBLIC_FAKE_DEPLOYMENT_KEY', clientToken: 'PUBLIC_FAKE_DEPLOYMENT_TOKEN' },
      authorization: { enabled: true, remaining: () => 3, sessionCreatedAfter: clock - 2000, allow() { events.push('allow'); } },
      dependencies: { now: () => managerTime, validateAudio: async audio => ({ bytes: Buffer.from(audio), mimeType: 'audio/webm', format: 'webm', evidence: { converted: false } }),
        transcribe: async () => { events.push('provider-stub'); return { text: 'fictional transcript', providerRequestId: 'fictional-request', usageDurationSeconds: null, upstreamLatencyMs: 0 }; } } });
    try {
      const call = async (path, options) => { const result = await request(runtime, certificate, path, options); responses.push(normalized(result)); return result; };
      await call('/local-transcription.html');
      await call('/m014-phone-connect', { body: { token: 'wrong' } });
      const token = new URLSearchParams(new URL(runtime.pairingUrl).hash.slice(1)).get('pair');
      const pair = await call('/m014-phone-connect', { body: { token } }); assert.equal(pair.status, 200);
      const phoneCookie = pair.headers['set-cookie'][0].split(';')[0];
      await call('/api/m014/connect', { body: { sessionId: 'fictional-session', createdAt: new Date(clock).toISOString() } });
      const connected = await call('/api/m014/connect', { cookie: phoneCookie, body: { sessionId: 'fictional-session', createdAt: new Date(clock).toISOString() } });
      assert.equal(connected.value.ready, true);
      const cookie = phoneCookie + '; ' + connected.headers['set-cookie'][0].split(';')[0], page = connected.value.pageNonce;
      const metadata = { version: 'kdl.asr.v1', instanceId: connected.value.instanceId, sessionId: 'fictional-session', draftId: 'fictional-draft',
        sourceAttemptId: 'fictional-attempt', asrJobId: 'fictional-job', retryNumber: 0, expectedAsrGeneration: 0, sourceSha256: digest(bytes),
        mimeType: 'audio/webm;codecs=opus', durationMs: 1200, byteLength: bytes.length, captureState: 'saved-valid', stopReason: 'user-release' };
      const reserved = await call('/api/v1/asr/jobs', { cookie, page, body: metadata }); assert.equal(reserved.status, 201);
      const ticket = reserved.value.job.ticket;
      assert.equal((await call(`/api/v1/asr/jobs/${ticket}/audio`, { cookie, page, method: 'PUT', body: bytes })).status, 202);
      for (let attempt = 0; runtime.inner.manager.stats().active > 0 && attempt < 100; attempt++) await new Promise(resolve => setTimeout(resolve, 5));
      assert.equal((await call(`/api/v1/asr/jobs/${ticket}`, { cookie, page })).value.job.state, 'succeeded');
      await call('/api/m014/recover', { cookie, body: { ticket, metadata } });
      await call('/api/m014/recover', { cookie, body: { ticket, metadata: { ...metadata, draftId: 'other' } } });
      await call('/api/m014/connect', { cookie, headers: { 'x-forwarded-for': 'fictional' }, body: { sessionId: 'fictional-session', createdAt: new Date(clock).toISOString() } });
      const repaired = await call('/m014-phone-connect', { body: { token } });
      assert.equal(repaired.headers['set-cookie'].length, persistent ? 2 : 1, 'Only deployment restores the retained gateway cookie.');
      assert.deepEqual(events, ['allow', 'provider-stub']);
      return { responses, events, maxConnections: runtime.server.maxConnections, maxHeaders: runtime.server.maxHeadersCount };
    } finally { await runtime.stop(); }
  }
  assert.deepEqual(await exercise(createDeploymentServer, true), await exercise(old.deployment.createDeploymentServer, true));
  assert.deepEqual(await exercise(createM014IphoneServer, false), await exercise(old.phone.createM014IphoneServer, false));
});
test('diagnostic wrapper preserves disabled ASR, source buffers and disconnect cancellation', tlsRequired, async () => {
  const certificate = await rehearsalCertificate(), old = await originals();
  async function exercise(factory) {
    const responses = [], events = [], bytes = Buffer.from('fictional diagnostic audio');
    const runtime = await factory({ certificate: { ...certificate, boundary: { address: '127.0.0.1', netmask: '255.255.255.255', mask: -1, subnet: 0x7f000001 } },
      assets: new Map([['/local-transcription.html', { bytes: Buffer.from('fictional local records'), type: 'text/html' }]]), manifest: { sha256: 'fictional-build' },
      configuration: asrConfiguration({}), diagnostics: async (source, headers, signal) => {
        assert.equal(digest(source), digest(bytes)); events.push('diagnostic');
        if (events.filter(event => event === 'diagnostic').length === 2) await new Promise(resolve => signal.addEventListener('abort', () => { events.push('aborted'); resolve(); }, { once: true }));
        return { checkedAt: 'fictional', localOnly: true, cloudCalls: 0, sourceUnchanged: true, stages: [], sourceBytes: source.length, sourceMimeType: String(headers['content-type']), declaredDurationMs: 1200 };
      } });
    try {
      const call = async (path, options) => { const result = await request(runtime, certificate, path, options); responses.push(normalized(result)); return result; };
      const token = new URLSearchParams(new URL(runtime.pairingUrl).hash.slice(1)).get('pair');
      const pair = await call('/m014-phone-connect', { body: { token } }), cookie = pair.headers['set-cookie'][0].split(';')[0];
      await call('/api/m014/connect', { cookie, body: {} });
      await call('/m014-audio-check', { body: bytes });
      assert.equal((await call('/m014-audio-check', { cookie, body: bytes })).value.cloudCalls, 0);
      const aborted = new Promise((resolve, reject) => {
        const req = https.request(runtime.origin + '/m014-audio-check', { method: 'POST', ca: certificate.ca, servername: 'localhost', agent: false,
          headers: { origin: runtime.origin, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1', cookie, 'content-type': 'audio/webm', 'content-length': bytes.length } });
        req.on('error', error => error.code === 'ECONNRESET' ? resolve() : reject(error)); req.end(bytes);
        const poll = () => events.filter(event => event === 'diagnostic').length === 2 ? req.destroy() : setTimeout(poll, 5); poll();
      });
      await aborted;
      for (let attempt = 0; !events.includes('aborted') && attempt < 100; attempt++) await new Promise(resolve => setTimeout(resolve, 5));
      assert.ok(events.includes('aborted'));
      assert.equal(digest(bytes), digest(Buffer.from('fictional diagnostic audio')));
      return { responses, events };
    } finally { await runtime.stop(); }
  }
  assert.deepEqual(await exercise(createM014IphoneServer), await exercise(old.phone.createM014IphoneServer));
});
