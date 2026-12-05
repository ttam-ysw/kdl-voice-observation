import test from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import http from 'node:http';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { rehearsalCertificate } from '../../scripts/m023-certificate.mjs';
import { createTeamServer } from '../../backend/m025-server.mjs';
import { openMembers, changeMember } from '../../backend/m025-members.mjs';
import { csrfFor, csrfMatches, fusionRoute, fusionSignature } from '../../backend/fusion-gateway.mjs';
import { config } from '../m013/helpers.mjs';

test('fusion route allowlist, signature and CSRF primitives', () => {
  assert.equal(fusionRoute('/api/fusion/classes', 'POST'), 'classes');
  assert.equal(fusionRoute('/api/fusion/classes/fc-123/changes?after=4&limit=20', 'GET'), 'changes');
  assert.equal(fusionRoute('/api/fusion/config', 'GET'), 'config');
  assert.equal(fusionRoute('/api/fusion/classes/fc-123/records/record-1', 'GET'), 'record');
  assert.equal(fusionRoute('/api/fusion/classes/fc-123/judgments/fj-1/review', 'PUT'), 'review');
  assert.equal(fusionRoute('/api/fusion/classes/fc-123/close', 'POST'), 'close');
  assert.equal(fusionRoute('/api/fusion/classes/fc-123/observers', 'POST'), 'observers');
  for (const target of ['/api/fusion/classes/../changes', '/api/fusion/classes/fc-123/changes?after=-1',
    '/api/fusion/classes/fc-123/changes?after=1&after=2', '/api/fusion/classes/fc-123/changes?foo=1'])
    assert.equal(fusionRoute(target, 'GET'), null);
  const secret = randomBytes(32), token = randomBytes(32).toString('base64url');
  assert.ok(csrfMatches(secret, token, csrfFor(secret, token)));
  assert.equal(csrfMatches(secret, token + 'x', csrfFor(secret, token)), false);
  assert.equal(fusionSignature(secret, '123', 'teacher', 'POST', '/api/fusion/classes', Buffer.from('a')),
    fusionSignature(secret, '123', 'teacher', 'POST', '/api/fusion/classes', Buffer.from('a')));
  assert.notEqual(fusionSignature(secret, '123', 'teacher', 'POST', '/api/fusion/classes', Buffer.from('a')),
    fusionSignature(secret, '123', 'teacher', 'POST', '/api/fusion/classes', Buffer.from('b')));
});

const certificate = process.env.KDL_M023_CERT_CONFIG ? await rehearsalCertificate() : null;

function call(runtime, path, { method = 'GET', body, cookie, csrf, extra = {} } = {}) {
  const bytes = body === undefined ? null : Buffer.from(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const request = https.request(runtime.origin + path, { method, ca: certificate.ca, servername: 'localhost', agent: false,
      headers: { origin: runtime.origin, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1',
        ...(cookie ? { cookie } : {}), ...(csrf ? { 'x-csrf-token': csrf } : {}), ...extra,
        ...(bytes ? { 'content-type': 'application/json', 'content-length': bytes.length } : {}) } }, response => {
      const parts = [];
      response.on('data', chunk => parts.push(chunk));
      response.on('end', () => {
        const text = Buffer.concat(parts).toString();
        let value; try { value = JSON.parse(text); } catch {}
        resolve({ status: response.statusCode, headers: response.headers, value, text });
      });
    });
    request.on('error', reject);
    request.end(bytes);
  });
}

test('expired ASR keeps signed fictional fusion route separate and member scoped',
  { skip: !certificate }, async () => {
    const key = randomBytes(32), calls = [], dir = await mkdtemp(join(tmpdir(), 'kdl-m027-gateway-'));
    const alice = changeMember(dir, 'create', 'alice');
    const bob = changeMember(dir, 'create', 'bob');
    const backend = http.createServer((req, res) => {
      const parts = [];
      req.on('data', chunk => parts.push(chunk));
      req.on('end', () => {
        const body = Buffer.concat(parts), timestamp = req.headers['x-kdl-fusion-timestamp'];
        assert.equal(req.headers['x-kdl-fusion-signature'], fusionSignature(key, timestamp,
          req.headers['x-kdl-fusion-member'], req.method, req.url, body));
        assert.equal(req.headers.cookie, undefined);
        calls.push({ target: req.url, member: req.headers['x-kdl-fusion-member'], body: body.toString() });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, member: req.headers['x-kdl-fusion-member'] }));
      });
    });
    await new Promise(resolve => backend.listen(0, '127.0.0.1', resolve));
    const expired = new Date(Date.now() - 1000).toISOString();
    const runtime = await createTeamServer({ certificate,
      assets: new Map([['/local-transcription.html', { bytes: Buffer.from('local records'), type: 'text/html' }]]),
      manifest: { sha256: 'test' }, configuration: { ...config(), ready: true },
      authorization: { enabled: true, expiresAt: expired, remaining: () => 0, allow() {} },
      members: openMembers(dir), fusionBackend: { host: '127.0.0.1', port: backend.address().port, key } });
    try {
      const paired = await call(runtime, '/m025-connect', { method: 'POST', body: { token: alice.token } });
      assert.equal(paired.status, 200, paired.text);
      const cookie = paired.headers['set-cookie'][0].split(';')[0];
      const session = await call(runtime, '/api/fusion/session', { cookie });
      assert.equal(session.status, 200, session.text);
      const csrf = session.value.csrfToken;
      assert.match(csrf, /^[a-f0-9]{64}$/);
      assert.equal((await call(runtime, '/api/fusion/classes', { method: 'POST', cookie, body: {} })).status, 403);
      const created = await call(runtime, '/api/fusion/classes', { method: 'POST', cookie, csrf,
        body: { protocol: 'kdl.fusion.v1', localSessionId: 'fictional-1', context: {}, ruleHash: 'a'.repeat(64) } });
      assert.equal(created.status, 200, created.text);
      assert.deepEqual(calls.map(value => [value.target, value.member]), [['/api/fusion/classes', 'alice']]);
      assert.equal((await call(runtime, '/api/fusion/classes/fc-test/changes?after=1&limit=20', { cookie })).status, 200);
      assert.equal((await call(runtime, '/api/fusion/classes/fc-test/changes?after=1&after=2', { cookie })).status, 400);
      assert.equal((await call(runtime, '/api/m014/connect', { method: 'POST', cookie, body: {} })).value.error.code, 'ASR_DISABLED');
      assert.equal((await call(runtime, '/api/fusion/classes', { method: 'POST', cookie, csrf, body: {},
        extra: { 'x-kdl-fusion-member': 'bob' } })).status, 400);
      const other = await call(runtime, '/m025-connect', { method: 'POST', body: { token: bob.token } });
      const bobCookie = other.headers['set-cookie'][0].split(';')[0];
      const bobSession = await call(runtime, '/api/fusion/session', { cookie: bobCookie });
      assert.notEqual(bobSession.value.csrfToken, csrf);
      assert.equal((await call(runtime, '/api/fusion/classes', { method: 'POST', cookie: bobCookie, csrf, body: {} })).status, 403);
      changeMember(dir, 'revoke', 'alice');
      assert.equal((await call(runtime, '/api/fusion/session', { cookie })).status, 401);
    } finally {
      await runtime.stop();
      await new Promise(resolve => backend.close(resolve));
      backend.closeAllConnections();
    }
  });
