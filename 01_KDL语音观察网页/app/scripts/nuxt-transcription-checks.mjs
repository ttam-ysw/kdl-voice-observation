import assert from 'node:assert/strict';
import { fetchFixtureRoute } from './fixture-route-fetch.mjs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { config } from '../tests/m013/helpers.mjs';
import { AsrError } from '../backend/asr/contract.mjs';

/** Explicit fake upstream for the isolated Nuxt verification entry only. Real
 * validation/decoding and gateway authorization still run; no provider is used. */
export function createNuxtTranscriptionFixture() {
  const configuration = config(); assert.equal(configuration.ready, true, 'NUXT_TRANSCRIPTION_TRUSTED_FFMPEG_AND_FFPROBE_REQUIRED');
  const counts = { connect: 0, reserve: 0, upload: 0, query: 0, recover: 0, cancel: 0, providerDispatch: 0, authorization: 0 };
  const requests = [], receipts = [], dispatched = [], held = new Set(); let holdNext = false, failNext = false, writesEnabled = true;
  const authorization = { get enabled() { return writesEnabled; }, expiresAt: new Date(Date.now() + 3600000).toISOString(),
    sessionCreatedAfter: Date.now() - 5000, remaining: () => writesEnabled ? 20 - receipts.length : 0,
    allow(ticket, metadata) { assert.ok(writesEnabled); assert.ok(!receipts.some(row => row.ticket === ticket));
      counts.authorization++; receipts.push({ ticket, metadata: structuredClone(metadata) }); },
  };
  const dependencies = { async transcribe(audio) {
    const ordinal = ++counts.providerDispatch, entry = { ordinal, bytes: audio.bytes.length, sha256: audio.sourceSha256 ?? null };
    dispatched.push(entry); const shouldFail = failNext; failNext = false;
    if (holdNext) { holdNext = false; await new Promise(resolve => held.add(resolve)); }
    if (shouldFail) throw new AsrError('UPSTREAM_ERROR', 'responded');
    return { text: `  （本机虚构ASR ${ordinal}）观察原文😀。\n`, providerRequestId: 'fictional-nuxt-' + ordinal, usageDurationSeconds: 1.2, upstreamLatencyMs: 5 };
  } };
  return { configuration, authorization, dependencies, counts, requests, receipts, dispatched,
    holdNext() { holdNext = true; }, failNext() { failNext = true; }, disableNewWrites() { writesEnabled = false; },
    releaseAll() { for (const release of held) release(); held.clear(); },
    observeServer(server) { server.prependListener('request', request => {
      const path = new URL(request.url, 'http://fictional.invalid').pathname, method = request.method;
      const kind = path === '/api/m014/connect' ? 'connect' : path === '/api/m014/recover' ? 'recover'
        : path === '/api/v1/asr/jobs' && method === 'POST' ? 'reserve' : /^\/api\/v1\/asr\/jobs\/[^/]+\/audio$/.test(path) && method === 'PUT' ? 'upload'
          : /^\/api\/v1\/asr\/jobs\/[^/]+$/.test(path) ? method === 'GET' ? 'query' : method === 'DELETE' ? 'cancel' : null : null;
      if (kind) { counts[kind]++; requests.push({ method, path, kind }); }
    }); },
  };
}

