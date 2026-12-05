import test from 'node:test';
import assert from 'node:assert/strict';
import { createObservationService } from '../data/observation-service.mjs';
import { createLedgerExportService } from '../data/ledger-export.mjs';
import { checkSnapshot } from '../data/contract.mjs';
import { inspectStoredZip } from '../data/zip-archive.mjs';
import { DataError } from '../data/value.mjs';

function memoryStore() {
  const envelopes = new Map(), rows = new Map();
  const stats = { exportByteReads: [], allByteReads: 0 };
  const copyEnvelope = value => value ? structuredClone(value) : null;
  return {
    stats,
    async listSessionIds() { return [...envelopes.keys()]; },
    async read(sessionId) {
      stats.allByteReads++;
      return { envelope: copyEnvelope(envelopes.get(sessionId)),
        blobs: new Map([...rows].filter(([, row]) => row.sessionId === sessionId).map(([key, row]) => [key, structuredClone(row)])) };
    },
    async readEnvelope(sessionId) { return copyEnvelope(envelopes.get(sessionId)); },
    async readBytes(sessionId, keys) {
      stats.exportByteReads.push([...keys]);
      assert(keys.every(key => key.startsWith(`export/${sessionId}/`)));
      return new Map(keys.filter(key => rows.has(key)).map(key => [key, structuredClone(rows.get(key))]));
    },
    async commit(sessionId, version, next, additions = [], options = {}) {
      const previous = envelopes.get(sessionId);
      if ((previous?.version ?? 0) !== version) return false;
      checkSnapshot(next.snapshot, previous?.snapshot, options);
      assert.equal(next.receipts.length, (previous?.receipts.length ?? 0) + 1);
      for (const row of additions) if (rows.has(row.key)) throw new DataError('STORAGE_REQUEST_FAILED');
      envelopes.set(sessionId, structuredClone(next));
      for (const row of additions) rows.set(row.key, structuredClone(row));
      return true;
    },
    rowsFor(sessionId) { return new Map([...rows].filter(([, row]) => row.sessionId === sessionId).map(([key, row]) => [key, structuredClone(row)])); },
    envelopeFor(sessionId) { return copyEnvelope(envelopes.get(sessionId)); },
  };
}

async function seed(store, schemaVersion) {
  const id = `m016-${schemaVersion.replace('.', '')}`;
  const data = createObservationService(store, { schemaVersion, now: (() => {
    let second = 0; return () => `2026-09-09T08:00:${String(second++).padStart(2, '0')}.000Z`;
  })() });
  await data.create(id, { observer: '虚构观察员', observationTarget: '虚构蓝3' }, 'create');
  await data.execute(id, { type: 'start', operationId: 'start' });
  const first = (await data.execute(id, { type: 'beginCapture', operationId: 'begin-1' })).result;
  const bytes = new Uint8Array([82, 73, 70, 70, 77, 48, 49, 54, 1, 2, 3, 4]);
  await data.execute(id, { type: 'stageAudio', operationId: 'stage-1', ...first, bytes,
    metadata: { endReason: 'released', audioIntegrity: 'complete', durationMs: 1200, mimeType: 'audio/wav', fileExtension: 'wav' } });
  await data.execute(id, { type: 'verifyAudio', operationId: 'verify-1', ...first });
  await data.execute(id, { type: 'asrResult', operationId: 'asr-1', ...first, text: '  虚构蓝3完成一次传接球。  ', expectedAsrGeneration: 0 });
  let snapshot = await data.read(id), record = snapshot.records[0];
  await data.execute(id, { type: 'edit', operationId: 'edit-1', recordId: record.recordId,
    expectedRevisionCount: record.revisionHistory.length, text: '虚构蓝3抬头后完成一次传接球。' });
  snapshot = await data.read(id); record = snapshot.records[0];
  await data.execute(id, { type: 'revoke', operationId: 'revoke-1', recordId: record.recordId,
    expectedRevisionCount: record.revisionHistory.length });
  const second = (await data.execute(id, { type: 'beginCapture', operationId: 'begin-2' })).result;
  await data.execute(id, { type: 'captureUnavailable', operationId: 'missing-2', ...second, endReason: 'start_failed' });
  await data.execute(id, { type: 'manualText', operationId: 'manual-2', ...second, text: '虚构手打记录', confirmed: true, confirmedAudioMissing: true });
  await data.execute(id, { type: 'end', operationId: 'end' });
  return { id, data, before: await data.read(id), originalRows: store.rowsFor(id) };
}

