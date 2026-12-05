import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import https from 'node:https';
import ts from 'typescript';
import { rehearsalCertificate } from '../scripts/m023-certificate.mjs';
import { createTeamServer } from '../backend/m025-server.mjs';
import * as fusion from '../backend/fusion-gateway.mjs';
import * as registration from '../config/site-registration.mjs';
import { asrConfiguration } from '../config/asr.mjs';
import { fail } from '../backend/asr/contract.mjs';

// Fixed pre-migration bytes, not Git HEAD or whatever happens to be current.
const beforeDirectory = process.env.KDL_GATEWAY_PRE_TYPES_DIRECTORY;
const required = { skip: !beforeDirectory && 'Set KDL_GATEWAY_PRE_TYPES_DIRECTORY to the verified pre-migration snapshot blobs.' };
const baselines = Object.freeze({
  'backend/m025-server.mjs': '361e971fdfe08400a4fbbeef33f30a52963ad1b8edabd60d67074a67158a45b6',
  'backend/m014-server.mjs': '6f9568933472955bf421dbdb2118c4a36df5b65b6a3600d112de84ab9b978fe8',
  'backend/fusion-gateway.mjs': '9eb9cfc5cca5b276ded90e4dcdee6ea90873f48aeed8ce440c5b32704a2e2713',
  'config/site-registration.mjs': 'd9de12fde2283b58b3b22a2f606b5498bb23be68f3b2880e12be372c381643f3',
});
const digest = value => createHash('sha256').update(value).digest('hex');
function original(path) {
  const bytes = readFileSync(join(beforeDirectory, baselines[path] + '.bin'));
  assert.equal(digest(bytes), baselines[path], 'The baseline must be the exact reviewed source.');
  return bytes.toString('utf8');
}
function syntax(source) {
  const file = ts.createSourceFile('gateway.mjs', source, ts.ScriptTarget.ES2022, false, ts.ScriptKind.JS);
  assert.equal(file.parseDiagnostics.length, 0);
  function nodes(node) {
    // JSDoc casts add parentheses only. Compare the inner parsed tree, retaining
    // operator structure so an actual precedence change cannot be hidden.
    if (ts.isParenthesizedExpression(node)) return nodes(node.expression);
    // Independent declarations may need individual annotations. Normalize only
    // their grouping, retaining declaration order, initializer and const/let.
    if (ts.isVariableStatement(node)) return node.declarationList.declarations.map(declaration =>
      [ts.SyntaxKind.VariableStatement, node.declarationList.flags & ts.NodeFlags.BlockScoped, nodes(declaration)]);
    const children = [];
    ts.forEachChild(node, child => {
      const normalized = nodes(child);
      if (ts.isVariableStatement(child)) children.push(...normalized);
      else children.push(normalized);
    });
    const text = ts.isIdentifier(node) || ts.isStringLiteral(node) || ts.isNumericLiteral(node)
      || ts.isRegularExpressionLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)
      || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) ? node.text : null;
    return [node.kind, text, children];
  }
  return nodes(file);
}
for (const path of Object.keys(baselines)) test(`${path}: runtime syntax is unchanged after annotation and declaration grouping`, required, () => {
  assert.deepEqual(syntax(readFileSync(new URL('../' + path, import.meta.url), 'utf8')), syntax(original(path)));
});

