import https from 'node:https';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { rehearsalCertificate } from '../../scripts/m023-certificate.mjs';
import { createTeamServer } from '../../backend/m025-server.mjs';
import { changeMember, openMembers } from '../../backend/m025-members.mjs';
import { openOnlineClassroomStore } from '../../backend/m028-online-store.mjs';
import { openSharedMaterialStore } from '../../backend/m028-shared-store.mjs';
import { openInterviewStore } from '../../backend/m028-interview-store.mjs';
import { config } from '../m013/helpers.mjs';
import { ApiClient } from '../../frontend-pilot/src/api.ts';

export const digest = bytes => createHash('sha256').update(bytes).digest('hex');

// Actual loopback HTTPS and SQLite. Providers are disabled, not simulated successes.
export async function collectionFixture(t, { directory, accounts } = {}) {
  directory ??= mkdtempSync(join(tmpdir(), 'kdl-collection-fictional-'));
  accounts ??= Object.fromEntries(['admin', 'alice', 'bob', 'outsider'].map(id => [id, changeMember(directory, 'create', id)]));
  const certificate = await rehearsalCertificate();
  const clock = () => Date.parse('2026-10-14T01:00:00Z');
  const members = openMembers(directory);
  const online = openOnlineClassroomStore({ directory, members, now: clock });
  const shared = openSharedMaterialStore({ directory, onlineClassrooms: online, now: clock });
  const interviews = openInterviewStore({ directory, onlineClassrooms: online, now: clock });
  let runtime, stopped = false;
  const clients = new Map(), admissions = new Map();
  function nextAdmission(actor) {
    return new Promise(resolve => {
      const pending = admissions.get(actor) ?? []; pending.push(resolve); admissions.set(actor, pending);
    });
  }
  const serverMembers = { ...members, rate(actor) { members.rate(actor); admissions.get(actor)?.shift()?.(); } };
  async function start() {
    runtime = await createTeamServer({ certificate, members: serverMembers, onlineClassrooms: online,
      onlineMaterials: shared, onlineInterviews: interviews,
      assets: new Map([['/local-transcription.html', { bytes: Buffer.from('fictional'), type: 'text/html' }]]),
      manifest: { sha256: 'isolated-collection-test' }, configuration: { ...config(), ready: false },
      authorization: { enabled: false, expiresAt: '2020-01-01T00:00:00Z', remaining: () => 0 },
      dependencies: { transcribe: async () => { throw Error('NO_CLOUD_ALLOWED'); } } });
  }
  await start();
  async function stop() {
    if (stopped) return; stopped = true;
    await runtime.stop(); interviews.close(); shared.close(); online.close();
  }
  t.after(stop);
  function raw(actor, path, { method = 'GET', json, bytes, contentType, headers = {}, loseResponse = false } = {}) {
    bytes ??= json === undefined ? undefined : Buffer.from(JSON.stringify(json));
    contentType ??= json === undefined ? undefined : 'application/json';
    const client = clients.get(actor);
    return new Promise((resolve, reject) => {
      const request = https.request(runtime.origin + path, { method, ca: certificate.ca, servername: 'localhost', agent: false,
        headers: { origin: runtime.origin, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1',
          ...(client?.cookie ? { cookie: client.cookie } : {}), ...(method === 'GET' ? {} : { 'x-csrf-token': client?.api.csrf ?? '' }),
          ...(bytes ? { 'content-length': bytes.length, 'content-type': contentType } : {}), ...headers } }, response => {
        if (loseResponse) { request.destroy(Error('FICTIONAL_RESPONSE_LOST_AFTER_COMMIT')); return; }
        const parts = []; response.on('data', part => parts.push(part)); response.on('error', reject);
        response.on('end', () => {
          const body = Buffer.concat(parts); let value; try { value = JSON.parse(body.toString()); } catch {}
          resolve({ status: response.statusCode, headers: response.headers, bytes: body, value });
        });
      });
      request.on('error', reject); request.end(bytes);
    });
  }
  async function connect(actor) {
    const login = await raw(null, '/m025-connect', { method: 'POST', json: { token: accounts[actor].token } });
    if (login.status !== 200) throw Error('FICTIONAL_LOGIN_FAILED');
    const client = { cookie: login.headers['set-cookie'][0].split(';')[0], api: null };
    clients.set(actor, client);
    client.api = new ApiClient(async (path, init = {}) => {
      const response = await raw(actor, path, { method: init.method, bytes: init.body === undefined ? undefined : Buffer.from(init.body),
        contentType: init.headers?.['content-type'], headers: init.headers });
      return new Response(response.bytes, { status: response.status, headers: response.headers });
    });
    const session = await client.api.request('/api/online/session');
    client.api.csrf = session.csrfToken; return client.api;
  }
  async function command(actor, name, payload, extra = {}) {
    const api = clients.get(actor)?.api ?? await connect(actor);
    const state = await api.request('/api/online/workspace');
    return api.request('/api/online/commands', { body: { operationId: randomUUID(), expectedRevision: state.revision, command: name, payload, ...extra } });
  }
  async function seed() {
    online.initializeAdmin('admin');
    for (const actor of Object.keys(accounts)) await connect(actor);
    const roster = (await command('admin', 'saveRoster', { schoolName: '虚构学校', className: '虚构班级',
      students: [{ name: '虚构学生甲', number: 1 }, { name: '虚构学生乙', number: 2 }] })).result;
    const classroom = (await command('admin', 'createClass', { title: '虚构课堂', rosterId: roster.id,
      studentIds: roster.students.map(s => s.id), plannedStartAt: '2026-10-14T02:00:00Z', plannedEndAt: '2026-10-14T03:00:00Z',
      indicatorIds: ['U001'], visibility: 'public' })).result;
    for (const actor of ['admin', 'alice', 'bob']) await command(actor, 'joinClass', { classId: classroom.id });
    await command('alice', 'claimStudents', { classId: classroom.id, studentIds: [classroom.students[0].id] });
    await command('alice', 'observationAction', { classId: classroom.id, action: 'start', localSessionId: 'local-a' });
    return classroom;
  }
  async function source(classroom, captureId = 'capture-short') {
    await command('alice', 'beginCapture', { classId: classroom.id, captureId, deviceId: 'phone-a', studentIds: [classroom.students[0].id] });
    await command('alice', 'finishCapture', { classId: classroom.id, captureId, deviceId: 'phone-a' });
    const audio = Buffer.from('fictional-original-audio-with-immutable-bytes');
    const metadata = { classId: classroom.id, deviceId: 'phone-a', source: { localSessionId: 'local-a',
      draftId: 'draft-' + captureId, attemptId: 'attempt-' + captureId, finalizeId: 'finalize-' + captureId, sequence: 1,
      capturedAt: new Date(clock()).toISOString(), durationMs: 1500,
      audio: { sha256: digest(audio), byteLength: audio.length, mimeType: 'audio/webm;codecs=opus' } } };
    const registered = await raw('alice', '/api/online/materials/' + captureId + '/source', { method: 'PUT', json: metadata });
    if (registered.status !== 200) throw Error('FICTIONAL_SOURCE_FAILED');
    return { captureId, audio, metadata, type: metadata.source.audio.mimeType };
  }
  async function interview(classroom) {
    await command('alice', 'beginCapture', { classId: classroom.id, captureId: 'capture-interview', deviceId: 'phone-a', studentIds: [classroom.students[0].id] });
    const payload = { classId: classroom.id, interviewId: 'interview-a', captureId: 'capture-interview', deviceId: 'phone-a',
      localSessionId: 'local-a', segmentId: 'segment-a', startedAt: new Date(clock()).toISOString() };
    const send = (action, data, operationId = randomUUID()) => raw('alice', '/api/online/interviews',
      { method: 'POST', json: { schema: 'kdl.interview.v1', action, operationId, payload: { classId: classroom.id, interviewId: 'interview-a', ...data } } });
    const created = await send('create', payload, 'create-interview-once');
    if (created.status !== 200) throw Error('FICTIONAL_INTERVIEW_FAILED');
    const audio = Buffer.from('fictional-interview-original');
    const chunk = { id: 'chunk-a', interviewId: 'interview-a', segmentId: 'segment-a', sequence: 1, segmentSequence: 1,
      startMs: 0, endMs: 15000, capturedAt: new Date(clock()).toISOString(), mimeType: 'audio/webm;codecs=opus',
      byteLength: audio.length, sha256: digest(audio), durationMethod: 'capture_clock' };
    const registered = await send('registerChunk', { chunk });
    if (registered.status !== 200) throw Error('FICTIONAL_CHUNK_FAILED');
    return { audio, chunk, send, path: '/api/online/interviews/audio?classId=' + classroom.id + '&interviewId=interview-a&chunkId=chunk-a' };
  }
  function partialUpload(actor, path, bytes, contentType) {
    const admitted = nextAdmission(actor), client = clients.get(actor);
    const request = https.request(runtime.origin + path, { method: 'PUT', ca: certificate.ca, servername: 'localhost', agent: false,
      headers: { origin: runtime.origin, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1', cookie: client.cookie,
        'x-csrf-token': client.api.csrf, 'content-length': bytes.length, 'content-type': contentType } });
    const closed = new Promise(resolve => { request.on('error', () => {}); request.on('close', resolve); });
    request.write(bytes.subarray(0, Math.max(1, Math.floor(bytes.length / 2))));
    return { admitted, async abort() { request.destroy(); await closed; } };
  }
  return { directory, accounts, members, online, shared, interviews, clients, raw, command, connect, seed, source, interview, partialUpload, stop };
}