for (const schemaVersion of ['1.3', '1.4']) test(`M016 ${schemaVersion}: real ZIP bytes freeze, retry and reopen without reading original audio`, async () => {
  const store = memoryStore(), seeded = await seed(store, schemaVersion);
  const readsBefore = store.stats.allByteReads;
  let tick = 30;
  const exports = createLedgerExportService(store, { now: () => `2026-09-09T08:01:${String(tick++).padStart(2, '0')}.000Z` });
  const [left, right] = await Promise.all([exports.prepare(seeded.id, 'operation-left'), exports.prepare(seeded.id, 'operation-right')]);
  const winner = left.conflict ? right : left, loser = left.conflict ? left : right;
  assert.equal(winner.phase, 'frozen'); assert.equal(loser.conflict, true);
  assert.equal(store.envelopeFor(seeded.id).ledgerExport.runtime.history.length, 1);
  assert.equal(store.stats.allByteReads, readsBefore, 'ledger export must not call the all-byte/original-audio read path');
  assert(store.stats.exportByteReads.flat().every(key => key.startsWith(`export/${seeded.id}/`)));
  const archive = winner.archiveBytes.slice(), entries = inspectStoredZip(archive);
  assert.deepEqual(entries.map(entry => entry.name), ['账本.txt', '账本.json']);
  const ledger = JSON.parse(new TextDecoder().decode(entries[1].bytes));
  assert.equal(ledger.protocolVersion, schemaVersion === '1.4' ? 'M014-1' : 'M006-1');
  assert.equal(ledger.records[0].rawText, '  虚构蓝3完成一次传接球。  ');
  assert.equal(ledger.records[0].editedText, '虚构蓝3抬头后完成一次传接球。');
  assert.equal(ledger.records[0].revoked, true);
  assert.equal(ledger.records[0].revisionHistory.length, 2);
  assert.equal(ledger.records[1].audioId, null);
  assert.equal(ledger.exportManifest.audioInventory[1].evidenceStatus, 'missing_by_confirmed_exception');
  assert(!new TextDecoder().decode(entries[0].bytes).includes('\r'));

  const failed = await exports.markFailure(seeded.id, winner.operationId);
  assert.equal(failed.phase, 'failed');
  const retried = await exports.prepare(seeded.id, winner.operationId);
  assert.equal(retried.phase, 'frozen'); assert.deepEqual(retried.archiveBytes, archive);
  const handed = await exports.markHandedOff(seeded.id, winner.operationId);
  assert.equal(handed.phase, 'handed-off');
  const reopened = createLedgerExportService(store);
  assert.equal((await reopened.inspect(seeded.id, { recovered: true })).phase, 'handed-off');
  assert.deepEqual((await reopened.archive(seeded.id, winner.operationId)).archiveBytes, archive);

  const after = store.envelopeFor(seeded.id).snapshot;
  assert.deepEqual(after, seeded.before);
  const originalAfter = store.rowsFor(seeded.id);
  for (const [key, row] of seeded.originalRows) {
    assert.deepEqual(originalAfter.get(key), row, `original row changed: ${key}`);
  }
});

test('M016 refuses non-ended classrooms and never creates an export batch', async () => {
  const store = memoryStore(), data = createObservationService(store, { schemaVersion: '1.4' });
  await data.create('m016-open', { observer: '虚构观察员', observationTarget: '虚构黄2' }, 'create');
  await data.execute('m016-open', { type: 'start', operationId: 'start' });
  const exports = createLedgerExportService(store);
  await assert.rejects(exports.prepare('m016-open', 'operation'), error => error.code === 'SESSION_NOT_ENDED');
  assert.equal(store.envelopeFor('m016-open').ledgerExport, undefined);
});
