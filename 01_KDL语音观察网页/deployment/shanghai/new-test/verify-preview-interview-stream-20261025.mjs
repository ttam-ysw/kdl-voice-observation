// Run only on the authorized preview host. Credentials stay in this process.
// New fictional classroom, original shared usage ledger, single synthetic ASR
// submission. An existing intent can only be inspected, never replayed here.
import assert from 'node:assert/strict';
import https from 'node:https';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { performance } from 'node:perf_hooks';
const [flag, wavArg, outArg] = process.argv.slice(2);
assert(flag === '--run-live' && process.platform === 'linux' && process.argv.length === 5);
const output = resolve(outArg), wavPath = resolve(wavArg);
assert(output.startsWith('/root/kdl-preview-stream-stage-20261025-01/'));
await mkdir(output, { mode: 0o700 });
const origin = 'https://preview.kdl-observe.cn';
const config = JSON.parse(await readFile('/etc/kdl-preview/config.json', 'utf8'));
const accounts = JSON.parse(await readFile('/etc/kdl-preview/accounts.private.json', 'utf8')).accounts;
const providerConfig = JSON.parse(await readFile('/etc/kdl-preview/iflytek.private.json', 'utf8'));
const schema = 'kdl.interview.stream.v1';
const { encodeAudioBlock, wavePcmBytes } = await import(pathToFileURL(join(config.apiRoot, 'contracts/interview-stream-contracts.js')).href);
const WebSocket = createRequire(import.meta.url)(join(config.apiRoot, 'backend/vendor/interview-ws.cjs'));
const wav = await readFile(wavPath), pcm = Buffer.from(wavePcmBytes(Uint8Array.from(wav).buffer));
const durationMs = pcm.length / 32;
assert(durationMs >= 10000 && durationMs <= 20000);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
function database(f) { const db = new DatabaseSync('/var/lib/kdl-preview/data/online-interviews.sqlite', { readOnly: true }); try { return f(db); } finally { db.close(); } }
const usage = () => database(db => JSON.parse(db.prepare('SELECT data FROM interview_speech_usage WHERE id=1').get()?.data ?? '{}'));
const oldInterviews = database(db => db.prepare('SELECT id,data FROM interviews').all().map(r => [r.id, sha(r.data)]));
const busyAuthors = database(db => db.prepare('SELECT author_id,data FROM interviews').all().filter(r => JSON.parse(r.data).state === 'recording').map(r => r.author_id));
const beforeUsage = usage();
assert(providerConfig.authorization.maxAudioMs - (beforeUsage.audioMs ?? 0) >= durationMs);
assert(Date.parse(providerConfig.authorization.expiresAt) > Date.now());
const intent = { schema: 'kdl.preview.stream.live-intent.v1', source: 'fictional-local-speech-synthesis',
  audioSha256: sha(wav), durationMs, startedAt: new Date().toISOString(), automaticRetry: false, requests: {},
  interviewId: 'deploy-interview-' + randomUUID(), segmentId: 'deploy-segment-' + randomUUID(),
  captureId: 'deploy-capture-' + randomUUID(), deviceId: 'deploy-device-' + randomUUID(), localSessionId: 'deploy-local-' + randomUUID() };
await writeFile(join(output, 'intent.private.json'), JSON.stringify(intent, null, 2), { flag: 'wx', mode: 0o600 });
const checks = [], messages = [], errors = [], latencies = [];
const report = { schema: 'kdl.preview.stream.live-result.v1', origin, durationMs, source: intent.source,
  automaticRetry: false, realDevice: false, certificateVerified: true, checks, errors, beforeUsage: { audioMs: beforeUsage.audioMs, voiceprintRequests: beforeUsage.voiceprintRequests } };
