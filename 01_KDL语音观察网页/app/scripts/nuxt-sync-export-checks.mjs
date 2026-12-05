import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { inspectStoredZip } from '../data/zip-archive.mjs';
import { runNuxtCaptureCoreChecks } from './nuxt-capture-core-checks.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const firstText = '（Nuxt第3A批虚构人工首文）😀蓝07主动提醒同伴接应。';
const idle = frame => frame.waitForFunction(() => document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity).every(animation => animation.playState !== 'running'));
async function readSource(sessionId) {
  const known = (await indexedDB.databases()).find(row => row.name === 'kdl-observation-data-v1'); if (!known) return null;
  const db = await new Promise((resolve, reject) => { const req = indexedDB.open(known.name, known.version); req.onupgradeneeded = () => req.transaction.abort(); req.onerror = () => reject(req.error); req.onsuccess = () => resolve(req.result); });
  let result;
  try { result = await new Promise((resolve, reject) => {
    const tx = db.transaction(['sessions', 'bytes'], 'readonly'), row = tx.objectStore('sessions').get(sessionId), bytes = tx.objectStore('bytes').index('sessionId').getAll(sessionId);
    tx.oncomplete = () => resolve({ envelope: row.result ?? null, rows: bytes.result }); tx.onerror = () => {}; tx.onabort = () => reject(Error('NUXT_EXPORT_READONLY_ABORTED'));
  }); } finally { db.close(); }
  if (!result.envelope) return null;
  return { envelope: result.envelope, binary: await Promise.all(result.rows.map(async row => ({ key: row.key, byteLength: row.bytes.byteLength, checksum: row.checksum.value,
    sha256: [...new Uint8Array(await crypto.subtle.digest('SHA-256', row.bytes))].map(value => value.toString(16).padStart(2, '0')).join('') }))) };
}
async function clickCard(frame, card) {
  const point = await card.evaluate(node => { const box = node.getBoundingClientRect();
    for (let row = 0; row < 15; row++) for (let col = 0; col < 11; col++) { const x = box.left + box.width * (col + .5) / 11, y = box.top + box.height * (row + .5) / 15;
      if (x >= 0 && y >= 0 && x < innerWidth && y < innerHeight && document.elementFromPoint(x, y)?.closest('button') === node) return { x, y }; } return null;
  }); assert.ok(point); await frame.page().mouse.click(point.x, point.y); await idle(frame);
}
async function openLocalExports(frame) {
  await frame.locator('.pilot-local-workbench [data-action="export"]').click(); await frame.getByTestId('fusion-exports').waitFor();
  await frame.getByTestId('fusion-exports').click(); await frame.getByTestId('pilot-local-exports').waitFor();
  await frame.waitForFunction(() => document.querySelector('[data-testid="export-ledger"]')?.disabled === false);
}
async function openSharedExports(frame, origin, classId) {
  await frame.goto(origin + '/app/classes/' + classId + '/materials'); await frame.getByTestId('pilot-materials').waitFor();
  await frame.getByTestId('pilot-material-detail').click(); await frame.getByTestId('pilot-tools-export').waitFor(); await frame.getByTestId('pilot-tools-export').click();
  await frame.getByTestId('online-material-export-audio').waitFor(); await idle(frame);
}

/** Real Nuxt UI downloads and destructive cleanup of isolated fictional data.
 * Raw probes never write originals; all source/export/confirmation/cleanup
 * commands originate in the production UI with providers disabled. */