let oldModules;
async function originals() {
  if (oldModules) return oldModules;
  const urls = new Map();
  function sourceUrl(path) {
    if (urls.has(path)) return urls.get(path);
    const location = new URL('../' + path, import.meta.url);
    const source = original(path).replace(/from ('[^']+')/g, (text, literal) => {
      const specifier = literal.slice(1, -1);
      if (!specifier.startsWith('.')) return text;
      const absolute = new URL(specifier, location);
      const dependency = absolute.pathname.slice(new URL('../', import.meta.url).pathname.length);
      return 'from ' + JSON.stringify(baselines[dependency] ? sourceUrl(dependency) : absolute.href);
    });
    const url = 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
    urls.set(path, url);
    return url;
  }
  oldModules = {
    team: await import(sourceUrl('backend/m025-server.mjs')),
    fusion: await import(sourceUrl('backend/fusion-gateway.mjs')),
    registration: await import(sourceUrl('config/site-registration.mjs')),
  };
  return oldModules;
}
const outcome = action => { try { return { value: action() }; } catch (error) { return { error: error.name, message: error.message }; } };
test('route/CSRF/signature/backend/registration guards retain original acceptance and coercion', required, async () => {
  const old = await originals(), key = Buffer.alloc(32, 7), token = 'fictional-cookie';
  const targets = ['/api/fusion/session', '/api/fusion/config', '/api/fusion/classes',
    '/api/fusion/classes/fictional/record-events', '/api/fusion/classes/fictional/changes?after=0&limit=20',
    '/api/fusion/classes/fictional/records/one', '/api/fusion/classes/fictional/records/one/split',
    '/api/fusion/classes/fictional/judgments/one/review', '/api/fusion/classes/fictional/close',
    '/api/fusion/classes/fictional/observers', '/api/fusion/classes/fictional/join',
    '/api/fusion/classes/fictional/sources', '/api/fusion/classes/fictional',
    '/api/fusion/classes/fictional/changes?after=1&after=2', '/api/fusion/classes/../sources', '', null, undefined, 1];
  for (const target of targets) for (const method of ['GET', 'POST', 'PUT', 'DELETE', undefined]) {
    assert.deepEqual(outcome(() => fusion.fusionRoute(target, method)), outcome(() => old.fusion.fusionRoute(target, method)));
  }
  const csrf = old.fusion.csrfFor(key, token);
  assert.equal(fusion.csrfFor(key, token), csrf);
  for (const supplied of [csrf, csrf.toUpperCase(), csrf + '0', '', null, undefined, {}, ['a']]) {
    assert.deepEqual(outcome(() => fusion.csrfMatches(key, token, supplied)), outcome(() => old.fusion.csrfMatches(key, token, supplied)));
  }
  for (const missing of [null, undefined, 1]) {
    assert.deepEqual(outcome(() => fusion.csrfFor(key, missing)), outcome(() => old.fusion.csrfFor(key, missing)));
    assert.deepEqual(outcome(() => fusion.csrfMatches(key, missing, csrf)), outcome(() => old.fusion.csrfMatches(key, missing, csrf)));
  }
  assert.equal(fusion.fusionSignature(key, '123', 'observer', 'POST', '/api/fusion/classes', Buffer.from('fictional')),
    old.fusion.fusionSignature(key, '123', 'observer', 'POST', '/api/fusion/classes', Buffer.from('fictional')));
  const candidates = [null, undefined, 1, {}, { host: 'localhost', port: 1, key },
    ...[0, 1, 65535, 65536, 1.5, '1', NaN].map(port => ({ host: '127.0.0.1', port, key })),
    { host: '127.0.0.1', port: 1, key: new Uint8Array(32) }];
  for (const candidate of candidates) assert.deepEqual(outcome(() => fusion.validFusionBackend(candidate)), outcome(() => old.fusion.validFusionBackend(candidate)));
  for (const origin of ['https://kdl-observe.cn', 'http://kdl-observe.cn:4174', 'https://other.invalid', '', undefined, null, {}]) {
    assert.equal(registration.registrationForOrigin(origin), old.registration.registrationForOrigin(origin));
  }
  assert.equal(registration.registrationMarkup, old.registration.registrationMarkup);
  // The property guard's getter order is part of the original behavior too.
  for (const module of [fusion, old.fusion]) {
    const reads = [];
    const candidate = Object.fromEntries(['host', 'port', 'key'].map(name => [name, undefined]));
    for (const name of Object.keys(candidate)) Object.defineProperty(candidate, name, { get() { reads.push(name); return { host: '127.0.0.1', port: 1, key }[name]; } });
    assert.equal(module.validFusionBackend(candidate), true);
    assert.deepEqual(reads, ['host', 'port', 'port', 'port', 'key', 'key']);
  }
});

