import test from 'node:test';
import assert from 'node:assert/strict';
import { request as httpsRequest } from 'node:https';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { createDeploymentServer } from '../../backend/deployment-server.mjs';
import { rehearsalCertificate } from '../../scripts/m023-certificate.mjs';
import { m021LocalAssets, outputRoot } from '../../scripts/m021-local.mjs';
import { deploymentConfiguration, loadDeploymentFiles } from '../../config/deployment.mjs';
import { openM014Authorization } from '../../backend/m014-authorization.mjs';
import { startDeployment } from '../../scripts/start-m023-deployment.mjs';
import { asrConfiguration } from '../../config/asr.mjs';
import { metadata } from '../m013/helpers.mjs';

const certificate = await rehearsalCertificate(), bundled = await m021LocalAssets();
const configuration = { ...asrConfiguration({}), ready: true, enabled: true, code: null,
  apiKey: 'PUBLIC_M023_SYNTHETIC_PROVIDER_0123456789', clientToken: 'PUBLIC_M023_SYNTHETIC_CLIENT_0123456789' };
function request(runtime, path, { method = 'GET', body, headers = {}, ca = certificate.ca } = {}) {
  const data = body === undefined ? undefined : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
  return new Promise((done, reject) => {
    const req = httpsRequest(runtime.origin + path, { method, agent: false, ca, rejectUnauthorized: true, servername: 'localhost',
      headers: { ...(data ? { 'content-length': data.length, 'content-type': 'application/json' } : {}), ...headers } }, res => {
      const chunks = []; res.on('data', b => chunks.push(b)); res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8'); let json; try { json = JSON.parse(text); } catch {}
        done({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject); req.setTimeout(5000, () => req.destroy(Error('TIMEOUT'))); req.end(data);
  });
}
async function setup() {
  let remaining = 3, calls = 0;
  const runtime = await createDeploymentServer({ certificate, ...bundled, configuration,
    authorization: { enabled: true, remaining: () => remaining, allow: () => remaining-- },
    dependencies: { validateAudio: async bytes => ({ bytes: Buffer.from(bytes), evidence: {} }),
      transcribe: async () => { calls++; return { text: 'M023虚构红1完成足球传球。' }; } } });
  const base = { origin: runtime.origin, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1' };
  const pair = await request(runtime, '/m014-phone-connect', { method: 'POST', headers: base,
    body: { token: new URLSearchParams(new URL(runtime.pairingUrl).hash.slice(1)).get('pair') } });
  const pairCookie = pair.headers['set-cookie'][0].split(';')[0];
  const connect = await request(runtime, '/api/m014/connect', { method: 'POST', headers: { ...base, cookie: pairCookie },
    body: { sessionId: 'fictional-session', createdAt: new Date().toISOString() } });
  assert.equal(connect.json.ready, true);
  const headers = { ...base, cookie: pairCookie + '; ' + connect.headers['set-cookie'][0].split(';')[0], 'x-kdl-page': connect.json.pageNonce };
  return Object.assign(runtime, { headers, calls: () => calls, expire: () => { remaining = 0; } });
}

test('matching private CA and hostname verify TLS; an untrusted CA is rejected', async () => {
  const runtime = await setup(); try {
    assert.equal(runtime.server.address().address, '127.0.0.1');
    assert.equal((await request(runtime, '/healthz')).status, 200);
    await assert.rejects(request(runtime, '/healthz', { ca: [] }));
  } finally { await runtime.stop(); }
});
test('health is minimal, ready fails after quota expiry and exposes no credentials', async () => {
  const runtime = await setup(); try {
    for (const path of ['/healthz', '/readyz']) {
      const result = await request(runtime, path); assert.deepEqual(result.json, { ok: true });
      assert.equal(result.headers['cache-control'], 'no-store');
      assert.match(result.headers['strict-transport-security'], /max-age=/);
      assert.ok(!result.text.includes(configuration.apiKey) && !result.text.includes(configuration.clientToken));
    }
    runtime.expire(); assert.equal((await request(runtime, '/readyz')).status, 503);
    assert.equal((await request(runtime, '/healthz')).status, 200);
  } finally { await runtime.stop(); }
});
test('wrong host, origin, proxy headers, unpaired API and private paths fail before dispatch', async () => {
  const runtime = await setup(); try {
    const body = { sessionId: 'unauthorized', createdAt: new Date().toISOString() };
    for (const patch of [{ host: 'evil.invalid' }, { origin: 'https://evil.invalid' },
      { 'x-forwarded-proto': 'https' }, { forwarded: 'host=evil.invalid' }, { cookie: '' }]) {
      const result = await request(runtime, '/api/m014/connect', { method: 'POST', body, headers: { ...runtime.headers, ...patch } });
      assert.ok([400, 401, 403].includes(result.status));
    }
    for (const path of ['/.env', '/server.key', '/pairing.json', '/backend/deployment-server.mjs', '/config/asr.mjs', '/evidence/a.json', '/?token=secret', '/%2e%2e/server.key'])
      assert.notEqual((await request(runtime, path)).status, 200);
    assert.equal(runtime.calls(), 0);
  } finally { await runtime.stop(); }
});
test('paired HTTPS request stores a raw result once; provider credentials never reflect', async () => {
  const runtime = await setup(); try {
    const bytes = Buffer.alloc(128), input = metadata(runtime.inner.manager.instanceId, bytes);
    const reserve = await request(runtime, '/api/v1/asr/jobs', { method: 'POST', body: input, headers: runtime.headers });
    assert.equal(reserve.status, 201);
    const path = '/api/v1/asr/jobs/' + reserve.json.job.ticket;
    for (let i = 0; i < 2; i++) assert.equal((await request(runtime, path + '/audio', { method: 'PUT', body: bytes,
      headers: { ...runtime.headers, 'content-type': input.mimeType } })).status, 202);
    const result = await request(runtime, path, { headers: runtime.headers });
    assert.equal(result.json.job.result.text, 'M023虚构红1完成足球传球。'); assert.equal(runtime.calls(), 1);
    assert.ok(!result.text.includes(configuration.apiKey) && !result.text.includes(configuration.clientToken));
  } finally { await runtime.stop(); }
});
test('only a valid pairing token restores an inner cookie after browser cookie loss', async () => {
  const runtime = await setup(); try {
    const headers = { origin: runtime.origin, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1' };
    const wrong = await request(runtime, '/m014-phone-connect', { method: 'POST', headers, body: { token: 'wrong' } });
    assert.equal(wrong.status, 401); assert.equal(wrong.headers['set-cookie'], undefined);
    const pair = await request(runtime, '/m014-phone-connect', { method: 'POST', headers,
      body: { token: new URLSearchParams(new URL(runtime.pairingUrl).hash.slice(1)).get('pair') } });
    assert.equal(pair.status, 200); assert.equal(pair.headers['set-cookie'].length, 2);
    const recovered = await request(runtime, '/api/m014/connect', { method: 'POST',
      headers: { ...headers, cookie: pair.headers['set-cookie'].map(c => c.split(';')[0]).join('; ') },
      body: { sessionId: 'second-fictional-class', createdAt: new Date().toISOString() } });
    assert.equal(recovered.json.ready, true); assert.equal(runtime.calls(), 0);
  } finally { await runtime.stop(); }
});
test('deployment preflight validates certificates and checks without consuming an authorization', async () => {
  const root = await mkdtemp(join(tmpdir(), 'm023-preflight-')), state = join(root, 'state'); await mkdir(state);
  const auth = { version: 'kdl.m014.authorization.v1', authorized: true, scope: 'new-fictional-session-only',
    maxCalls: 3, maxDurationMs: 25000, maxCostCny: 0.1, totalBudgetCny: 20, expiresAt: new Date(Date.now() + 3500000).toISOString() };
  const authPath = join(state, 'authorization.json'); await writeFile(authPath, JSON.stringify(auth));
  const tls = dirname(process.env.KDL_M023_CERT_CONFIG);
  const env = { KDL_DEPLOYMENT_MODE: 'predeployment', KDL_DEPLOYMENT_ORIGIN: 'https://127.0.0.1:8443', KDL_DEPLOYMENT_PORT: '8443',
    KDL_DEPLOYMENT_CERT_FILE: join(tls, 'server.crt'), KDL_DEPLOYMENT_KEY_FILE: join(tls, 'server.key'), KDL_DEPLOYMENT_CA_FILE: join(tls, 'root.crt'),
    KDL_DEPLOYMENT_STATE_DIR: state, KDL_DEPLOYMENT_AUTH_FILE: authPath, KDL_DEPLOYMENT_BUILD_DIR: outputRoot,
    KDL_ASR_ENABLE: '1', KDL_ASR_PROVIDER: 'doubao', KDL_ASR_AUDIO_MODE: 'wav', KDL_DOUBAO_API_KEY: configuration.apiKey,
    KDL_ASR_CLIENT_TOKEN: configuration.clientToken, KDL_ASR_HOTWORDS_ENABLE: '0',
    KDL_ASR_FFMPEG: process.execPath, KDL_ASR_FFPROBE: process.execPath };
  assert.equal((await startDeployment(env, { check: true })).paidCalls, 0);
  assert.deepEqual(await readdir(state), ['authorization.json']);
  const cfg = deploymentConfiguration(env);
  await assert.rejects(loadDeploymentFiles({ ...cfg, hostname: 'wrong.invalid' }), /DEPLOYMENT_CERTIFICATE_INVALID/);
  await assert.rejects(loadDeploymentFiles(cfg, { now: Date.now() + 2 * 86400000 }), /DEPLOYMENT_CERTIFICATE_INVALID/);
  const allowance = openM014Authorization(authPath);
  allowance.allow(randomUUID(), { sourceSha256: 'a'.repeat(64), durationMs: 1000 });
  assert.equal(allowance.remaining(), 2);
  assert.throws(() => openM014Authorization(authPath), /EEXIST/);
  assert.equal((await readdir(join(state, 'dispatch'))).length, 1);
  assert.ok(!(await readFile(join(state, 'started.json'), 'utf8')).includes(configuration.apiKey));
});