export async function runNuxtSyncExportChecks({ frame, adminFrame, output, check, fixture }) {
  const origin = new URL(frame.url()).origin, page = frame.page(), directory = resolve(output, 'nuxt-sync-export');
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname)); assert.equal(new URL(adminFrame.url()).origin, origin);
  assert.equal(typeof fixture.openPermissionReader, 'function'); await mkdir(directory, { recursive: true });
  const checks = [], requests = [], errors = [], external = [], downloads = [];
  let sessionId = '', preservedClassId = '', permissionReader, beforeCleanup, cleaned, sharedIndex, originalSourceCheck;
  const verify = (name, passed, detail) => { checks.push({ name, passed: !!passed, ...(detail === undefined ? {} : { detail }) }); check('Nuxt sync/export: ' + name, passed); assert.ok(passed, name); };
  const onError = error => errors.push(error.message), onRequest = request => { const url = new URL(request.url());
    if (url.origin !== origin && !['blob:', 'data:'].includes(url.protocol)) external.push(url.origin + url.pathname);
    if (url.pathname.startsWith('/api/')) requests.push({ method: request.method(), path: url.pathname }); };
  page.on('pageerror', onError); page.on('request', onRequest);
  async function download(frame, id, label) {
    const pending = frame.page().waitForEvent('download'); await frame.getByTestId(id).click(); const value = await pending;
    const file = resolve(directory, label + '.zip'); await value.saveAs(file); const bytes = await readFile(file), entries = inspectStoredZip(bytes);
    downloads.push({ label, filename: value.suggestedFilename(), file, byteLength: bytes.length, sha256: hash(bytes), members: entries.map(row => ({ name: row.name, byteLength: row.bytes.length, sha256: hash(row.bytes) })) });
    return { bytes, entries };
  }
  async function source() { return frame.evaluate(readSource, sessionId); }
  try {
    const capture = await runNuxtCaptureCoreChecks({ frame, adminFrame, output, check }); checks.push(...capture.checks);
    preservedClassId = capture.classId; const preserved = await frame.evaluate(readSource, preservedClassId);
    verify('another genuine captured classroom is retained as the cleanup isolation reference', preserved.envelope.snapshot.records.length === 1 && preserved.binary.length > 0);
    await frame.getByTestId('pilot-create-local').click(); await frame.getByTestId('pilot-local-title').fill('Nuxt第3A批双包导出与明确清理'); await frame.getByTestId('pilot-local-save').click();
    await frame.getByTestId('pilot-local-workspace').waitFor(); await idle(frame); sessionId = new URL(frame.url()).pathname.split('/').at(-1); assert.ok(sessionId);
    const card = frame.locator('.pilot-local-workbench .candidate-card:not([hidden])').first(); if (await card.getAttribute('aria-checked') !== 'true') await clickCard(frame, card);
    await frame.locator('.pilot-local-workbench [data-action="go"]').click(); await frame.getByTestId('fusion-workspace').waitFor(); await idle(frame);
    const button = frame.getByTestId('record-button');
    await frame.waitForFunction(() => document.querySelector('[data-testid="record-button"]')?.textContent.includes('按住'));
    await button.focus(); await page.keyboard.down(' ');
    try { await frame.waitForFunction(() => document.querySelector('[data-testid="record-button"]')?.getAttribute('aria-pressed') === 'true'); await frame.waitForTimeout(1250); }
    finally { await page.keyboard.up(' '); }
    const manual = frame.locator('[data-testid^="manual-"]').filter({ hasText: '手动输入' }).last(); await manual.waitFor(); await manual.click();
    await frame.getByTestId('record-text-input').fill(firstText); await frame.getByTestId('save-record-text').click(); await frame.locator('[data-testid^="details-"]').first().waitFor();
    const original = await source();
    verify('actual microphone UI archives the manual first text with verified original bytes', original.envelope.snapshot.records[0].rawText === firstText
      && original.envelope.snapshot.records[0].textSource === 'manual' && original.binary.every(row => row.sha256 === row.checksum));
    await frame.getByTestId('finish-observation').click(); await frame.getByTestId('confirm-finish').click(); await frame.locator('.vue-review-deck').waitFor(); await idle(frame);
    verify('the real finish action seals the original classroom before exports', (await source()).envelope.snapshot.session.sessionStatus === 'ended');
    await openLocalExports(frame);
    verify('local export has a genuine Vue page and confirmation starts locked', await frame.getByTestId('pilot-local-exports').getAttribute('data-pilot-surface') === 'local-exports' && await frame.getByTestId('export-confirm').isDisabled());
    const ledger = await download(frame, 'export-ledger', 'local-ledger');
    await frame.waitForFunction(() => document.querySelector('[data-testid="export-audio"]')?.disabled === false);
    const audio = await download(frame, 'export-audio', 'local-audio');
    await frame.waitForFunction(() => document.querySelector('[data-testid="export-confirm"]')?.disabled === false);
    const ledgerData = JSON.parse(new TextDecoder().decode(ledger.entries.find(row => row.name === '账本.json')?.bytes));
    const audioIndex = JSON.parse(new TextDecoder().decode(audio.entries.find(row => row.name === '音频索引.json')?.bytes));
    verify('downloaded ledger ZIP unpacks first words and the exact ended source identity', ledger.entries.length === 2 && ledgerData.session.sessionId === sessionId
      && ledgerData.records[0].rawText === firstText && ledgerData.records[0].textSource === 'manual');
    verify('both actual downloaded ZIPs share one complete export batch and ledger hashes', audioIndex.packageComplete === true
      && audioIndex.exportSetId === ledgerData.exportManifest.exportSetId && audioIndex.ledgerSnapshotId === ledgerData.exportManifest.ledgerSnapshotId
      && ['账本.txt', '账本.json'].every(name => audioIndex.ledgerFiles[name].value === hash(ledger.entries.find(row => row.name === name).bytes)));
    const frozen = await source(), record = frozen.envelope.snapshot.records[0], asset = frozen.envelope.snapshot.audioAssets.find(row => row.audioId === record.audioId);
    // The original asset retains its storage key. Download names belong to the
    // frozen export ledger/index; export must not add those fields to sources.
    const exportedAsset = ledgerData.audioAssets.find(row => row.audioId === record.audioId && row.recordId === record.recordId);
    const indexedAsset = audioIndex.items.find(row => row.audioId === record.audioId && row.recordId === record.recordId);
    const manifestAsset = ledgerData.exportManifest.audioInventory.find(row => row.audioId === record.audioId && row.recordId === record.recordId);
    const originalFile = audio.entries.find(row => row.name === indexedAsset?.expectedFileName);
    const storedBinary = frozen.binary.find(row => row.key === asset?.storageKey);
    originalSourceCheck = { sourceAsset: asset, exportedAsset, indexedAsset, manifestAsset, storedBinary,
      downloaded: originalFile ? { name: originalFile.name, byteLength: originalFile.bytes.length, sha256: hash(originalFile.bytes) } : null };
    verify('downloaded original audio bytes match fresh IndexedDB and source metadata', !!asset && !!exportedAsset && !!indexedAsset && !!manifestAsset && !!originalFile && !!storedBinary
      && exportedAsset.sourceAttemptId === asset.sourceAttemptId && exportedAsset.sourceAttemptId === record.sourceAttemptId
      && exportedAsset.exportedFileName === indexedAsset.expectedFileName && manifestAsset.expectedFileName === indexedAsset.expectedFileName && indexedAsset.inclusion === 'included'
      && [asset.checksum.value, exportedAsset.checksum.value, indexedAsset.checksum.value, storedBinary.sha256, storedBinary.checksum].every(value => value === hash(originalFile.bytes))
      && [asset.byteLength, exportedAsset.byteLength, indexedAsset.byteLength, storedBinary.byteLength].every(value => value === originalFile.bytes.length), originalSourceCheck);
    await page.screenshot({ path: resolve(directory, 'both-packages-downloaded.png') });
    await page.reload(); await frame.locator('.vue-review-deck').waitFor(); await idle(frame); await openLocalExports(frame);
    const replayLedger = await download(frame, 'export-ledger', 'local-ledger-after-reload'), replayAudio = await download(frame, 'export-audio', 'local-audio-after-reload');
    verify('actual reload redownloads byte-identical frozen ledger and audio packages', hash(replayLedger.bytes) === hash(ledger.bytes) && hash(replayAudio.bytes) === hash(audio.bytes));
    const afterReplay = await source();
    verify('reload preserves original export operation IDs and batch identities', afterReplay.envelope.ledgerExport.operationId === frozen.envelope.ledgerExport.operationId
      && afterReplay.envelope.audioExport.operationId === frozen.envelope.audioExport.operationId && afterReplay.envelope.ledgerExport.exportSetId === frozen.envelope.ledgerExport.exportSetId);
    await frame.getByTestId('export-confirm').click(); await frame.waitForFunction(() => document.querySelector('[data-testid="export-card-confirm"]')?.dataset.phase === 'confirmed');
    beforeCleanup = await source();
    verify('explicit fixture confirmation stores one receipt for the verified downloaded batch', beforeCleanup.envelope.exportConfirmation.history.length === 1
      && beforeCleanup.envelope.exportConfirmation.exportSetId === audioIndex.exportSetId && beforeCleanup.envelope.exportConfirmation.ledgerSnapshotId === audioIndex.ledgerSnapshotId);
    await frame.getByTestId('export-cleanup').click(); await frame.getByTestId('cleanup-acknowledge').waitFor();
    verify('destructive cleanup requires a second explicit acknowledgement', await frame.getByTestId('cleanup-confirm').isDisabled());
    await frame.getByTestId('cleanup-cancel').click(); await frame.getByTestId('export-page').waitFor();
    verify('cancelling cleanup preserves every committed byte and all metadata', JSON.stringify(await source()) === JSON.stringify(beforeCleanup));
    await frame.getByTestId('export-cleanup').click(); await frame.getByTestId('cleanup-acknowledge').check(); await frame.getByTestId('cleanup-confirm').click();
    await frame.waitForFunction(() => document.querySelector('[data-testid="export-card-cleanup"]')?.dataset.phase === 'done'); cleaned = await source();
    verify('second explicit fixture action cleans only the previewed current-class objects', cleaned.envelope.audioCleanup.status === 'deleted_after_export'
      && cleaned.envelope.audioCleanup.confirmationMethod === 'user_confirmed_audio_cleanup'
      && cleaned.envelope.audioCleanup.objects.every(object => beforeCleanup.binary.some(row => row.key === object.key && row.sha256 === object.checksum.value)
        && !cleaned.binary.some(row => row.key === object.key)));
    verify('cleanup retains the source ledger first words edit history and export confirmation', JSON.stringify(cleaned.envelope.snapshot.records) === JSON.stringify(beforeCleanup.envelope.snapshot.records)
      && JSON.stringify(cleaned.envelope.exportConfirmation) === JSON.stringify(beforeCleanup.envelope.exportConfirmation)
      && cleaned.binary.some(row => row.key === cleaned.envelope.ledgerExport.archive.key)
      && cleaned.binary.some(row => row.key === cleaned.envelope.audioExport.index.key));
    verify('another actual captured classroom retains byte-identical sources', JSON.stringify(await frame.evaluate(readSource, preservedClassId)) === JSON.stringify(preserved));
    await page.screenshot({ path: resolve(directory, 'explicit-cleanup-completed.png') });
    await frame.getByTestId('export-back-workbench').click(); await frame.locator('.vue-review-deck').waitFor(); await frame.getByTestId('pilot-local-back').click(); await frame.getByTestId('pilot-class-list').waitFor();

    await openSharedExports(frame, origin, fixture.classroom.id);
    const shared = await download(frame, 'online-material-export-audio', 'online-shared-materials');
    sharedIndex = JSON.parse(new TextDecoder().decode(shared.entries.find(row => row.name === 'source-index.json').bytes));
    verify('shared export contains original first words and explicit incomplete-state provenance', sharedIndex.schema === 'kdl.online.material-export.v1'
      && sharedIndex.classId === fixture.classroom.id && sharedIndex.materials.some(row => typeof row.firstTranscript?.text === 'string')
      && sharedIndex.availability.completeness === 'partial_or_unknown');
    verify('shared exported original files match every listed byte length and SHA', sharedIndex.audioFiles.length > 0 && sharedIndex.audioFiles.every(file => {
      const entry = shared.entries.find(row => row.name === file.file); return entry && entry.bytes.length === file.byteLength && hash(entry.bytes) === file.sha256;
    }));
    await page.screenshot({ path: resolve(directory, 'shared-originals-exported.png') });
    permissionReader = await fixture.openPermissionReader(); const permissionFrame = permissionReader.frame;
    permissionFrame.page().on('pageerror', onError); permissionFrame.page().on('request', onRequest);
    await openSharedExports(permissionFrame, origin, fixture.classroom.id);
    const permissionDownloads = []; permissionFrame.page().on('download', value => permissionDownloads.push(value.suggestedFilename()));
    const responses = []; permissionFrame.page().on('response', response => { if (new URL(response.url()).pathname.startsWith('/api/')) responses.push({ status: response.status(), path: new URL(response.url()).pathname }); });
    await permissionReader.withdraw();
    const deniedResponse = permissionFrame.page().waitForResponse(response => new URL(response.url()).pathname.startsWith('/api/') && [401, 403, 404].includes(response.status()));
    await permissionFrame.getByTestId('online-material-export-audio').click(); await deniedResponse;
    // Authentication withdrawal can destroy the entire reader. Either removing
    // that protected export surface or showing a visible error is terminal; do
    // not depend on a specific translated login/connection message.
    await permissionFrame.waitForFunction(() => {
      if (!document.querySelector('[data-testid="online-material-export-audio"]')) return true;
      return [...document.querySelectorAll('[role="alert"]')].some(node => {
        const box = node.getBoundingClientRect(), style = getComputedStyle(node);
        return node.textContent.trim() && box.width > 0 && box.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
      });
    });
    verify('a fresh real permission withdrawal blocks cached shared export before downloading', responses.some(row => [401, 403, 404].includes(row.status)) && permissionDownloads.length === 0, responses);
    await permissionFrame.page().screenshot({ path: resolve(directory, 'fresh-permission-withdrawal.png') });
    await permissionReader.close(); permissionReader = null;
    while (await frame.getByTestId('online-materials-dialog').count()) { await frame.getByTestId('online-materials-close').click(); await idle(frame); }
    await frame.getByTestId('online-section-observe').click(); await frame.getByTestId('online-own-deck').waitFor();
    verify('all original exports and fixture cleanup avoid suppliers paid jobs and external traffic', errors.length === 0 && external.length === 0
      && !requests.some(row => row.method !== 'GET' && (/\/api\/v1\/asr\/jobs/.test(row.path) || /\/classify|\/followup/.test(row.path))));
    await writeFile(resolve(directory, 'report.json'), JSON.stringify({ passed: true, checks, sessionId, preservedClassId, downloads, requests, errors, external, sharedIndex, originalSourceCheck,
      cleanup: cleaned.envelope.audioCleanup, boundary: 'Real built Nuxt, native synthetic short capture, fictional manual first text, actual downloaded ZIPs and fresh IDB readbacks. Cleanup and role withdrawal affect only the isolated fictional fixture. No real recordings, provider, cloud, fees, device or user acceptance.' }, null, 2));
    return { checks, evidence: directory, sessionId, preservedClassId };
  } catch (failure) { await writeFile(resolve(directory, 'report.json'), JSON.stringify({ passed: false, checks, sessionId, preservedClassId, downloads, requests, errors, external, originalSourceCheck,
    failure: failure instanceof Error ? failure.message : String(failure) }, null, 2)); throw failure; }
  finally { await permissionReader?.close().catch(() => {}); page.off('request', onRequest); page.off('pageerror', onError); }
}