function request(runtime, certificate, path, { body, raw, method = body === undefined && raw === undefined ? 'GET' : 'POST', cookie, csrf, page, headers = {} } = {}) {
  const bytes = raw ?? (body === undefined ? undefined : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body)));
  return new Promise((resolve, reject) => {
    const req = https.request(runtime.origin + path, { method, ca: certificate.ca, servername: 'localhost', agent: false,
      headers: { origin: runtime.origin, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1',
        ...(cookie ? { cookie } : {}), ...(csrf ? { 'x-csrf-token': csrf } : {}), ...(page ? { 'x-kdl-page': page } : {}),
        ...(bytes ? { 'content-type': Buffer.isBuffer(body) ? 'audio/webm;codecs=opus' : 'application/json', 'content-length': bytes.length } : {}), ...headers } }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('error', reject);
      response.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let value; try { value = JSON.parse(text); } catch {}
        resolve({ status: response.statusCode, headers: response.headers, text, value });
      });
    });
    req.setTimeout(5000, () => req.destroy(Error('FICTIONAL_GATEWAY_TIMEOUT')));
    req.on('error', reject); req.end(bytes);
  });
}
function normalized(response) {
  const value = response.value && JSON.parse(JSON.stringify(response.value, (key, item) =>
    ['csrfToken', 'ticket', 'instanceId', 'grantId', 'pageNonce'].includes(key) ? `<${key}>` : item));
  return { status: response.status, value, text: response.value === undefined ? response.text : undefined,
    headers: Object.fromEntries(['cache-control', 'x-content-type-options', 'referrer-policy', 'content-security-policy',
      'strict-transport-security', 'x-kdl-transport', 'content-type', 'content-range', 'accept-ranges', 'etag', 'set-cookie']
      .filter(key => response.headers[key] !== undefined).map(key => [key, response.headers[key]])) };
}
test('original/current HTTPS gateways preserve cookies, CSRF, dispatch, raw ranges, ASR proxy and rejection responses',
  { skip: required.skip || !process.env.KDL_M023_CERT_CONFIG && 'Set the isolated loopback certificate config.' }, async () => {
    const certificate = await rehearsalCertificate(), old = await originals();
    async function exercise(factory) {
      const now = Date.parse('2026-10-15T10:00:00Z'), events = [], responses = [];
      const memberToken = 'fictional-loopback-member-' + 'x'.repeat(32), audio = Buffer.from('fictional raw audio');
      const material = { id: 'capture', classId: 'fictional', authorId: 'observer', version: 1, audioReady: true, firstTranscript: 'first text' };
      const member = { id: 'observer', role: 'observer', displayName: 'Fictional observer' };
      const members = { check() {}, list() { return [member]; }, active(id) { if (id !== member.id) fail('UNAUTHORIZED'); },
        authenticate(token) { if (token !== memberToken) fail('UNAUTHORIZED'); return member.id; }, rate(id) { this.active(id); } };
      const runtime = await factory({ certificate, port: 0, now: () => now,
        assets: new Map([['/local-transcription.html', { bytes: Buffer.from('fictional local records'), type: 'text/html' }]]),
        manifest: { sha256: 'fictional-build' }, configuration: { ...asrConfiguration({ KDL_ASR_HOTWORDS_ENABLE: '0' }), ready: true, code: null },
        authorization: { enabled: true, expiresAt: new Date(now + 3600000).toISOString(), sessionCreatedAfter: now - 1000, remaining: () => 8, allow() { events.push(['allow']); } }, members,
        dependencies: { now: () => now, validateAudio: async bytes => ({ bytes: Buffer.from(bytes), mimeType: 'audio/webm', format: 'webm', evidence: { converted: false } }),
          transcribe: async () => { events.push(['provider-stub']); return { text: 'fictional transcript', providerRequestId: 'fictional-request', usageDurationSeconds: null, upstreamLatencyMs: 0 }; } },
        onlineClassrooms: { profile: () => member, workspace: () => ({ protocol: 'kdl.online.v1', revision: 1, capabilities: { classroomManagement: true, sharedEvidence: false } }),
          classDetails: () => ({ protocol: 'kdl.online.v1', revision: 1 }), execute(actor, input) { events.push(['command', actor, input]); return { protocol: 'kdl.online.v1', revision: 2 }; } },
        onlineMaterials: { list: () => ({ protocol: 'kdl.material.v1', materials: [material] }), material: () => material,
          audio: () => ({ bytes: Buffer.from(audio), sha256: digest(audio), mimeType: 'audio/webm;codecs=opus' }),
          registerSource(actor, id, input) { events.push(['source', actor, id, input]); return material; } },
        onlineEvidence: { list: () => ({ bundles: [] }), schedule(actor, id) { events.push(['classify-scheduled', actor, id]); return false; } },
        onlineInterviews: { refreshContext(id) { events.push(['interview-context', id]); } },
        onlineGuidance: { get: () => ({ status: 'waiting', classId: 'fictional' }), schedule(actor, id) { events.push(['guidance-scheduled', actor, id]); return false; } },
      });
      try {
        const call = async (path, options) => { const result = await request(runtime, certificate, path, options); responses.push(normalized(result)); return result; };
        assert.equal((await call('/healthz')).status, 200);
        assert.equal((await call('/readyz')).status, 200);
        await call('/local-transcription.html');
        await call('/m025-connect', { body: { token: 'wrong-fictional-token' } });
        const paired = await call('/m025-connect', { body: { token: memberToken } });
        assert.equal(paired.status, 200);
        const cookie = paired.headers['set-cookie'][0].split(';')[0];
        const session = await call('/api/online/session', { cookie });
        const csrf = session.value.csrfToken;
        await call('/api/online/workspace', { cookie });
        await call('/api/online/classes/fictional/materials', { cookie });
        assert.equal((await call('/api/online/materials/capture/audio', { cookie, headers: { range: 'bytes=2-5' } })).status, 206);
        assert.equal((await call('/api/online/materials/capture/audio', { cookie, headers: { range: 'bytes=999-' } })).status, 416);
        const command = { payload: { classId: 'fictional' } };
        await call('/api/online/commands', { cookie, body: command });
        await call('/api/online/commands', { cookie, csrf, body: command });
        await call('/api/online/materials/capture/source', { method: 'PUT', cookie, csrf, body: { fictional: true } });
        await call('/api/online/classes/fictional/evidence', { cookie });
        await call('/api/online/guidance?classId=fictional', { cookie });
        await call('/api/online/workspace', { cookie: `${cookie}; ${cookie}` });
        await call('/api/online/workspace', { cookie, headers: { 'x-forwarded-for': 'fictional' } });
        await call('/api/online/commands', { cookie, csrf, raw: Buffer.from('{"id":1,"id":2}') });
        await call('/api/online/classes/../materials', { cookie });
        await call('/api/fusion/not-allowed', { cookie });
        const connected = await call('/api/m014/connect', { cookie, body: { sessionId: 'fictional-session', createdAt: new Date(now).toISOString() } });
        assert.equal(connected.value.ready, true);
        const page = connected.value.pageNonce;
        const input = { version: 'kdl.asr.v1', instanceId: connected.value.instanceId, sessionId: 'fictional-session', draftId: 'fictional-draft',
          sourceAttemptId: 'fictional-attempt', asrJobId: 'fictional-job', retryNumber: 0, expectedAsrGeneration: 0,
          sourceSha256: digest(audio), mimeType: 'audio/webm;codecs=opus', durationMs: 1200, byteLength: audio.length,
          captureState: 'saved-valid', stopReason: 'user-release' };
        const reserved = await call('/api/v1/asr/jobs', { cookie, page, body: input });
        assert.equal(reserved.status, 201);
        const ticket = reserved.value.job.ticket;
        const uploaded = await call(`/api/v1/asr/jobs/${ticket}/audio`, { cookie, page, method: 'PUT', body: audio });
        assert.equal(uploaded.status, 202);
        for (let attempt = 0; runtime.inner.manager.stats().active > 0 && attempt < 100; attempt++) await new Promise(resolve => setTimeout(resolve, 5));
        const queried = await call(`/api/v1/asr/jobs/${ticket}`, { cookie, page });
        assert.equal(queried.value.job.state, 'succeeded');
        await call('/api/m014/recover', { cookie, body: { ticket, metadata: input } });
        await call('/api/m014/recover', { cookie, body: { ticket, metadata: { ...input, draftId: 'other' } } });
        assert.equal(events.filter(([name]) => name === 'provider-stub').length, 1, 'No retry or real provider request occurs.');
        return { responses, events };
      } finally { await runtime.stop(); }
    }
    assert.deepEqual(await exercise(createTeamServer), await exercise(old.team.createTeamServer));
  });
