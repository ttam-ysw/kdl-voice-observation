// Fictional process fixture only. No production flag installs a fake provider.
import http from 'node:http';
import { once } from 'node:events';
import { readFile, appendFile } from 'node:fs/promises';
import { asrConfiguration, ASR_LIMITS } from '../../config/asr.mjs';
import { createJobManager } from '../../backend/core/asr-jobs.mjs';
import { openAsrJournal } from '../../backend/core/asr-journal.mjs';
import { AsrError } from '../../backend/core/asr-contract.mjs';

const settings = JSON.parse(await readFile(process.argv[2], 'utf8'));
const send = value => process.send?.(value);
let manager, journal, server, writeBlocked = false, providerCalls = 0, networkCalls = 0;
const pending = new Set();
globalThis.fetch = async () => { networkCalls++; throw Error('FIXTURE_EXTERNAL_NETWORK_FORBIDDEN'); };
try {
  // Acquire the real lifetime owner before a manager or provider is constructed.
  journal = await openAsrJournal({ directory: settings.directory });
  const port = new Proxy(journal, { get(target, key) {
    if (key === 'write') return record => { if (writeBlocked) throw Object.assign(Error('ASR_JOURNAL_INVALID'), { code: 'ASR_JOURNAL_INVALID' }); return target.write(record); };
    const value = Reflect.get(target, key, target); return typeof value === 'function' ? value.bind(target) : value;
  } });
  manager = createJobManager({ configuration: asrConfiguration({}), journal: port, team: true,
    limits: { ...ASR_LIMITS, concurrency: 1 },
    validateAudio: async (bytes, metadata) => ({ bytes: Buffer.from(bytes), mimeType: 'audio/pcm', format: 'pcm', evidence: {
      sourceSha256: metadata.sourceSha256, sourceBytes: metadata.byteLength, sourceMimeType: metadata.mimeType,
      codec: 'synthetic-opus', measuredDurationMs: metadata.durationMs, durationDeltaMs: 0, durationToleranceMs: 150,
      converted: false, uploadSha256: metadata.sourceSha256, uploadBytes: bytes.length, uploadFormat: 'pcm',
    } }),
    transcribe: async () => {
      providerCalls++; await appendFile(settings.providerEvents, JSON.stringify({ pid: process.pid, event: 'fictional-provider-submit', sequence: providerCalls }) + '\n');
      send({ type: 'provider', pid: process.pid, providerCalls });
      if (settings.mode === 'hold') await new Promise(done => pending.add(done));
      if (settings.mode === 'unknown') throw new AsrError('UPSTREAM_NETWORK', 'unknown');
      return { text: '虚构持久首次转写😀', providerRequestId: 'fictional-provider-request', usageDurationSeconds: 1.2, upstreamLatencyMs: 1 };
    } });
  send({ type: 'manager-created' });
  server = http.createServer((_req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ pid: process.pid, ...manager.drainStatus() })); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  send({ type: 'ready', pid: process.pid, port: server.address().port, instanceId: manager.instanceId, durable: manager.durable, status: manager.drainStatus() });
  process.on('message', message => { void action(message); });
} catch (error) {
  journal?.close(); send({ type: 'startup-error', code: error.code ?? error.message, providerCalls, networkCalls }); process.exitCode = 1; process.disconnect();
}
async function action(message) {
  try {
    let value;
    if (message.action === 'reserve') value = manager.reserve(message.metadata, message.owner ?? 'alice');
    else if (message.action === 'submit') value = manager.submit(message.ticket, Buffer.from(message.audioBase64, 'base64'));
    else if (message.action === 'query') value = manager.query(message.ticket);
    else if (message.action === 'stats') value = { ...manager.stats(), ...manager.drainStatus(), providerCalls, networkCalls };
    else if (message.action === 'begin-drain') value = manager.beginDrain();
    else if (message.action === 'drain') value = await manager.drain({ timeoutMs: message.timeoutMs ?? 1000 });
    else if (message.action === 'close') { manager.close(); value = manager.drainStatus(); }
    else if (message.action === 'release') { for (const done of pending) done(); pending.clear(); value = { released: true }; }
    else if (message.action === 'write-fault') { writeBlocked = Boolean(message.enabled); value = { writeBlocked }; }
    else if (message.action === 'flush') value = manager.flushPersistence();
    else if (message.action === 'stop') {
      await manager.drain({ timeoutMs: message.timeoutMs ?? 2000 }); manager.close();
      await new Promise(done => server.close(done)); value = { ...manager.drainStatus(), providerCalls, networkCalls };
      send({ type: 'reply', id: message.id, value }); process.disconnect(); return;
    } else throw Error('FIXTURE_ACTION_INVALID');
    send({ type: 'reply', id: message.id, value });
  } catch (error) { send({ type: 'reply', id: message.id, error: { code: error.code ?? error.message, outcome: error.outcome }, status: manager?.drainStatus() }); }
}
