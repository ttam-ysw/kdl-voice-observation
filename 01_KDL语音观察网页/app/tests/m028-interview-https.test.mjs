import test from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { appRoot } from '../scripts/files.mjs';
import { createTeamServer } from '../backend/m025-server.mjs';
import { openMembers, changeMember } from '../backend/m025-members.mjs';
import { rehearsalCertificate } from '../scripts/m023-certificate.mjs';
import { config } from './m013/helpers.mjs';

test('real HTTPS routes preserve membership, CSRF, raw audio ranges and disabled-provider isolation', async () => {
  const configPath = process.env.KDL_M023_CERT_CONFIG ?? (process.platform === 'win32' ? JSON.parse(execFileSync('pwsh.exe',
    ['-NoProfile', '-File', join(appRoot, 'scripts/prepare-m023-certificate.ps1')], { encoding: 'utf8', windowsHide: true, timeout: 30000 }).trim()).configPath : undefined);
  const certificate = await rehearsalCertificate(configPath), directory = await mkdtemp(join(tmpdir(), 'm028-interview-https-'));
  const member = changeMember(directory, 'create', 'fictional-interviewer'), members = openMembers(directory), calls = [];
  const onlineClassrooms = { profile: actor => ({ id: actor, role: 'observer' }) };
  const interviews = { list(actor, classId) { calls.push(['list', actor, classId]); return { schema: 'kdl.interview.v1', interviews: [] }; },
    execute(actor, input) { calls.push(['execute', actor, input]); return { schema: 'kdl.interview.v1', interview: { id: 'interview-a' } }; },
    audio(actor, classId, interviewId, chunkId) { calls.push(['audio', actor, classId, interviewId, chunkId]);
      return { bytes: Buffer.from('0123456789'), mimeType: 'audio/webm', sha256: 'a'.repeat(64) }; } };
  const runtime = await createTeamServer({ certificate, members, onlineClassrooms, onlineInterviews: interviews,
    assets: new Map([['/local-transcription.html', { bytes: Buffer.from('fictional'), type: 'text/html' }]]), manifest: { sha256: 'test' },
    configuration: { ...config(), ready: false }, authorization: { enabled: false, expiresAt: new Date(Date.now() - 1000).toISOString(), remaining: () => 0 },
    dependencies: { transcribe: async () => { throw Error('NO_CLOUD_ALLOWED'); } } });
  function call(path, { body, cookie, csrf, range, origin = runtime.origin } = {}) {
    const bytes = body ? Buffer.from(JSON.stringify(body)) : undefined;
    return new Promise((done, reject) => {
      const req = https.request(runtime.origin + path, { method: bytes ? 'POST' : 'GET', ca: certificate.ca, servername: 'localhost', agent: false,
        headers: { origin, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1', ...(cookie ? { cookie } : {}),
          ...(csrf ? { 'x-csrf-token': csrf } : {}), ...(range ? { range } : {}),
          ...(bytes ? { 'content-type': 'application/json', 'content-length': bytes.length } : {}) } }, res => {
        const parts = []; res.on('data', part => parts.push(part)); res.on('end', () => {
          const text = Buffer.concat(parts).toString(); let value; try { value = JSON.parse(text); } catch {}
          done({ status: res.statusCode, headers: res.headers, value, text });
        });
      }); req.on('error', reject); req.end(bytes);
    });
  }
  try {
    const listPath = '/api/online/interviews?classId=class-a';
    assert.equal((await call(listPath)).status, 401);
    const pair = await call('/m025-connect', { body: { token: member.token } }); assert.equal(pair.status, 200);
    const cookie = pair.headers['set-cookie'][0].split(';')[0];
    const session = await call('/api/online/session', { cookie }); assert.equal(session.status, 200); const csrf = session.value.csrfToken;
    assert.equal((await call(listPath, { cookie })).status, 200);
    const body = { schema: 'kdl.interview.v1', action: 'create', operationId: 'test-op', payload: { classId: 'class-a' } };
    assert.equal((await call('/api/online/interviews', { cookie, body })).status, 403);
    assert.equal((await call('/api/online/interviews', { cookie, csrf, body })).status, 200);
    assert.equal(calls.find(item => item[0] === 'execute')[1], member.id);
    assert.equal((await call(listPath, { cookie, origin: 'https://other.invalid' })).status, 403);
    const audio = await call('/api/online/interviews/audio?classId=class-a&interviewId=interview-a&chunkId=chunk-a', { cookie, range: 'bytes=3-6' });
    assert.equal(audio.status, 206); assert.equal(audio.text, '3456'); assert.equal(audio.headers['content-range'], 'bytes 3-6/10');
    changeMember(directory, 'revoke', member.id);
    assert.equal((await call(listPath, { cookie })).status, 401);
  } finally { await runtime.stop(); }
});
