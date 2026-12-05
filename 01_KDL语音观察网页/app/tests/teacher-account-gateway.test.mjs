import test from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { randomUUID } from 'node:crypto';
import { createOnlineBrowserFixture, fictionalMembers } from './m028/online-browser-fixture.mjs';

function request(origin, path, { method = 'GET', body, cookie, csrf, headers = {} } = {}) {
  const bytes = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const req = https.request(origin + path, { rejectUnauthorized: false, agent: false, method, headers: {
      origin, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1', ...(cookie ? { cookie } : {}),
      ...(csrf ? { 'x-csrf-token': csrf } : {}), ...(bytes ? { 'content-type': 'application/json', 'content-length': bytes.length } : {}), ...headers,
    } }, response => { const chunks = []; response.on('data', chunk => chunks.push(chunk)); response.on('error', reject);
      response.on('end', () => { const text = Buffer.concat(chunks).toString(); resolve({ status: response.statusCode, headers: response.headers, value: text ? JSON.parse(text) : undefined }); }); });
    req.on('error', reject); req.end(bytes);
  });
}
const cookieOf = response => response.headers['set-cookie']?.[0]?.split(';')[0];
const command = (username = 'fictional.teacher') => ({ operationId: randomUUID(), command: 'createTeacher', payload: { displayName: '虚构老师', username, password: 'Fictional-Test-Only-2026' } });

test('real HTTPS account creation, legacy compatibility, shared TGMD identity, reset, logout and limits', async t => {
  const fixture = await createOnlineBrowserFixture({ assets: new Map([['/fusion-live.html', { bytes: Buffer.from('<!doctype html><title>Fictional account test</title>'), type: 'text/html; charset=utf-8' }]]), manifest: { sha256: 'fictional-password-gateway' } });
  t.after(() => fixture.close());
  const origin = fixture.origin;
  let adminCookie;
  await t.test('legacy entry stays compatible and authenticates original administrator', async () => {
    const result = await request(origin, '/m025-connect', { method: 'POST', body: { token: fixture.credentials.admin.token } });
    assert.equal(result.status, 200); adminCookie = cookieOf(result); assert.ok(adminCookie);
    const session = await request(origin, '/api/online/session', { cookie: adminCookie });
    assert.equal(session.value.member.id, fictionalMembers.admin); assert.equal(session.value.member.role, 'admin');
  });
  const adminSession = await request(origin, '/api/online/session', { cookie: adminCookie });
  const csrf = adminSession.value.csrfToken, create = command(); let account, teacherCookie;
  await t.test('creation enforces CSRF and creates exactly one observer under duplicate same operation', async () => {
    assert.equal((await request(origin, '/api/online/accounts/commands', { method: 'POST', cookie: adminCookie, body: create })).status, 403);
    const first = await request(origin, '/api/online/accounts/commands', { method: 'POST', cookie: adminCookie, csrf, body: create });
    assert.equal(first.status, 200); account = first.value.account; assert.equal(account.role, 'observer');
    const again = await request(origin, '/api/online/accounts/commands', { method: 'POST', cookie: adminCookie, csrf, body: create });
    assert.deepEqual(again.value, first.value);
    const checked = await request(origin, '/api/online/accounts/operations/' + create.operationId, { cookie: adminCookie });
    assert.equal(checked.value.outcome, 'confirmed'); assert.equal(checked.value.account.id, account.id);
    const list = await request(origin, '/api/online/accounts', { cookie: adminCookie });
    assert.equal(list.value.accounts.filter(row => row.username === create.payload.username).length, 1);
    assert.ok(!/password|salt|token_hash/.test(JSON.stringify(list.value)));
    assert.equal((await request(origin, '/api/online/accounts/commands', { method: 'POST', cookie: adminCookie, csrf,
      body: { ...create, payload: { ...create.payload, role: 'admin' } } })).status, 400);
  });
  await t.test('password login uses secure cookie, original session and TGMD see the same identity', async () => {
    const result = await request(origin, '/api/auth/login', { method: 'POST', body: { username: create.payload.username.toUpperCase(), password: create.payload.password } });
    assert.equal(result.status, 200); assert.deepEqual(result.value, { ok: true }); teacherCookie = cookieOf(result);
    assert.match(result.headers['set-cookie'][0], /HttpOnly; Secure; SameSite=Strict/);
    const session = await request(origin, '/api/online/session', { cookie: teacherCookie });
    assert.equal(session.value.member.id, account.id); assert.equal(session.value.member.role, 'observer');
    const tgmd = await request(origin, '/api/tgmd/workspace', { cookie: teacherCookie });
    assert.equal(tgmd.status, 200); assert.equal(tgmd.value.protocol, 'kdl.tgmd.v1');
    const collaboration = await request(origin, '/api/tgmd/collaboration', { cookie: teacherCookie });
    assert.equal(collaboration.status, 200); assert.equal(collaboration.value.memberId, account.id);
    assert.equal((await request(origin, '/api/online/accounts', { cookie: teacherCookie })).status, 403);
    assert.equal((await request(origin, '/api/online/accounts/commands', { method: 'POST', cookie: teacherCookie,
      csrf: session.value.csrfToken, body: command('not.allowed') })).status, 403);
    assert.equal((await request(origin, '/m025-connect', { method: 'POST', body: { token: teacherCookie.split('=')[1] } })).status, 401);
  });
  await t.test('credential reset retains identity, invalidates old password/session and supports restart', async () => {
    const reset = { operationId: randomUUID(), command: 'setCredentials', payload: { memberId: account.id, username: account.username, password: 'Fictional-Reset-Only-2026' } };
    const saved = await request(origin, '/api/online/accounts/commands', { method: 'POST', cookie: adminCookie, csrf, body: reset });
    assert.equal(saved.status, 200); assert.equal(saved.value.account.id, account.id);
    assert.equal((await request(origin, '/api/online/session', { cookie: teacherCookie })).status, 401);
    assert.equal((await request(origin, '/api/auth/login', { method: 'POST', body: { username: account.username, password: create.payload.password } })).status, 401);
    const logged = await request(origin, '/api/auth/login', { method: 'POST', body: { username: account.username, password: reset.payload.password } });
    assert.equal(logged.status, 200); teacherCookie = cookieOf(logged);
    await fixture.restartServer();
    assert.equal((await request(origin, '/api/online/session', { cookie: teacherCookie })).value.member.id, account.id);
    const session = await request(origin, '/api/online/session', { cookie: teacherCookie });
    assert.equal((await request(origin, '/api/auth/logout', { method: 'POST', cookie: teacherCookie, body: {} })).status, 403);
    const out = await request(origin, '/api/auth/logout', { method: 'POST', cookie: teacherCookie, csrf: session.value.csrfToken, body: {} });
    assert.equal(out.status, 200); assert.match(out.headers['set-cookie'][0], /Max-Age=0/);
    assert.equal((await request(origin, '/api/online/session', { cookie: teacherCookie })).status, 401);
  });
  await t.test('login refuses cross-origin and bounded repeated attempts without provider calls', async () => {
    const body = { username: 'missing.account', password: 'Fictional-Invalid-Only' };
    assert.equal((await request(origin, '/api/auth/login', { method: 'POST', body, headers: { origin: 'https://untrusted.invalid' } })).status, 403);
    for (let i = 0; i < 12; i++) assert.equal((await request(origin, '/api/auth/login', { method: 'POST', body })).status, 401);
    assert.equal((await request(origin, '/api/auth/login', { method: 'POST', body })).status, 429);
    assert.equal(fixture.forbiddenAsrCalls, 0);
  });
});