// Fresh readonly transactions independently inspect durable rows; these probes
// never invoke the application service or manufacture an observation/task.
async function readDurable(sessionId) {
  const existing = await indexedDB.databases();
  async function rows(name, tables) {
    const known = existing.find(row => row.name === name); if (!known) return {};
    const db = await new Promise((resolve, reject) => { const request = indexedDB.open(name, known.version);
      request.onupgradeneeded = () => request.transaction.abort(); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
    try { return await new Promise((resolve, reject) => {
      const tx = db.transaction(tables, 'readonly'), results = {};
      for (const table of tables) { const request = tx.objectStore(table).getAll(); request.onsuccess = () => { results[table] = request.result; }; }
      tx.oncomplete = () => resolve(results); tx.onabort = () => reject(Error('FICTIONAL_NUXT_DURABLE_PROBE_ABORTED')); tx.onerror = () => {};
    }); } finally { db.close(); }
  }
  const observation = await rows('kdl-observation-data-v1', ['sessions', 'bytes']), tasks = await rows('kdl-m014-tasks-v1', ['sessions']);
  const byText = sessionId.startsWith('first-text:') ? sessionId.slice('first-text:'.length) : null;
  const envelope = observation.sessions?.find(row => byText === null ? row.sessionId === sessionId : row.snapshot.records.some(record => record.rawText === byText));
  const actualSessionId = envelope?.sessionId ?? sessionId, taskRow = tasks.sessions?.find(row => row.sessionId === actualSessionId);
  const binary = await Promise.all((observation.bytes ?? []).filter(row => row.sessionId === actualSessionId).map(async row => ({ key: row.key, byteLength: row.bytes.byteLength,
    sha256: [...new Uint8Array(await crypto.subtle.digest('SHA-256', row.bytes))].map(value => value.toString(16).padStart(2, '0')).join(''), checksum: row.checksum?.value })));
  return { sessionId: actualSessionId, snapshot: envelope?.snapshot ?? null, taskRow: taskRow ?? null, binary };
}
const settled = frame => frame.waitForFunction(() => document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity).every(animation => animation.playState !== 'running'));
async function chooseCard(frame, card) {
  if (await card.getAttribute('aria-checked') === 'true') return;
  const point = await card.evaluate(node => {
    const box = node.getBoundingClientRect();
    for (let row = 0; row < 15; row++) for (let col = 0; col < 11; col++) {
      const x = box.left + box.width * (col + .5) / 11, y = box.top + box.height * (row + .5) / 15;
      if (x >= 0 && y >= 0 && x < innerWidth && y < innerHeight && document.elementFromPoint(x, y)?.closest('button') === node) return { x, y };
    }
    return null;
  });
  assert.ok(point, 'NUXT_TRANSCRIPTION_CARD_HIT_TARGET_REQUIRED'); await frame.page().mouse.click(point.x, point.y); await settled(frame);
}
function timelineBounds() {
  const list = document.querySelector('[data-testid="observation-records"]');
  const cards = [...list.querySelectorAll(':scope > [data-record-id]:not([hidden])')];
  const scale = list.getBoundingClientRect().height / list.offsetHeight;
  const bottom = list.getBoundingClientRect().bottom - parseFloat(getComputedStyle(list).paddingBottom) * scale;
  const last = cards.at(-1);
  return { ids: cards.map(card => card.dataset.recordId), lastBottom: last?.getBoundingClientRect().bottom,
    tailGap: bottom - (last?.getBoundingClientRect().bottom ?? 0), spare: list.querySelector('[data-testid="paint-space"]')?.getBoundingClientRect().height ?? 0 };
}
async function holdCapture(frame, whileHolding) {
  const button = frame.getByTestId('record-button');
  await frame.waitForFunction(() => document.querySelector('[data-testid="record-button"]')?.textContent.includes('按住'));
  await button.focus(); await frame.page().keyboard.down(' ');
  try {
    await frame.waitForFunction(() => document.querySelector('[data-testid="record-button"]')?.getAttribute('aria-pressed') === 'true');
    await frame.waitForTimeout(1250);
    if (whileHolding) await whileHolding();
  }
  finally { await frame.page().keyboard.up(' '); }
}

/** Uses actual built Nuxt routes, real MediaRecorder/IndexedDB and real HTTPS
 * ASR endpoints; the only upstream is createNuxtTranscriptionFixture above. */
export async function runNuxtTranscriptionChecks({ frame, adminFrame, output, check, fixture, classroom }) {
  const origin = new URL(frame.url()).origin, page = frame.page(), context = page.context();
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname)); assert.equal(new URL(adminFrame.url()).origin, origin);
  const directory = resolve(output, 'nuxt-transcription'); await mkdir(directory, { recursive: true });
  const checks = [], errors = [], external = []; let sessionId = '', duplicatePage, dropped = false, lostRoute;
  const verify = (name, passed) => { checks.push({ name, passed: !!passed }); check('Nuxt transcription: ' + name, passed); assert.ok(passed, name); };
  const onError = error => errors.push(error.message), onRequest = request => { const url = new URL(request.url()); if (url.origin !== origin && url.protocol !== 'blob:') external.push(url.origin + url.pathname); };
  page.on('pageerror', onError); page.on('request', onRequest);
  const waitDurable = async predicate => {
    const deadline = Date.now() + 25000;
    do { const value = await frame.evaluate(readDurable, sessionId); if (predicate(value)) return value; await frame.waitForTimeout(25); } while (Date.now() < deadline);
    throw Error('NUXT_TRANSCRIPTION_DURABLE_CONDITION_TIMEOUT');
  };
  const waitRecords = count => waitDurable(value => value.snapshot?.records.length === count && value.taskRow?.tasks.filter(task => task.state === 'completed').length >= count);
  try {
    await page.setViewportSize({ width: 390, height: 844 }); await frame.goto(origin + '/app/?compatibility=1'); await frame.getByTestId('pilot-class-list').waitFor();
    await frame.waitForFunction(() => { const button = document.querySelector('[data-testid="pilot-create-local"]'); return button instanceof HTMLButtonElement && !button.disabled; });
    const configuration = await frame.evaluate(async () => { const response = await fetch('/api/fusion/config'); return response.json(); });
    verify('fictional analysis route stays disabled while the explicit local ASR stub runs', configuration.dataClass === 'fictional' && configuration.modelRoute === 'disabled' && fixture.configuration.ready && fixture.counts.providerDispatch === 0);
    await frame.getByTestId('pilot-candidates').click(); await frame.getByTestId('pilot-candidate-names').fill('蓝07、红03、绿12'); await frame.getByTestId('pilot-candidate-save').click(); await frame.getByTestId('pilot-candidate-editor').waitFor({ state: 'detached' });
    await frame.getByTestId('pilot-create-local').click(); await frame.getByTestId('pilot-local-title').fill('Nuxt第2C批虚构转写与恢复'); await frame.getByTestId('pilot-local-save').click();
    await frame.getByTestId('pilot-local-workspace').waitFor(); await settled(frame); sessionId = new URL(frame.url()).pathname.split('/').at(-1); assert.ok(sessionId);
    await chooseCard(frame, frame.locator('.pilot-local-workbench .candidate-card:not([hidden])').first());
    await frame.locator('.pilot-local-workbench [data-action="go"]').click(); await frame.getByTestId('fusion-workspace').waitFor(); await settled(frame);
    verify('opening the Nuxt recording surface does not submit original audio', fixture.counts.reserve === 0 && fixture.counts.upload === 0 && fixture.counts.providerDispatch === 0);
    await holdCapture(frame); const first = await waitRecords(1), firstRecord = first.snapshot.records[0], firstTask = first.taskRow.tasks[0];
    verify('real Nuxt microphone action produces one HTTP upload and one fake-provider dispatch', fixture.counts.upload === 1 && fixture.counts.providerDispatch === 1 && fixture.counts.authorization === 1 && fixture.receipts.length === 1);
    verify('ASR first text is saved byte-for-byte with original provenance and no revision', firstRecord.textSource === 'asr' && firstRecord.rawText === '  （本机虚构ASR 1）观察原文😀。\n'
      && firstRecord.editedText === null && firstRecord.revisionHistory.length === 0 && firstRecord.sourceAttemptId === firstTask.attemptId);
    verify('fresh raw IndexedDB reads retain complete source bytes and exact task ticket metadata', first.binary.length > 0 && first.binary.every(row => row.byteLength > 0 && row.sha256 === row.checksum)
      && firstTask.ticket && firstTask.metadata.sourceAttemptId === firstRecord.sourceAttemptId && firstTask.metadata.asrJobId === firstTask.id);
    await page.screenshot({ path: resolve(directory, 'asr-first-text.png') });

    // The real endpoint commits its upload before Playwright drops only this
    // response. A synthetic upstream remains pending throughout the reload.
    fixture.holdNext();
    lostRoute = async route => {
      if (!dropped && route.request().method() === 'PUT') {
        // APIRequestContext omits browser-managed Fetch Metadata unless it is
        // explicitly copied. Keep the original authenticated request's origin
        // and same-origin provenance while dropping only its response.
        dropped = true; const response = await fetchFixtureRoute(route, origin, { ...await route.request().allHeaders(), origin, 'sec-fetch-site': 'same-origin' });
        fixture.droppedResponse = { status: response.status(), value: await response.json() };
        await route.abort('failed');
      }
      else await route.continue();
    };
    await page.route('**/api/v1/asr/jobs/*/audio', lostRoute);
    await frame.getByTestId('details-' + firstRecord.recordId).waitFor();
    const beforeHold = await frame.evaluate(timelineBounds);
    verify('a single completed observation sits at the bottom of the list', beforeHold.ids.length === 1 && Math.abs(beforeHold.tailGap) < 3);
    await holdCapture(frame, async () => {
      const held = await frame.evaluate(timelineBounds);
      verify('holding the next recording shifts the existing card up and reserves space below it',
        held.ids.length === 1 && held.spare >= 60 && beforeHold.lastBottom - held.lastBottom >= held.spare - 3);
    });
    await waitDurable(value => value.taskRow?.tasks.some(task => task.state === 'unknown' && task.ticket));
    const unknown = await frame.evaluate(readDurable, sessionId), unknownTask = unknown.taskRow.tasks.at(-1);
    const pendingLayout = await frame.evaluate(timelineBounds);
    verify('the original card stays first and the new pending recording occupies the bottom',
      pendingLayout.ids.length === 2 && pendingLayout.ids[0] === firstRecord.recordId && Math.abs(pendingLayout.tailGap) < 3);
    const dispatchDeadline = Date.now() + 15000;
    while (fixture.counts.providerDispatch < 2 && fixture.droppedResponse?.status === 202 && Date.now() < dispatchDeadline) await frame.waitForTimeout(25);
    const beforeRecovery = { ...fixture.counts };
    verify('a lost committed upload keeps a durable unknown task and the exact original ticket', dropped && beforeRecovery.upload === 2 && beforeRecovery.providerDispatch === 2 && unknownTask.ticket && unknown.snapshot.records.length === 1);
    await page.unroute('**/api/v1/asr/jobs/*/audio', lostRoute); lostRoute = null;
    await page.reload(); await frame.getByTestId('workbench').locator('.vue-review-deck').waitFor(); await settled(frame);
    await frame.locator('.pilot-local-workbench [data-action="continue"]').click(); await frame.getByTestId('fusion-workspace').waitFor();
    await frame.waitForFunction(() => document.querySelector('[data-testid="record-button"]') !== null);
    fixture.releaseAll(); const recovered = await waitRecords(2), recoveredTask = recovered.taskRow.tasks.find(task => task.id === unknownTask.id);
    await frame.getByTestId('details-' + recovered.snapshot.records[1].recordId).waitFor();
    const completedLayout = await frame.evaluate(timelineBounds);
    verify('resolving the pending recording keeps both cards in recording order at the bottom',
      completedLayout.ids.join() === recovered.snapshot.records.map(item => item.recordId).join() && Math.abs(completedLayout.tailGap) < 3);
    verify('refresh reconciles the old job using queries without another upload reservation or fee', fixture.counts.query + fixture.counts.recover > beforeRecovery.query + beforeRecovery.recover
      && fixture.counts.upload === beforeRecovery.upload && fixture.counts.reserve === beforeRecovery.reserve && fixture.counts.providerDispatch === beforeRecovery.providerDispatch && fixture.counts.authorization === beforeRecovery.authorization);
    verify('recovery preserves both first texts and the original task generation ticket and audio', recoveredTask.ticket === unknownTask.ticket && recoveredTask.generation === unknownTask.generation
      && recoveredTask.metadata.asrJobId === unknownTask.metadata.asrJobId && JSON.stringify(recovered.snapshot.records[0]) === JSON.stringify(firstRecord)
      && first.binary.every(row => recovered.binary.some(next => JSON.stringify(next) === JSON.stringify(row))));
    await page.screenshot({ path: resolve(directory, 'unknown-recovered.png') });

    duplicatePage = await context.newPage(); duplicatePage.on('pageerror', onError); await duplicatePage.goto(origin + '/app/local/' + sessionId);
    await duplicatePage.getByTestId('workbench').locator('.vue-review-deck').waitFor(); await settled(duplicatePage.mainFrame());
    await duplicatePage.locator('.pilot-local-workbench [data-action="continue"]').click(); await duplicatePage.getByTestId('fusion-workspace').waitFor();
    await duplicatePage.waitForFunction(() => document.querySelector('[data-testid="record-button"]')?.disabled === true && document.body.innerText.includes('另一页面'));
    verify('a second Nuxt tab stays read-only and cannot dispatch or consume another authorization', fixture.counts.upload === 2 && fixture.counts.providerDispatch === 2 && fixture.counts.authorization === 2);
    await duplicatePage.close(); duplicatePage = null;

    fixture.failNext(); await holdCapture(frame);
    const manual = frame.locator('[data-testid^="manual-"]').filter({ hasText: '手动输入' }).last(); await manual.waitFor(); await manual.click();
    await frame.getByTestId('record-text-input').fill('失败后明确确认的虚构人工首文'); await frame.getByTestId('save-record-text').click();
    const final = await waitRecords(3), last = final.snapshot.records.at(-1);
    verify('explicit manual completion after a responded failure retains original audio and does not retry ASR', last.textSource === 'manual' && last.rawText === '失败后明确确认的虚构人工首文'
      && last.audioId && last.endReason === 'released' && fixture.counts.upload === 3 && fixture.counts.providerDispatch === 3 && fixture.counts.authorization === 3);
    verify('all three formal originals match their retained temporary source bytes independently', final.snapshot.audioAssets.length === 3 && final.binary.every(row => row.sha256 === row.checksum)
      && final.snapshot.audioAssets.every(asset => {
        const formal = final.binary.find(row => row.key === asset.storageKey);
        return formal && formal.sha256 === asset.checksum.value && formal.byteLength === asset.byteLength
          && final.binary.some(row => row.key === 'temp/' + sessionId + '/' + asset.sourceAttemptId && row.sha256 === formal.sha256 && row.byteLength === formal.byteLength);
      }));
    verify('all requests remain on the loopback fixture without browser exceptions', errors.length === 0 && external.length === 0);
    await page.screenshot({ path: resolve(directory, 'manual-after-failure.png') });
    await frame.getByTestId('back-workbench').click(); await frame.getByTestId('workbench').locator('.vue-review-deck').waitFor(); await frame.getByTestId('pilot-local-back').click(); await frame.getByTestId('pilot-class-list').waitFor();
    await frame.getByTestId('online-card-' + classroom.id).click(); await frame.getByTestId('online-own-deck').waitFor();
    await frame.getByTestId('online-go').click(); await frame.getByTestId('fusion-workspace').waitFor(); await settled(frame);
    await holdCapture(frame);
    const onlineText = '  （本机虚构ASR 4）观察原文😀。\n'; let online;
    const onlineDeadline = Date.now() + 25000;
    do {
      online = await frame.evaluate(readDurable, 'first-text:' + onlineText);
      if (online.snapshot?.records.length === 1 && online.taskRow?.tasks[0]?.state === 'completed') break;
      await frame.waitForTimeout(25);
    } while (Date.now() < onlineDeadline);
    verify('online Nuxt capture also archives ASR first text with one uniquely dispatched task', online.snapshot?.records[0]?.rawText === onlineText && online.snapshot.records[0].textSource === 'asr'
      && online.taskRow.tasks[0].metadata.sourceAttemptId === online.snapshot.records[0].sourceAttemptId && fixture.counts.upload === 4 && fixture.counts.providerDispatch === 4 && fixture.counts.authorization === 4);
    let shared; const sharedDeadline = Date.now() + 20000;
    do {
      shared = await frame.evaluate(async classId => { const response = await fetch('/api/online/classes/' + classId + '/materials', { credentials: 'same-origin', cache: 'no-store', headers: { 'x-kdl-request': '1' } }); return { status: response.status, value: await response.json() }; }, classroom.id);
      if (shared.status === 200 && JSON.stringify(shared.value).includes(onlineText.replace(/\n$/, '').trim())) break;
      await frame.waitForTimeout(50);
    } while (Date.now() < sharedDeadline);
    fixture.onlineProbe = { online, shared };
    verify('online shared-material API retains the same ASR first text and original audio identity', shared.status === 200 && JSON.stringify(shared.value).includes(onlineText.replace(/\n$/, '').trim())
      && JSON.stringify(shared.value).includes(online.snapshot.audioAssets[0].checksum.value));
    await page.screenshot({ path: resolve(directory, 'online-asr-shared.png') });
    await frame.getByTestId('back-workbench').click(); await frame.getByTestId('online-own-deck').waitFor();
    verify('local and online transcription remain entirely inside the fictional loopback fixture', errors.length === 0 && external.length === 0);
    await writeFile(resolve(directory, 'report.json'), JSON.stringify({ passed: true, checks, sessionId, first, unknown, recovered, final, online, shared, counts: fixture.counts, requests: fixture.requests, receipts: fixture.receipts, dispatched: fixture.dispatched,
      boundary: 'Actual built Nuxt CSR, real HTTPS gateway, real browser MediaRecorder synthetic microphone, real IndexedDB and real local audio validation/decoding. Only ASR upstream is a deterministic local fictional stub. No external ASR/model, paid call, real personal data, physical phone or human acceptance.' }, null, 2));
    return { checks, evidence: directory, sessionId };
  } catch (failure) {
    await page.screenshot({ path: resolve(directory, 'failure.png') }).catch(() => {});
    await writeFile(resolve(directory, 'report.json'), JSON.stringify({ passed: false, checks, sessionId, error: failure.stack ?? String(failure), errors, external, counts: fixture.counts, requests: fixture.requests,
      droppedResponse: fixture.droppedResponse, onlineProbe: fixture.onlineProbe, durable: sessionId ? await frame.evaluate(readDurable, sessionId).catch(() => null) : null }, null, 2)); throw failure;
  } finally {
    fixture.releaseAll(); await duplicatePage?.close().catch(() => {}); if (lostRoute) await page.unroute('**/api/v1/asr/jobs/*/audio', lostRoute).catch(() => {});
    page.off('pageerror', onError); page.off('request', onRequest);
  }
}
