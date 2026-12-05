import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:https';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { rehearsalCertificate } from '../../scripts/m023-certificate.mjs';
import { m021LocalAssets } from '../../scripts/m021-local.mjs';
import { asrConfiguration } from '../../config/asr.mjs';
import { createDeploymentServer } from '../../backend/deployment-server.mjs';
import { openM024Authorization } from '../../backend/m024-authorization.mjs';

const certificate = await rehearsalCertificate(), bundle = await m021LocalAssets();
function call(runtime, path, body, cookie) {
  const bytes = body === undefined ? null : Buffer.from(JSON.stringify(body));
  return new Promise((done, reject) => {
    const req = request(runtime.origin + path, { method: bytes ? 'POST' : 'GET', ca: certificate.ca, servername: 'localhost', agent: false,
      headers: { origin: runtime.origin, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1', ...(cookie ? { cookie } : {}),
        ...(bytes ? { 'content-type': 'application/json', 'content-length': bytes.length } : {}) } }, res => {
      const chunks = []; res.on('data', b => chunks.push(b)); res.on('end', () => done({ status: res.statusCode, headers: res.headers,
        value: JSON.parse(Buffer.concat(chunks).toString()) }));
    }); req.on('error', reject); req.end(bytes);
  });
}
for (const unlimited of [false, true]) test(`persistent pairing survives service restart without renewing expiry or quota (unlimited=${unlimited})`, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'm024-restart-')), issued = new Date(Date.now() - 5000).toISOString(), expiresAt = new Date(Date.now() + 86400000).toISOString();
  await writeFile(join(dir, 'authorization.json'), JSON.stringify({ version: 'kdl.m024.authorization.v1', batchId: randomUUID(),
    authorized: true, scope: 'fictional-deployment-validation', maxCalls: unlimited ? null : 2, unlimited, maxDurationMs: 25000, issuedAt: issued, expiresAt }));
  const persistentPairing = { token: randomBytes(32).toString('base64url'), cookie: randomBytes(32).toString('base64url'), expiresAt };
  const config = { ...asrConfiguration({}), ready: true, enabled: true, code: null, apiKey: 'PUBLIC_FAKE_KEY_FOR_M024_ONLY', clientToken: 'PUBLIC_FAKE_CLIENT_FOR_M024_ONLY' };
  const start = port => createDeploymentServer({ certificate, ...bundle, port, persistentPairing, configuration: config,
    authorization: openM024Authorization(dir), dependencies: { transcribe: async () => { throw Error('NO_CLOUD_CALLS'); } } });
  let runtime = await start(0);
  try {
    const firstPort = runtime.server.address().port;
    const pair = await call(runtime, '/m014-phone-connect', { token: persistentPairing.token });
    assert.equal(pair.status, 200); const cookie = pair.headers['set-cookie'][0].split(';')[0];
    const classroom = { sessionId: 'fictional-existing-before-restart', createdAt: new Date().toISOString() };
    const connected = await call(runtime, '/api/m014/connect', classroom, cookie);
    assert.equal(connected.value.ready, true);
    openM024Authorization(dir).allow(randomUUID(), { sourceSha256: 'a'.repeat(64), durationMs: 1000 });
    const firstUrl = runtime.pairingUrl; await runtime.stop(); runtime = await start(firstPort);
    assert.equal(runtime.pairingUrl, firstUrl); assert.equal(runtime.expiresAt, expiresAt);
    const restored = await call(runtime, '/api/m014/connect', classroom, cookie);
    assert.equal(restored.value.ready, true); assert.equal(restored.value.remainingCalls, unlimited ? null : 1);
    assert.equal((await call(runtime, '/api/m014/connect', classroom)).status, 401);
    assert.equal((await call(runtime, '/m014-phone-connect', { token: 'incorrect' })).status, 401);
  } finally { await runtime.stop(); }
});
