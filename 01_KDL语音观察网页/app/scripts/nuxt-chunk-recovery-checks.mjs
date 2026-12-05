import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

// These probes only read native IndexedDB. Recovery writes come from the UI.
async function readCaptureJournal(sessionId) {
  const name = 'kdl-short-capture-journal-v1';
  const existing = (await indexedDB.databases()).find(value => value.name === name);
  if (!existing) return [];
  const db = await new Promise((done, reject) => {
    const request = indexedDB.open(name, existing.version);
    request.onupgradeneeded = () => request.transaction.abort();
    request.onsuccess = () => done(request.result); request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((done, reject) => {
      const tx = db.transaction(['captures', 'chunks'], 'readonly');
      const captures = tx.objectStore('captures').getAll(), chunks = tx.objectStore('chunks').getAll();
      tx.oncomplete = () => done(captures.result.filter(row => row.binding.sessionId === sessionId).map(row => ({
        ...row, chunks: chunks.result.filter(chunk => chunk.key === row.key).map(chunk => ({
          sequence: chunk.sequence, sha256: chunk.sha256, byteLength: chunk.bytes.byteLength,
        })),
      })));
      tx.onabort = () => reject(tx.error || Error('JOURNAL_READ_ABORTED')); tx.onerror = () => {};
    });
  } finally { db.close(); }
}
async function readFormal(sessionId) {
  const db = await new Promise((done, reject) => {
    const request = indexedDB.open('kdl-observation-data-v1');
    request.onupgradeneeded = () => request.transaction.abort();
    request.onsuccess = () => done(request.result); request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((done, reject) => {
      const tx = db.transaction('sessions', 'readonly'), request = tx.objectStore('sessions').get(sessionId);
      tx.oncomplete = () => done(request.result?.snapshot ?? null);
      tx.onabort = () => reject(tx.error || Error('FORMAL_READ_ABORTED')); tx.onerror = () => {};
    });
  } finally { db.close(); }
}
const settled = frame => frame.waitForFunction(() => document.getAnimations().filter(value => value.effect?.getTiming().iterations !== Infinity).every(value => value.playState !== 'running'));

/** A real renderer crash between chunk commits and native stop. Fake microphone
 * supplies synthetic sound; browser storage and crash/reload are not mocked. */
export async function runNuxtChunkRecoveryChecks({ frame, output, check, classId, onPageReplaced }) {
  let page = frame.page(); const origin = new URL(frame.url()).origin;
  const viewport = page.viewportSize();
  const directory = resolve(output, 'nuxt-chunk-recovery'); await mkdir(directory, { recursive: true });
  const checks = [], requests = [];
  const note = (name, passed, detail) => {
    checks.push({ name, passed: !!passed, ...(detail === undefined ? {} : { detail }) });
    check('Nuxt chunk recovery: ' + name, passed); assert.ok(passed, name);
  };
  const onRequest = request => { if (request.frame() === frame) requests.push({ method: request.method(), path: new URL(request.url()).pathname }); };
  page.on('request', onRequest);
  let cdp, holding = false, crashed = false;
  try {
    await frame.goto(origin + '/app/local/' + encodeURIComponent(classId));
    await frame.getByTestId('workbench').locator('.vue-review-deck').waitFor(); await settled(frame);
    await frame.locator('.pilot-local-workbench [data-action="continue"]').click();
    await frame.locator('[data-capture-owner="vue"]').waitFor();
    const button = frame.getByTestId('record-button');
    await frame.waitForFunction(() => document.querySelector('[data-testid="record-button"]')?.textContent.includes('按住'));
    note('local recording and pending cards are rendered by Vue', await frame.locator('[data-capture-owner="vue"]').count() === 1);
    const before = await frame.evaluate(readFormal, classId), entriesBefore = await frame.evaluate(readCaptureJournal, classId);
    const position = await button.boundingBox(); assert.ok(position);
    await page.mouse.move(position.x + position.width / 2, position.y + position.height / 2); await page.mouse.down(); holding = true;
    await frame.waitForFunction(() => document.querySelector('[data-testid="record-button"]')?.getAttribute('aria-pressed') === 'true');
    let active;
    for (let index = 0; index < 40; index++) {
      active = (await frame.evaluate(readCaptureJournal, classId)).find(row => !entriesBefore.some(value => value.key === row.key));
      if (active?.chunks.length >= 2) break;
      await frame.waitForTimeout(200);
    }
    note('native timeslice commits at least two numbered chunks before release', active?.status === 'recording' && active.chunks.length >= 2
      && active.chunks.every((chunk, index) => chunk.sequence === index && chunk.byteLength > 0), active);
    note('the still-held capture has no terminal completeness proof or formal new evidence', active.terminal === null
      && (await frame.evaluate(readFormal, classId)).records.length === before.records.length);
    const crashedEvent = page.waitForEvent('crash', { timeout: 10000 });
    cdp = await page.context().newCDPSession(page);
    void cdp.send('Page.crash').catch(() => {});
    await crashedEvent; crashed = true; holding = false;
    // Playwright considers a crashed Page permanently unusable. Reopen a real
    // tab in the same browser profile; cookies and committed IDB survive.
    const previousPage = page;
    page = await previousPage.context().newPage(); frame = page.mainFrame();
    if (viewport) await page.setViewportSize(viewport);
    page.on('request', onRequest); previousPage.off('request', onRequest);
    onPageReplaced?.(page);
    await previousPage.close(); crashed = false;
    await frame.goto(origin + '/app/local/' + encodeURIComponent(classId));
    await frame.getByTestId('workbench').locator('.vue-review-deck').waitFor(); await settled(frame);
    const afterCrash = await frame.evaluate(readCaptureJournal, classId);
    note('committed chunks survive an actual renderer crash and reload with the same identity', afterCrash.some(row => row.key === active.key
      && row.chunks.length >= active.chunks.length && row.binding.attemptId === active.binding.attemptId));
    await frame.locator('.pilot-local-workbench [data-action="continue"]').click();
    await frame.getByTestId('capture-recovery').waitFor();
    const unchanged = await frame.evaluate(readFormal, classId);
    note('opening recovery does not fabricate a new formal record or automatically recognize audio', unchanged.records.length === before.records.length
      && !requests.some(row => row.method === 'POST' && /\/api\/v1\/asr\/jobs(?:\/|$)/.test(row.path)));
    await frame.locator('[data-testid^="restore-capture-"]').first().click();
    await frame.waitForFunction(() => {
      const recovery = document.querySelector('[data-testid="capture-recovery"]');
      return !recovery || !recovery.querySelector('[data-testid^="restore-capture-"]');
    }, null);
    const restored = await frame.evaluate(readFormal, classId);
    const candidate = [...restored.session.pendingCaptures, ...(restored.session.activeCapture ? [restored.session.activeCapture] : [])]
      .find(value => value.draftId === active.binding.draftId);
    const attempt = candidate?.attempts.find(value => value.attemptId === active.binding.attemptId);
    note('explicit recovery reuses the same draft and marks the unknown tail incomplete', !!attempt
      && attempt.endReason === 'unclean_shutdown_detected' && ['partial', 'unplayable'].includes(attempt.audioIntegrity)
      && restored.records.length === before.records.length, attempt);
    note('recovered chunks remain retained and no ASR request is automatically submitted', (await frame.evaluate(readCaptureJournal, classId)).some(row => row.key === active.key)
      && !requests.some(row => row.method === 'POST' && /\/api\/v1\/asr\/jobs(?:\/|$)/.test(row.path)));
    await frame.waitForFunction(() => !document.querySelector('[data-testid="pilot-local-workspace"]')?.getAttribute('data-entry-phase'));
    await settled(frame);
    await page.screenshot({ path: resolve(directory, 'after-crash-explicit-recovery.png') });
    await writeFile(resolve(directory, 'report.json'), JSON.stringify({ passed: true, checks, requests, classId,
      boundary: 'Built Nuxt; real native MediaRecorder using a synthetic microphone; real IndexedDB; real CDP renderer crash, reload and explicit recovery UI. No real device, paid ASR or user acceptance.' }, null, 2));
    await frame.getByTestId('back-workbench').click(); await frame.getByTestId('workbench').locator('.vue-review-deck').waitFor();
    await frame.getByTestId('pilot-local-back').click(); await frame.getByTestId('pilot-class-list').waitFor();
    return { checks, evidence: directory, page, frame };
  } catch (error) {
    await writeFile(resolve(directory, 'report.json'), JSON.stringify({ passed: false, checks, requests, classId, error: error.message }, null, 2));
    if (!crashed) await page.screenshot({ path: resolve(directory, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    if (holding && !crashed) await page.mouse.up().catch(() => {});
    // The crashed renderer may never answer a detach command; browser/context
    // cleanup owns target disposal, so this best-effort request must not block.
    void cdp?.detach().catch(() => {}); page.off('request', onRequest);
  }
}
