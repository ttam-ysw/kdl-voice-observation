// Optional local integration: set the analysis checkout, pinned Python runtime,
// dependency directory and rehearsal certificate. Uses fictional text only.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { rehearsalCertificate } from '../../scripts/m023-certificate.mjs';
import { createTeamServer } from '../../backend/m025-server.mjs';
import { changeMember, openMembers } from '../../backend/m025-members.mjs';
import { canonical } from '../../data/value.mjs';
import { config } from '../m013/helpers.mjs';

const enabled = ['KDL_FUSION_ANALYSIS_ROOT', 'KDL_FUSION_TEST_PYTHON', 'KDL_FUSION_TEST_DEPS',
  'KDL_M023_CERT_CONFIG'].every(name => process.env[name]);
const certificate = enabled ? await rehearsalCertificate() : null;
const hash = value => createHash('sha256').update(value).digest('hex');

async function freePort() {
  const server = http.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function ready(port, child) {
  for (let attempt = 0; attempt < 80; attempt++) {
    if (child.exitCode !== null) throw Error(`ANALYSIS_EXITED_${child.exitCode}`);
    try {
      const response = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(200) });
      if (response.ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw Error('ANALYSIS_NOT_READY');
}

function call(runtime, target, { method = 'GET', body, cookie, csrf } = {}) {
  const bytes = body === undefined ? null : Buffer.from(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const request = https.request(runtime.origin + target, { method, ca: certificate.ca, servername: 'localhost', agent: false,
      headers: { origin: runtime.origin, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1',
        ...(cookie ? { cookie } : {}), ...(csrf ? { 'x-csrf-token': csrf } : {}),
        ...(bytes ? { 'content-type': 'application/json', 'content-length': bytes.length } : {}) } }, response => {
      const parts = [];
      response.on('data', part => parts.push(part));
      response.on('end', () => {
        const raw = Buffer.concat(parts).toString();
        let value; try { value = JSON.parse(raw); } catch {}
        resolve({ status: response.statusCode, value, raw, headers: response.headers });
      });
    });
    request.on('error', reject);
    request.end(bytes);
  });
}

function eventFor(binding, revision, { text = '虚构蓝07传球后继续跑动。', revoked = false,
  recordId = 'record-1' } = {}) {
  const original = recordId === 'record-1' ? '虚构蓝07传球后继续跑动。' : text;
  const event = { protocol: 'kdl.fusion.v1', class_id: binding.classId,
    local_session_id: binding.localSessionId, record_id: recordId, source_revision: revision,
    revision_ids: Array.from({ length: revision - 1 }, (_, index) => `revision-${index + 1}`),
    capture_order: 1, captured_at: '2026-09-28T08:00:00Z', source_kind: 'manual',
    effective_text: text, text_sha256: hash(text), original_text_sha256: hash(original), revoked,
    context_version: binding.contextVersion, rule_hash: binding.ruleHash, data_class: 'fictional' };
  event.event_id = 'fe-' + hash(canonical(event));
  return event;
}

test('HTTPS gateway and FastAPI share one signed fictional classroom with durable revisions',
  { skip: !enabled }, async () => {
    const root = await mkdtemp(join(tmpdir(), 'kdl-m027-cross-service-'));
    const key = randomBytes(32), keyPath = join(root, 'gateway.key');
    await writeFile(keyPath, key.toString('hex') + '\n');
    const analysisPort = await freePort();
    const python = spawn(process.env.KDL_FUSION_TEST_PYTHON,
      ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(analysisPort), '--no-access-log'],
      { cwd: process.env.KDL_FUSION_ANALYSIS_ROOT, windowsHide: true,
        env: { ...process.env, PYTHONPATH: process.env.KDL_FUSION_TEST_DEPS,
          KDL_DATA_DIR: join(root, 'data'), KDL_FUSION_GATEWAY_KEY_FILE: keyPath,
          KDL_PUBLIC_URL: `http://127.0.0.1:${analysisPort}` }, stdio: 'ignore' });
    let runtime;
    try {
      await ready(analysisPort, python);
      const member = changeMember(root, 'create', 'teacher-1');
      runtime = await createTeamServer({ certificate,
        assets: new Map([['/local-transcription.html', { bytes: Buffer.from('local'), type: 'text/html' }]]),
        manifest: { sha256: 'test' }, configuration: { ...config(), ready: true },
        authorization: { enabled: true, expiresAt: new Date(Date.now() - 1000).toISOString(),
          remaining: () => 0, allow() {} }, members: openMembers(root),
        fusionBackend: { host: '127.0.0.1', port: analysisPort, key } });
      const paired = await call(runtime, '/m025-connect', { method: 'POST', body: { token: member.token } });
      assert.equal(paired.status, 200, paired.raw);
      const cookie = paired.headers['set-cookie'][0].split(';')[0];
      const session = await call(runtime, '/api/fusion/session', { cookie });
      assert.equal(session.status, 200, session.raw);
      const csrf = session.value.csrfToken;
      const configResponse = await call(runtime, '/api/fusion/config', { cookie });
      assert.equal(configResponse.status, 200, configResponse.raw);
      assert.equal(configResponse.value.modelRoute, 'disabled');
      const questions = JSON.parse(await readFile(join(process.env.KDL_FUSION_ANALYSIS_ROOT,
        'assets', 'fusion', 'u031-questions-v1.json'), 'utf8'));
      const ruleHash = hash(canonical(questions));
      assert.equal(configResponse.value.supportedIndicators.length, 35);
      assert.ok(configResponse.value.supportedRuleHashes.includes(ruleHash));
      const created = await call(runtime, '/api/fusion/classes', { method: 'POST', cookie, csrf,
        body: { protocol: 'kdl.fusion.v1', localSessionId: 'fictional-class-1',
          context: { subject_ids: ['blue-07'], boundary_status: 'clear' }, ruleHash } });
      assert.equal(created.status, 200, created.raw);
      const binding = created.value;
      const target = `/api/fusion/classes/${binding.classId}/record-events`;
      const original = eventFor(binding, 1), edit = eventFor(binding, 2, { text: '虚构蓝07传球后回防。' });
      const revoke = eventFor(binding, 3, { text: edit.effective_text, revoked: true });
      for (const event of [original, edit, revoke, revoke]) {
        const response = await call(runtime, target, { method: 'POST', cookie, csrf,
          body: { protocol: 'kdl.fusion.v1', events: [event] } });
        assert.equal(response.status, 200, response.raw);
        assert.deepEqual(response.value.receipts, [{ event_id: event.event_id, accepted: true }]);
      }
      const changes = await call(runtime, `/api/fusion/classes/${binding.classId}/changes?after=0&limit=100`, { cookie });
      assert.equal(changes.status, 200, changes.raw);
      assert.deepEqual(changes.value.changes.map(change => change.analysis_state),
        ['awaiting_model_route', 'awaiting_model_route', 'revoked']);
      const record = await call(runtime, `/api/fusion/classes/${binding.classId}/records/record-1`, { cookie });
      assert.equal(record.status, 200, record.raw);
      assert.equal(record.value.event_id, revoke.event_id);
      assert.deepEqual(record.value.judgments, []);
      const observer = changeMember(root, 'create', 'observer-1');
      const pairedObserver = await call(runtime, '/m025-connect', { method: 'POST', body: { token: observer.token } });
      const observerCookie = pairedObserver.headers['set-cookie'][0].split(';')[0];
      const observerSession = await call(runtime, '/api/fusion/session', { cookie: observerCookie });
      assert.equal(observerSession.value.memberId, 'observer-1');
      const observerCsrf = observerSession.value.csrfToken;
      const grant = await call(runtime, `/api/fusion/classes/${binding.classId}/observers`, {
        method: 'POST', cookie, csrf, body: { protocol: 'kdl.fusion.v1', memberId: 'observer-1' } });
      assert.equal(grant.status, 200, grant.raw);
      const observerBinding = { ...binding, localSessionId: 'observer-local-1' };
      const observerEvent = eventFor(observerBinding, 1, { recordId: 'observer-record-1',
        text: '虚构蓝07继续参与比赛。' });
      const beforeJoin = await call(runtime, target, { method: 'POST', cookie: observerCookie,
        csrf: observerCsrf, body: { protocol: 'kdl.fusion.v1', events: [observerEvent] } });
      assert.equal(beforeJoin.status, 403, beforeJoin.raw);
      const joined = await call(runtime, `/api/fusion/classes/${binding.classId}/join`, {
        method: 'POST', cookie: observerCookie, csrf: observerCsrf,
        body: { protocol: 'kdl.fusion.v1', localSessionId: observerBinding.localSessionId,
          subjectId: 'blue-07' } });
      assert.equal(joined.status, 200, joined.raw);
      assert.equal(joined.value.role, 'observer');
      const observerPosted = await call(runtime, target, { method: 'POST', cookie: observerCookie,
        csrf: observerCsrf, body: { protocol: 'kdl.fusion.v1', events: [observerEvent] } });
      assert.equal(observerPosted.status, 200, observerPosted.raw);
      assert.equal((await call(runtime, `/api/fusion/classes/${binding.classId}`,
        { cookie: observerCookie })).value.role, 'observer');
      assert.equal((await call(runtime, `/api/fusion/classes/${binding.classId}/records/observer-record-1`,
        { cookie })).status, 200);
      assert.equal((await call(runtime, `/api/fusion/classes/${binding.classId}/sources`,
        { cookie: observerCookie })).status, 403);
      const sources = await call(runtime, `/api/fusion/classes/${binding.classId}/sources`, { cookie });
      assert.equal(sources.status, 200, sources.raw);
      assert.equal(sources.value.sources.length, 2);
      const closed = await call(runtime, `/api/fusion/classes/${binding.classId}/close`, { method: 'POST', cookie, csrf,
        body: { protocol: 'kdl.fusion.v1', expectedSources: sources.value.sources.map(item => ({
          recordId: item.recordId, eventId: item.eventId, sourceRevision: item.sourceRevision })) } });
      assert.equal(closed.status, 200, closed.raw);
      assert.equal(closed.value.analysisPending, 1);
      const afterClose = await call(runtime, target, { method: 'POST', cookie, csrf,
        body: { protocol: 'kdl.fusion.v1', events: [original] } });
      assert.equal(afterClose.status, 409);
      const other = changeMember(root, 'create', 'teacher-3');
      const pairedOther = await call(runtime, '/m025-connect', { method: 'POST', body: { token: other.token } });
      const otherCookie = pairedOther.headers['set-cookie'][0].split(';')[0];
      assert.equal((await call(runtime, `/api/fusion/classes/${binding.classId}/changes`, { cookie: otherCookie })).status, 404);
      assert.equal((await call(runtime, `/api/fusion/classes/${binding.classId}/records/record-1`, { cookie: otherCookie })).status, 404);
    } finally {
      if (runtime) await runtime.stop();
      await new Promise(resolve => {
        if (python.exitCode !== null) resolve();
        else { python.once('exit', resolve); python.kill(); }
      });
      const absolute = resolve(root), temp = resolve(tmpdir()) + sep;
      if (absolute.startsWith(temp) && absolute.includes('kdl-m027-cross-service-'))
        await rm(absolute, { recursive: true, force: true });
    }
  });
