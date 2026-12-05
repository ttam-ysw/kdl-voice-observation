import test from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createTeamServer } from '../backend/m025-server.mjs';
import { openMembers, changeMember } from '../backend/m025-members.mjs';
import { rehearsalCertificate } from '../scripts/m023-certificate.mjs';
import { appRoot } from '../scripts/files.mjs';
import { config } from './m013/helpers.mjs';
import { loadClassroomNitro } from '../backend/nitro/load-classroom-nitro.mjs';

let certificate;
async function cert() {
  if (!certificate) {
    const path = process.env.KDL_M023_CERT_CONFIG ?? JSON.parse(execFileSync('pwsh.exe', ['-NoProfile', '-File', join(appRoot, 'scripts/prepare-m023-certificate.ps1')],
      { encoding: 'utf8', windowsHide: true, timeout: 30000 }).trim()).configPath;
    certificate = await rehearsalCertificate(path);
  }
  return certificate;
}
for (const nitro of [false, true]) test(`speech operations retain authenticated HTTPS boundary and await async ${nitro ? 'Nitro' : 'Node'} service`, async () => {
  const certificate = await cert(), directory = await mkdtemp(join(tmpdir(), 'kdl-speech-route-'));
  const member = changeMember(directory, 'create', 'fictional-speaker'), members = openMembers(directory), calls = [];
  const speech = async (actor, input) => {
    await new Promise(resolve => setTimeout(resolve, input.action === 'finish' ? 11000 : 8)); calls.push({ actor, input });
    return { schema: 'kdl.interview.speech.v1', available: false, voiceprintAvailable: false, notice: 'fictional-disabled-provider' };
  };
  const runtime = await createTeamServer({ certificate, members,
    onlineClassrooms: { profile: actor => ({ id: actor, role: 'observer' }) }, onlineInterviews: { speech },
    ...(nitro ? { classroomNitro: await loadClassroomNitro() } : {}),
    assets: new Map([['/local-transcription.html', { bytes: Buffer.from('fictional'), type: 'text/html' }]]), manifest: { sha256: 'fictional' },
    configuration: { ...config(), ready: false }, authorization: { enabled: false, expiresAt: '2020-01-01T00:00:00Z', remaining: () => 0 },
    dependencies: { transcribe: async () => { throw Error('NO_PROVIDER_CALL'); } } });
  async function call(path, { body, cookie, csrf, origin = runtime.origin, type = 'application/json' } = {}) {
    const bytes = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
    return new Promise((resolve, reject) => {
      const req = https.request(runtime.origin + path, { method: bytes ? 'POST' : 'GET', ca: certificate.ca, servername: 'localhost', agent: false,
        headers: { origin, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1', ...(cookie ? { cookie } : {}), ...(csrf ? { 'x-csrf-token': csrf } : {}),
          ...(bytes ? { 'content-type': type, 'content-length': bytes.length } : {}) } }, res => {
        const chunks = []; res.on('data', chunk => chunks.push(chunk)); res.on('error', reject);
        res.on('end', () => { let value; try { value = JSON.parse(Buffer.concat(chunks)); } catch {} resolve({ status: res.statusCode, headers: res.headers, value }); });
      }); req.on('error', reject); req.end(bytes);
    });
  }
  const path = '/api/online/interviews/speech', body = { action: 'status', classId: 'fictional-class', interviewId: 'fictional-interview', operationId: 'read-original' };
  try {
    assert.equal((await call(path, { body })).status, 401);
    const paired = await call('/m025-connect', { body: { token: member.token } }); assert.equal(paired.status, 200);
    const cookie = paired.headers['set-cookie'][0].split(';')[0], session = await call('/api/online/session', { cookie }), csrf = session.value.csrfToken;
    assert.equal((await call(path, { cookie, body })).status, 403);
    assert.equal((await call(path, { cookie, csrf, body, origin: 'https://foreign.invalid' })).status, 403);
    assert.equal((await call(path, { cookie, csrf, body, type: 'text/plain' })).status, 403);
    assert.equal(calls.length, 0);
    const response = await call(path, { cookie, csrf, body });
    assert.equal(response.status, 200); assert.equal(response.value.schema, 'kdl.interview.speech.v1');
    assert.equal(response.value.notice, 'fictional-disabled-provider'); assert.equal(response.value.available, false);
    assert.deepEqual(calls, [{ actor: member.id, input: body }]);
    // A real PCM upload/handshake may outlast the ordinary 10-second socket
    // timeout. The admitted request must return its original durable receipt.
    const settled = await call(path, { cookie, csrf, body: { ...body, action: 'finish', operationId: 'slow-original' } });
    assert.equal(settled.status, 200);
    assert.equal(settled.value.notice, 'fictional-disabled-provider');
    assert.equal(calls.filter(call => call.input.operationId === 'slow-original').length, 1);
    assert.equal((await call(path, { cookie })).status, 404);
    changeMember(directory, 'revoke', member.id);
    assert.equal((await call(path, { cookie, csrf, body })).status, 401); assert.equal(calls.length, 2);
  } finally { await runtime.stop(); }
});
