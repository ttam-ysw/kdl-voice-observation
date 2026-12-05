import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';

const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const settled = frame => frame.waitForFunction(() => document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity)
  .every(animation => animation.playState !== 'running'));

function installLeaseProbe() {
  if (window.__nuxtLeaseCommandProbe) return;
  const nativeGum = navigator.mediaDevices.getUserMedia, nativeStart = MediaRecorder.prototype.start;
  const probe = { nativeGum, nativeStart, active: true, gumCalls: 0, recorders: [] };
  window.__nuxtLeaseCommandProbe = probe;
  navigator.mediaDevices.getUserMedia = function (...args) { if (probe.active) probe.gumCalls++; return Reflect.apply(nativeGum, this, args); };
  MediaRecorder.prototype.start = function (...args) {
    if (probe.active) {
      const row = { recorder: this, startedAt: performance.now(), stoppedAt: null, chunks: [] }; probe.recorders.push(row);
      this.addEventListener('dataavailable', event => { if (event.data?.size) row.chunks.push(event.data); });
      this.addEventListener('stop', () => { row.stoppedAt = performance.now(); }, { once: true });
    }
    return Reflect.apply(nativeStart, this, args);
  };
}

/** Only fresh readonly transactions. Missing databases are never created and
 * no UI store, journal API or source writer is invoked by this probe. */
async function readLeaseSource({ actorId, classId, sessionId }) {
  const known = await indexedDB.databases();
  async function rows(name, tables) {
    const schema = known.find(item => item.name === name); if (!schema) return {};
    const db = await new Promise((resolve, reject) => { const open = indexedDB.open(name, schema.version);
      open.onupgradeneeded = () => open.transaction.abort(); open.onerror = () => reject(open.error); open.onsuccess = () => resolve(open.result); });
    try { return await new Promise((resolve, reject) => { const tx = db.transaction(tables, 'readonly'), output = {};
      for (const table of tables) { const request = tx.objectStore(table).getAll(); request.onsuccess = () => { output[table] = request.result; }; }
      tx.oncomplete = () => resolve(output); tx.onabort = () => reject(tx.error ?? Error('LEASE_READONLY_PROBE_ABORTED')); tx.onerror = () => {};
    }); } finally { db.close(); }
  }
  const commands = await rows('kdl-command-journal-v1', ['commands']), observation = await rows('kdl-observation-data-v1', ['sessions', 'bytes']);
  const envelope = observation.sessions?.find(row => row.sessionId === sessionId), snapshot = envelope?.snapshot;
  const hash = async bytes => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(value => value.toString(16).padStart(2, '0')).join('');
  const binary = await Promise.all((observation.bytes ?? []).filter(row => row.sessionId === sessionId).map(async row => ({ key: row.key, byteLength: row.bytes.byteLength,
    sha256: await hash(row.bytes), checksum: row.checksum?.value })));
  binary.sort((left, right) => left.key.localeCompare(right.key));
  return {
    commands: (commands.commands ?? []).filter(row => row.actorId === actorId && row.family === 'classroom' && row.classId === classId),
    source: snapshot ? { sessionId: envelope.sessionId, schemaVersion: snapshot.schemaVersion, records: snapshot.records,
      pending: snapshot.session.pendingCaptures, active: snapshot.session.activeCapture, assets: snapshot.audioAssets,
      binary } : null,
    lease: JSON.parse(localStorage.getItem('kdl-online-capture:' + classId + ':' + actorId) || 'null'),
  };
}

function connectionHandshake(row, sessionId) {
  return row.method === 'POST' && row.path === '/api/m014/connect' && row.body && !Array.isArray(row.body)
    && Object.keys(row.body).sort().join(',') === 'createdAt,sessionId' && row.body.sessionId === sessionId
    && typeof row.body.createdAt === 'string' && Number.isFinite(Date.parse(row.body.createdAt));
}

function paidWrite(row, sessionId) {
  if (['GET', 'HEAD'].includes(row.method)) return false;
  // connect only issues/reuses the session's page grant/nonce. Reservation and
  // provider submission remain separate jobs POST/audio PUT endpoints. Only
  // this exact protocol/body is exempt: recover and unknown m014 writes still
  // fail this scenario's stricter no-transcription-action boundary.
  if (connectionHandshake(row, sessionId)) return false;
  return /^\/api\/(?:v1\/asr|m014)(?:\/|$)/.test(row.path) || /\/(?:classification|classify|followup)(?:\/|$)/.test(row.path)
    || ['classify', 'followup'].includes(row.body?.action)
    || row.path === '/api/online/guidance' && row.body?.action !== 'refresh';
}