const check = (label, condition) => { assert(condition, label); checks.push(label); };
const save = async () => writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
async function persistIntent() { await writeFile(join(output, 'intent.private.json'), JSON.stringify(intent, null, 2) + '\n', { mode: 0o600 }); }
function request(client, path, body, csrf = true) {
  return new Promise((resolveRequest, reject) => {
    const bytes = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
    const req = https.request(origin + path, { method: bytes ? 'POST' : 'GET', agent: false,
      headers: { Origin: origin, Referer: origin + '/app/', 'Sec-Fetch-Site': 'same-origin', 'X-KDL-Request': '1',
        ...(client.cookie ? { Cookie: client.cookie } : {}), ...(csrf && client.csrf ? { 'X-CSRF-Token': client.csrf } : {}),
        ...(bytes ? { 'Content-Type': 'application/json', 'Content-Length': bytes.length } : {}) } }, response => {
      const chunks = []; response.on('data', b => chunks.push(b)); response.on('error', reject);
      response.on('end', () => { const data = Buffer.concat(chunks); let value; try { value = JSON.parse(data); } catch {}
        const cookie = response.headers['set-cookie']?.map(v => v.split(';')[0]).join('; '); if (cookie) client.cookie = cookie;
        resolveRequest({ status: response.statusCode, headers: response.headers, value, bytes: data }); });
    });
    req.setTimeout(20000, () => req.destroy(Error('HTTP_TIMEOUT'))); req.on('error', reject); req.end(bytes);
  });
}
async function api(client, path, body) { const r = await request(client, path, body); assert.equal(r.status, 200, path + ':' + r.status + ':' + (r.value?.code ?? r.value?.error?.code ?? '')); return r.value; }
async function mutation(client, name, path, body) {
  const operationId = intent.requests[name]?.body?.operationId ?? randomUUID();
  const payload = { ...body, operationId }; const prior = intent.requests[name];
  if (prior) assert.deepEqual(prior.body, payload);
  intent.requests[name] = { path, body: payload, state: 'pending' }; await persistIntent();
  const value = await api(client, path, payload); intent.requests[name].state = 'confirmed'; await persistIntent(); return value;
}
async function command(client, name, commandName, payload) {
  const workspace = await api(client, '/api/online/workspace');
  return (await mutation(client, name, '/api/online/commands', { command: commandName, payload, expectedRevision: workspace.revision })).result;
}
let observer, admin, socket, classroom, created = false, finished = false, startTime;
async function interview(name, action, payload = {}) {
  return mutation(observer, name, '/api/online/interviews', { schema: 'kdl.interview.v1', action,
    payload: { classId: classroom.id, interviewId: intent.interviewId, ...payload } });
}
const delay = ms => new Promise(r => setTimeout(r, ms));
async function ticket(csrf = true) {
  return request(observer, '/api/online/interviews/stream-ticket', { schema, classId: classroom.id, interviewId: intent.interviewId }, csrf);
}
function connect(token, capture = true) {
  return new Promise((resolveSocket, reject) => {
    const ws = new WebSocket(origin.replace('https:', 'wss:') + '/api/online/interviews/stream', [schema, token],
      { headers: { Origin: origin, Cookie: observer.cookie }, handshakeTimeout: 10000 });
    ws.on('error', () => {});
    if (capture) ws.on('message', bytes => { const value = JSON.parse(String(bytes)); messages.push(value);
      if (value.type === 'error') errors.push(value.code);
      if (value.type === 'transcript.partial' && !report.firstPartialMs) report.firstPartialMs = Math.round(performance.now() - startTime);
      if (value.type === 'transcript.final' && !report.firstFinalMs) report.firstFinalMs = Math.round(performance.now() - startTime);
    });
    ws.once('open', () => resolveSocket(ws)); ws.once('error', reject);
  });
}
async function exchange(ws, value, predicate) {
  return new Promise((resolveReply, reject) => {
    const cleanup = () => { clearTimeout(timer); ws.off('message', onMessage); };
    const timer = setTimeout(() => { cleanup(); reject(Error('WSS_REPLY_TIMEOUT')); }, 12000);
    const onMessage = bytes => { const value = JSON.parse(String(bytes)); if (predicate(value)) { cleanup(); resolveReply(value); } };
    ws.on('message', onMessage); ws.send(value instanceof ArrayBuffer ? value : JSON.stringify(value));
  });
}
try {
  const sessions = {};
  for (const role of ['admin', 'android', 'iphone']) {
    const client = {}; await api(client, '/api/auth/login', { username: accounts[role].username, password: accounts[role].password });
    const current = await api(client, '/api/online/session'); client.csrf = current.csrfToken; client.id = current.member.id; sessions[role] = client;
    check(role + ' existing login', current.member.role === (role === 'admin' ? 'admin' : 'observer'));
    check(role + ' existing TGMD readable', (await api(client, '/api/tgmd/workspace')).protocol === 'kdl.tgmd.v1');
  }
  admin = sessions.admin; observer = [sessions.android, sessions.iphone, admin].find(s => !busyAuthors.includes(s.id)); assert(observer);
  check('health', (await request(observer, '/healthz')).status === 200);
  const suffix = intent.interviewId.slice(-8);
  const roster = await command(admin, 'roster', 'saveRoster', { schoolName: '虚构部署验证学校', className: '持续访谈验证班-' + suffix, students: [{ name: '验证学生甲', number: 1 }] });
  classroom = await command(admin, 'classroom', 'createClass', { title: '持续访谈部署验证（合成语音）-' + suffix, rosterId: roster.id,
    studentIds: roster.students.map(s => s.id), plannedStartAt: new Date(Date.now() - 60000).toISOString(),
    plannedEndAt: new Date(Date.now() + 3600000).toISOString(), indicatorIds: ['U001'], visibility: 'public' });
  intent.classId = classroom.id; intent.actor = observer.id; await persistIntent();
  await command(observer, 'join', 'joinClass', { classId: classroom.id });
  await command(observer, 'claim', 'claimStudents', { classId: classroom.id, studentIds: roster.students.map(s => s.id) });
  await command(observer, 'start', 'observationAction', { classId: classroom.id, action: 'start', localSessionId: intent.localSessionId });
  await command(observer, 'capture', 'beginCapture', { classId: classroom.id, deviceId: intent.deviceId, captureId: intent.captureId, studentIds: roster.students.map(s => s.id) });
  await interview('create', 'create', { deviceId: intent.deviceId, localSessionId: intent.localSessionId, captureId: intent.captureId,
    segmentId: intent.segmentId, startedAt: new Date().toISOString() }); created = true;
  check('CSRF required for ticket', (await ticket(false)).status === 403);
  const issued = await ticket(); check('authenticated stream ticket', issued.status === 200 && issued.value.schema === schema);
  socket = await connect(issued.value.ticket); check('public TLS WebSocket upgrade', socket.protocol === schema);
  await assert.rejects(connect(issued.value.ticket, false)); checks.push('single-use ticket rejects replay');
  const hello = await exchange(socket, { type: 'hello', schema }, e => e.type === 'state'); check('real provider available', hello.state.available === true);
  const blocks = [];
  for (let offset = 0; offset < pcm.length; offset += 6400) {
    const bytes = pcm.subarray(offset, Math.min(offset + 6400, pcm.length)), sequence = blocks.length + 1;
    blocks.push({ id: 'deploy-block-' + sequence, interviewId: intent.interviewId, segmentId: intent.segmentId,
      sequence, segmentSequence: sequence, startSample: offset / 2, sampleCount: bytes.length / 2, format: 'pcm16-stream-v1',
      capturedAt: new Date().toISOString(), sha256: sha(bytes), pcm: Uint8Array.from(bytes).buffer });
  }
  startTime = performance.now(); intent.cloudSubmissionStartedAt = new Date().toISOString(); await persistIntent();
  for (const block of blocks) {
    await delay(Math.max(0, startTime + block.startSample / 16 - performance.now()));
    const sent = performance.now(), ack = await exchange(socket, encodeAudioBlock(block), e => e.type === 'audio.persisted' && e.receipts.some(r => r.sequence === block.sequence));
    assert.equal(ack.receipts[0].sha256, block.sha256); latencies.push(Math.round(performance.now() - sent));
    socket.send(JSON.stringify({ type: 'live', segmentId: intent.segmentId, headSequence: block.sequence }));
  }
  check('every original PCM block durably acknowledged', latencies.length === blocks.length);
  const seal = { segmentId: intent.segmentId, firstSequence: 1, lastSequence: blocks.length, startSample: 0, endSample: pcm.length / 2,
    reason: 'stop', endedAt: new Date().toISOString() };
  check('tail seal complete', (await exchange(socket, { type: 'seal', seal }, e => e.type === 'seal.ack')).complete === true);
  await interview('complete', 'setState', { state: 'completed', at: seal.endedAt, lastSequence: blocks.length });
  await command(observer, 'finish', 'finishCapture', { classId: classroom.id, deviceId: intent.deviceId, captureId: intent.captureId }); finished = true;
  const query = '?classId=' + classroom.id + '&interviewId=' + intent.interviewId;
  let state;
  for (let i = 0; i < 45; i++) {
    state = await api(observer, '/api/online/interviews/stream-state' + query);
    if (state.connection !== 'connected' && state.pendingSamples === 0) break;
    await delay(1000);
  }
  report.connection = state.connection; report.pendingSamples = state.pendingSamples; report.unknownSamples = state.unknownSamples;
  report.finalEvents = state.events.filter(e => e.kind === 'transcript.final').length;
  report.partialEvents = messages.filter(e => e.type === 'transcript.partial').length;
  report.blocks = blocks.length; report.samples = pcm.length / 2;
  const exported = await request(observer, '/api/online/interviews/stream-audio' + query + '&segmentId=' + intent.segmentId + '&startSample=0&endSample=' + pcm.length / 2);
  check('exported WAV equals canonical source PCM including tail', exported.status === 200 && exported.bytes.subarray(44).equals(pcm));
  socket.terminate(); socket = await connect((await ticket()).value.ticket);
  const resumed = await exchange(socket, { type: 'resume', schema, cursor: 0 }, e => e.type === 'state');
  check('reconnect replays identical saved event IDs', JSON.stringify(resumed.state.events.map(e => e.id)) === JSON.stringify(state.events.map(e => e.id)));
  await exchange(socket, encodeAudioBlock(blocks[0]), e => e.type === 'audio.persisted');
  const afterDuplicate = await api(observer, '/api/online/interviews/stream-state' + query);
  check('duplicate upload does not duplicate audio', afterDuplicate.receipts.length === blocks.length);
  check('original interview records remain unchanged', database(db => oldInterviews.every(([id, hash]) => sha(db.prepare('SELECT data FROM interviews WHERE id=?').get(id).data) === hash)));
  const counted = usage(); report.afterUsage = { audioMs: counted.audioMs, voiceprintRequests: counted.voiceprintRequests }; report.audioUsageDeltaMs = report.afterUsage.audioMs - (beforeUsage.audioMs ?? 0);
  report.voiceprintRequestDelta = report.afterUsage.voiceprintRequests - (beforeUsage.voiceprintRequests ?? 0);
  check('same usage ledger increased within this single source duration', report.audioUsageDeltaMs > 0 && report.audioUsageDeltaMs <= durationMs + 1);
  report.ackMedianMs = latencies.slice().sort((a,b)=>a-b)[Math.floor(latencies.length / 2)]; report.ackMaximumMs = Math.max(...latencies);
  check('real interim subtitles received', report.partialEvents > 0);
  check('real final transcript durably saved', report.finalEvents > 0);
  check('no uncertain or pending audio range', state.pendingSamples === 0 && state.unknownSamples === 0);
  check('no gateway message errors', errors.length === 0);
  report.ok = true;
} catch (error) {
  report.ok = false; report.failure = String(error?.message ?? 'VERIFICATION_FAILED').slice(0,300); process.exitCode = 1;
} finally {
  if (created && !finished) {
    try { await interview('interrupt-after-check-failure', 'setState', { state: 'interrupted', at: new Date().toISOString() }); }
    catch { errors.push('FIXTURE_INTERRUPT_UNCONFIRMED'); }
    try { await command(observer, 'finish-after-check-failure', 'finishCapture', { classId: classroom.id, deviceId: intent.deviceId, captureId: intent.captureId }); }
    catch { errors.push('FIXTURE_CAPTURE_RELEASE_UNCONFIRMED'); }
  }
  socket?.terminate(); report.finishedAt = new Date().toISOString(); await save();
  console.log(JSON.stringify(report));
}
