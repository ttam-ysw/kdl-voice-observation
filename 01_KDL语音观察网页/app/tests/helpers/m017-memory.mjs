import assert from 'node:assert/strict';
import { createObservationService } from '../../data/observation-service.mjs';
import { createLedgerExportService } from '../../data/ledger-export.mjs';
import { checkSnapshot } from '../../data/contract.mjs';
import { inspectStoredZip } from '../../data/zip-archive.mjs';
import { DataError } from '../../data/value.mjs';
import { captureCancellationBaseline } from '../../data/capture-cancellation.mjs';

export function memoryStore() {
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
      checkSnapshot(next.snapshot, options.cancelCapture ? captureCancellationBaseline(previous, options.cancelCapture) : previous?.snapshot, options);
      assert.equal(next.receipts.length, (previous?.receipts.length ?? 0) + 1);
      for (const row of additions) if (rows.has(row.key)) throw new DataError('STORAGE_REQUEST_FAILED');
      envelopes.set(sessionId, structuredClone(next));
      for (const row of additions) rows.set(row.key, structuredClone(row));
      return true;
    },
    testRows: rows, testEnvelopes: envelopes,
    rowsFor(sessionId) { return new Map([...rows].filter(([, row]) => row.sessionId === sessionId).map(([key, row]) => [key, structuredClone(row)])); },
    envelopeFor(sessionId) { return copyEnvelope(envelopes.get(sessionId)); },
  };
}

export async function seed(store, schemaVersion) {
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