/** A synthetic HTTP 409 is intentionally fulfilled WITHOUT forwarding that
 * first finish request. All capture, journal and successful finish writes are
 * the actual built application, native media/IDB and authenticated Node store. */
export async function runNuxtLeaseCommandChecks({ frame, output, check, fixture: { online, peer, classroom } }) {
  const page = frame.page(), origin = new URL(frame.url()).origin;
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname), 'LEASE_COMMANDS_LOOPBACK_ONLY');
  assert.ok(online?.classDetails && peer && classroom?.id && typeof check === 'function');
  const directory = resolve(output, 'nuxt-lease-commands'); await mkdir(directory, { recursive: true });
  const sessionId = 'online-' + createHash('sha256').update(classroom.id + ':' + peer).digest('hex').slice(0, 32);
  const probeInput = { actorId: peer, classId: classroom.id, sessionId };
  const checks = [], requests = [], errors = [], external = [], simulated = [], screenshots = [];
  let sequence = 0, beforeRecoverySequence = null, holding = false, routeInstalled = false, rejectedBody, sourceBefore, sourceRejected, sourceRecovered, captureIndex, native, guidanceBefore, guidanceAfter;
  const verify = (name, passed, detail) => { checks.push({ name, passed: !!passed, ...(detail === undefined ? {} : { detail }) }); check('Nuxt lease commands: ' + name, passed); assert.ok(passed, name); };
  const onError = error => errors.push(error.message);
  const onRequest = request => {
    const url = new URL(request.url());
    if (url.origin !== origin && url.protocol !== 'blob:' && url.protocol !== 'data:') external.push(url.origin + url.pathname);
    if (url.origin !== origin || !url.pathname.startsWith('/api/')) return;
    const row = { sequence: ++sequence, method: request.method(), path: url.pathname };
    if (!['GET', 'HEAD'].includes(row.method) && request.headers()['content-type']?.includes('application/json')) { try { row.body = request.postDataJSON(); } catch {} }
    requests.push(row);
  };
  const finishes = () => requests.filter(row => row.path === '/api/online/commands' && row.body?.command === 'finishCapture' && row.body.payload?.classId === classroom.id);
  const begins = () => requests.filter(row => row.path === '/api/online/commands' && row.body?.command === 'beginCapture' && row.body.payload?.classId === classroom.id);
  const asrProtocolEvidence = () => {
    const protocol = requests.filter(row => /^\/api\/(?:v1\/asr|m014)(?:\/|$)/.test(row.path));
    const connects = protocol.filter(row => row.path === '/api/m014/connect');
    return {
      beforeRecoverySequence,
      connect: { beforeRecovery: beforeRecoverySequence === null ? null : connects.filter(row => row.sequence <= beforeRecoverySequence).length,
        afterRecovery: connects.length, duringRecovery: beforeRecoverySequence === null ? null : connects.filter(row => row.sequence > beforeRecoverySequence).length,
        allMatchOriginalSession: connects.length > 0 && connects.every(row => connectionHandshake(row, sessionId) && same(row.body, connects[0].body)), requests: connects,
        meaning: 'POST /api/m014/connect creates or reuses a page grant/nonce for the same sessionId and createdAt. It neither reserves an ASR job nor uploads/submits audio; reconnecting alone is not another transcription charge.' },
      reservationCount: protocol.filter(row => row.method === 'POST' && row.path === '/api/v1/asr/jobs').length,
      audioUploadCount: protocol.filter(row => row.method === 'PUT' && /^\/api\/v1\/asr\/jobs\/[^/]+\/audio$/.test(row.path)).length,
      recoverCount: protocol.filter(row => row.path === '/api/m014/recover').length,
      queryCount: protocol.filter(row => row.method === 'GET' && /^\/api\/v1\/asr\/jobs\/[^/]+$/.test(row.path)).length,
      cancellationCount: protocol.filter(row => row.method === 'DELETE' && /^\/api\/v1\/asr\/jobs\/[^/]+$/.test(row.path)).length,
      forbiddenWrites: requests.filter(row => paidWrite(row, sessionId)),
    };
  };
  const read = () => frame.evaluate(readLeaseSource, probeInput);
  const readGuidance = () => frame.evaluate(async classId => {
    const response = await fetch('/api/online/guidance?classId=' + encodeURIComponent(classId), { credentials: 'same-origin', cache: 'no-store', redirect: 'error', headers: { 'x-kdl-request': '1' } });
    if (!response.ok) throw Error('LEASE_GUIDANCE_DISABLED_PROOF_REQUIRED');
    const value = await response.json(); return { schema: value.schema, classId: value.classId, memberId: value.memberId, available: value.available, job: value.job };
  }, classroom.id);
  async function waitDurable(predicate) {
    const deadline = Date.now() + 20000;
    do { const value = await read(); if (predicate(value)) return value; await frame.waitForTimeout(25); } while (Date.now() < deadline);
    throw Error('LEASE_COMMANDS_DURABLE_CONDITION_TIMEOUT');
  }
  async function screenshot(name) { const file = name + '.png'; await page.screenshot({ path: resolve(directory, file) }); screenshots.push(file); }
  const failFirstFinish = async route => {
    const request = route.request(); let body;
    if (request.method() === 'POST') { try { body = request.postDataJSON(); } catch {} }
    if (rejectedBody || body?.command !== 'finishCapture' || body.payload?.classId !== classroom.id) return route.continue();
    rejectedBody = structuredClone(body);
    simulated.push({ kind: 'explicit-http-rejection', method: 'POST', path: '/api/online/commands', status: 409, code: 'ONLINE_CONFLICT', forwarded: false, body: rejectedBody });
    await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ protocol: 'kdl.online.v1', error: { code: 'ONLINE_CONFLICT',
      message: '虚构专项：模拟首次录音收尾版本冲突，此请求未转发到服务器。' } }) });
  };
  page.on('request', onRequest); page.on('pageerror', onError);
  try {
    await page.setViewportSize({ width: 390, height: 844 }); await frame.goto(origin + '/app/'); await frame.getByTestId('pilot-class-list').waitFor();
    const configuration = await frame.evaluate(async () => { const response = await fetch('/api/fusion/config', { credentials: 'same-origin' }); if (!response.ok) throw Error('LEASE_FICTIONAL_CONFIG_REQUIRED'); const value = await response.json(); return { dataClass: value.dataClass, modelRoute: value.modelRoute, automated: navigator.webdriver }; });
    verify('lease recovery uses the isolated observer with models disabled', configuration.dataClass === 'fictional' && configuration.modelRoute === 'disabled' && configuration.automated
      && online.workspace(peer).member.role === 'observer');
    guidanceBefore = await readGuidance();
    verify('the actual guidance service has no available advisor or job before capture', guidanceBefore.schema === 'kdl.guidance.v1' && guidanceBefore.classId === classroom.id
      && guidanceBefore.memberId === peer && guidanceBefore.available === false && guidanceBefore.job === null);
    await frame.evaluate(installLeaseProbe);
    await frame.getByTestId('online-card-' + classroom.id).click(); await frame.getByTestId('online-own-deck').waitFor();
    await frame.getByTestId('online-go').click(); await frame.getByTestId('fusion-workspace').waitFor(); await settled(frame);
    sourceBefore = await read();
    const record = frame.getByTestId('record-button');
    await frame.waitForFunction(() => document.querySelector('[data-testid="record-button"]')?.textContent.includes('按住'));
    captureIndex = await frame.evaluate(() => window.__nuxtLeaseCommandProbe.recorders.length);
    const prepared = await frame.evaluate(() => ({ gumCalls: window.__nuxtLeaseCommandProbe.gumCalls, recorders: window.__nuxtLeaseCommandProbe.recorders.length }));
    verify('microphone preparation does not submit capture admission or create an original', begins().length === 0
      && (await read()).source?.binary.length === (sourceBefore.source?.binary.length ?? 0));
    await page.route(origin + '/api/online/commands', failFirstFinish); routeInstalled = true;
    await record.focus(); await page.keyboard.down(' '); holding = true;
    await frame.waitForFunction(() => document.querySelector('[data-testid="record-button"]')?.getAttribute('aria-pressed') === 'true');
    await frame.waitForTimeout(1250); await page.keyboard.up(' '); holding = false;
    sourceRejected = await waitDurable(value => !!rejectedBody && value.lease?.finishRejected === true
      && value.commands.some(row => row.operationId === rejectedBody.operationId && row.status === 'rejected') && value.source?.binary.length > (sourceBefore.source?.binary.length ?? 0));
    const rejectedEntry = sourceRejected.commands.find(row => row.operationId === rejectedBody.operationId);
    const activeLease = online.classDetails(peer, classroom.id).classroom.captureLeases.find(row => row.captureId === rejectedBody.payload.captureId);
    native = await frame.evaluate(async index => { const row = window.__nuxtLeaseCommandProbe.recorders[index]; if (!row) throw Error('LEASE_NATIVE_RECORDING_REQUIRED');
      const bytes = await new Blob(row.chunks).arrayBuffer(); return { byteLength: bytes.byteLength, sha256: [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(value => value.toString(16).padStart(2, '0')).join(''),
        durationMs: row.stoppedAt - row.startedAt, inactive: row.stoppedAt !== null && row.recorder.state === 'inactive', gumCalls: window.__nuxtLeaseCommandProbe.gumCalls, recorders: window.__nuxtLeaseCommandProbe.recorders.length }; }, captureIndex);
    verify('a real held native recording saves its exact original bytes before closing the lease', native.inactive && native.durationMs >= 1000 && native.byteLength > 0
      && sourceRejected.source.binary.some(row => row.byteLength === native.byteLength && row.sha256 === native.sha256 && row.checksum === native.sha256));
    verify('the first finish is an explicitly simulated unforwarded 409 with a genuine rejected journal row', simulated.length === 1 && simulated[0].forwarded === false
      && rejectedEntry.policy === 'replay' && same(rejectedEntry.body, rejectedBody) && sourceRejected.lease.finishOperationId === rejectedBody.operationId);
    verify('the server keeps the original same-observer lease active after the simulated refusal', activeLease?.active === true && activeLease.memberId === peer
      && activeLease.deviceId === rejectedBody.payload.deviceId && sourceRejected.lease.captureId === rejectedBody.payload.captureId && begins().length === 1 && finishes().length === 1);
    await frame.getByTestId('online-capture-recover').waitFor({ state: 'visible' }); await screenshot('finish-explicitly-rejected-original-preserved');

    // Wait for one genuine automatic observer poll, rather than manually calling
    // a product method or hiding a retry behind a fixed short sleep.
    const beforePoll = sequence;
    const pollRequest = await page.waitForRequest(request => { if (request.method() !== 'POST' || new URL(request.url()).pathname !== '/api/online/commands') return false;
      try { const body = request.postDataJSON(); return body.command === 'reportPresence' && body.payload.classId === classroom.id; } catch { return false; }
    }, { timeout: 15000 });
    const pollResponse = await pollRequest.response();
    assert.ok(pollResponse?.ok(), 'LEASE_AUTOMATIC_POLL_SUCCESS_RESPONSE_REQUIRED');
    assert.equal(await pollResponse.finished(), null, 'LEASE_AUTOMATIC_POLL_RESPONSE_MUST_FINISH');
    const afterPoll = await read();
    verify('automatic polling never retries a definitively rejected finish or replaces its operation', sequence > beforePoll && finishes().length === 1
      && afterPoll.lease.finishRejected === true && afterPoll.lease.finishOperationId === rejectedBody.operationId
      && online.classDetails(peer, classroom.id).classroom.captureLeases.find(row => row.captureId === rejectedBody.payload.captureId)?.active === true);
    const mediaBeforeRecovery = await frame.evaluate(() => ({ gumCalls: window.__nuxtLeaseCommandProbe.gumCalls, recorders: window.__nuxtLeaseCommandProbe.recorders.length }));
    verify('the refused finish and automatic poll do not reopen a microphone or duplicate an original', mediaBeforeRecovery.gumCalls === native.gumCalls
      && mediaBeforeRecovery.recorders === prepared.recorders + 1 && same(afterPoll.source.binary, sourceRejected.source.binary) && begins().length === 1);

    const beforeClick = sequence; beforeRecoverySequence = beforeClick;
    await frame.getByTestId('online-capture-recover').click();
    sourceRecovered = await waitDurable(value => value.lease === null && value.commands.some(row => row.body?.command === 'finishCapture'
      && row.body.payload?.captureId === rejectedBody.payload.captureId && row.operationId !== rejectedBody.operationId && row.status === 'confirmed'));
    const finishRows = sourceRecovered.commands.filter(row => row.body?.command === 'finishCapture' && row.body.payload?.captureId === rejectedBody.payload.captureId);
    const confirmed = finishRows.find(row => row.status === 'confirmed'), old = finishRows.find(row => row.operationId === rejectedBody.operationId);
    const closeRequest = finishes().find(row => row.body.operationId !== rejectedBody.operationId);
    const leaseReads = requests.filter(row => row.sequence > beforeClick && row.method === 'GET' && row.path === '/api/online/classes/' + classroom.id);
    verify('only the explicit recovery click reads the current lease then sends a new finish operation', finishes().length === 2 && closeRequest?.sequence > beforeClick
      && leaseReads.some(row => row.sequence < closeRequest.sequence) && confirmed.operationId !== rejectedBody.operationId);
    verify('the new finish keeps exactly the original capture device and payload while preserving both journal rows', finishRows.length === 2 && old.status === 'rejected'
      && confirmed.status === 'confirmed' && same(confirmed.body.payload, rejectedBody.payload) && same(closeRequest.body.payload, rejectedBody.payload)
      && same(old.body, rejectedBody) && same(old.fingerprint, rejectedEntry.fingerprint));
    const closedLease = online.classDetails(peer, classroom.id).classroom.captureLeases.find(row => row.captureId === rejectedBody.payload.captureId);
    verify('the authenticated real server closes only that original observer lease', closedLease?.active === false && closedLease.memberId === peer && closedLease.deviceId === rejectedBody.payload.deviceId
      && online.classDetails(peer, classroom.id).classroom.captureLeases.filter(row => row.captureId === rejectedBody.payload.captureId).length === 1);
    const mediaAfterRecovery = await frame.evaluate(() => ({ gumCalls: window.__nuxtLeaseCommandProbe.gumCalls, recorders: window.__nuxtLeaseCommandProbe.recorders.length }));
    verify('explicit finish recovery never repeats admission microphone acquisition or source bytes', begins().length === 1 && same(mediaAfterRecovery, mediaBeforeRecovery)
      && same(sourceRecovered.source.binary, sourceRejected.source.binary) && sourceRecovered.source.binary.every(row => row.byteLength > 0 && row.sha256 === row.checksum)
      && same(sourceRecovered.source.records, sourceRejected.source.records) && sourceRecovered.source.pending.length === sourceRejected.source.pending.length);
    guidanceAfter = await readGuidance();
    const asrProtocol = asrProtocolEvidence();
    verify('the lease scenario has no ASR reservation audio submission classification followup or external request while same-session connection handshakes and disabled guidance refresh remain distinct', asrProtocol.forbiddenWrites.length === 0 && asrProtocol.connect.allMatchOriginalSession
      && guidanceAfter.available === false && guidanceAfter.job === null && guidanceAfter.classId === classroom.id && guidanceAfter.memberId === peer && external.length === 0 && errors.length === 0,
      { errors, external, guidanceBefore, guidanceAfter, asrProtocol });
    await screenshot('explicit-finish-new-operation-closed-original-lease');
    await writeFile(resolve(directory, 'report.json'), JSON.stringify({ passed: true, checks, requests, errors, external, simulated, screenshots, sessionId, native,
      originalRejected: rejectedEntry, originalLease: activeLease, finalLease: closedLease, finalFinishRows: finishRows, sourceBefore, sourceRejected, sourceRecovered, guidanceBefore, guidanceAfter, asrProtocol,
      allowedGuidanceRefresh: requests.filter(row => row.path === '/api/online/guidance' && row.method === 'POST' && row.body?.action === 'refresh'),
      boundary: 'Actual built Nuxt observer UI, synthetic microphone with native MediaRecorder held over one second, native readonly IDB byte/hash probes and authenticated real Node/SQLite. The first finish HTTP 409 alone is deliberately simulated without forwarding; it is not described as a server-generated conflict. This fixture supplies no guidance advisor: authenticated GETs before/after prove available:false and job:null. Guidance refresh writes are allowed only in this disabled fixture; refresh is not inherently free or read-only in general. No real data, real device, fees or user acceptance.' }, null, 2));
    return { checks, evidence: directory };
  } catch (error) {
    await writeFile(resolve(directory, 'report.json'), JSON.stringify({ passed: false, checks, requests, errors, external, simulated, screenshots, sessionId, native, sourceBefore, sourceRejected, sourceRecovered, guidanceBefore, guidanceAfter, asrProtocol: asrProtocolEvidence(),
      error: error instanceof Error ? error.message : String(error), boundary: 'First finish 409 is an unforwarded test-route fault; no automatic rerun or source fabrication.' }, null, 2));
    await page.screenshot({ path: resolve(directory, 'failure.png') }).catch(() => {}); throw error;
  } finally {
    if (holding) await page.keyboard.up(' ').catch(() => {});
    if (routeInstalled) await page.unroute(origin + '/api/online/commands', failFirstFinish).catch(() => {});
    page.off('request', onRequest); page.off('pageerror', onError);
    await frame.evaluate(() => { const probe = window.__nuxtLeaseCommandProbe; if (!probe) return; probe.active = false;
      navigator.mediaDevices.getUserMedia = probe.nativeGum; MediaRecorder.prototype.start = probe.nativeStart; }).catch(() => {});
  }
}
