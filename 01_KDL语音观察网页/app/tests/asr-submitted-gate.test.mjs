import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createDoubaoProvider } from '../backend/asr/doubao.mjs';
import { createJobManager } from '../backend/asr/jobs.mjs';
import { AsrError } from '../backend/asr/contract.mjs';
import { asrConfiguration, DOUBAO_MODEL } from '../config/asr.mjs';
import { KEY, TOKEN, listen, close, metadata, until } from './m013/helpers.mjs';

const requestId = '11111111-2222-4333-8444-555555555555';
const audio = { bytes: Buffer.from('SYNTHETIC_DOUBAO_GATE_AUDIO'), mimeType: 'audio/wav', format: 'wav' };
async function fixture(t, requestGate) {
  const requests = [], gates = [], generated = [];
  const server = http.createServer((req, res) => {
    const chunks = []; req.on('data', chunk => chunks.push(chunk)); req.on('end', () => {
      requests.push({ path: req.url, requestId: req.headers['x-api-request-id'], body: JSON.parse(Buffer.concat(chunks)) });
      res.setHeader('content-type', 'application/json'); res.setHeader('x-api-status-code', '20000000');
      res.end(req.url.endsWith('/submit') ? '{}' : JSON.stringify({ result: { text: '虚构供应商最终文字' }, audio_info: { duration: 1200 } }));
    });
  }); const port = await listen(server); t.after(() => close(server));
  const configuration = { ...asrConfiguration({ KDL_ASR_ENABLE: '1', KDL_ASR_PROVIDER: 'doubao', KDL_ASR_MODEL: DOUBAO_MODEL,
    KDL_DOUBAO_API_KEY: KEY, KDL_ASR_CLIENT_TOKEN: TOKEN, KDL_ASR_AUDIO_MODE: 'wav', KDL_ASR_HOTWORDS_ENABLE: '0' }), ready: true, code: null };
  const provider = createDoubaoProvider(configuration, { uuid() { generated.push(requestId); return requestId; }, sleep: async () => {},
    requestGate: async context => { gates.push(context.kind); await requestGate?.(context); },
    request: (url, options, callback) => http.request(new URL(`http://127.0.0.1:${port}${url.pathname}`), options, callback) });
  return { provider, configuration, requests, gates, generated };
}

test('denied pre-submit admission stays not_sent and never sends a fake provider request', async t => {
  const f = await fixture(t, () => { throw new AsrError('ASR_DISABLED'); });
  await assert.rejects(f.provider(audio), { code: 'ASR_DISABLED', outcome: 'not_sent' });
  assert.deepEqual(f.gates, ['submit']); assert.equal(f.requests.length, 0); assert.equal(f.generated.length, 1);
});

for (const code of ['ASR_DISABLED', 'UNAUTHORIZED', 'CANCELLED']) test(`after accepted submit, ${code} query denial remains unknown without a second submit`, async t => {
  const f = await fixture(t, context => { if (context.kind === 'query') throw new AsrError(code); });
  await assert.rejects(f.provider(audio, undefined, { owner: 'alice' }), { code, outcome: 'unknown' });
  assert.deepEqual(f.gates, ['submit', 'query']); assert.deepEqual(f.requests.map(row => row.path.split('/').at(-1)), ['submit']);
  assert.equal(f.requests[0].requestId, requestId); assert.equal(f.generated.length, 1);
});

test('unexpected query gate failure is sanitized as unknown after provider acceptance', async t => {
  const f = await fixture(t, context => { if (context.kind === 'query') throw Error('SYNTHETIC_INTERNAL_GATE_DETAIL'); });
  await assert.rejects(f.provider(audio), error => error.code === 'INTERNAL_ERROR' && error.outcome === 'unknown' && !error.message.includes('DETAIL'));
  assert.equal(f.requests.length, 1); assert.equal(f.generated.length, 1);
});

test('successful submit and query still share exactly one provider request identity', async t => {
  const f = await fixture(t); const result = await f.provider(audio, undefined, { owner: 'alice' });
  assert.equal(result.text, '虚构供应商最终文字'); assert.equal(result.providerRequestId, requestId); assert.equal(result.usageDurationSeconds, 1.2);
  assert.deepEqual(f.requests.map(row => row.requestId), [requestId, requestId]); assert.deepEqual(f.gates, ['submit', 'query']);
  assert.equal(f.generated.length, 1);
});

test('manager exposes post-submit query denial as terminal unknown and duplicate upload cannot bill again', async t => {
  const f = await fixture(t, context => { if (context.kind === 'query') throw new AsrError('ASR_DISABLED'); });
  const manager = createJobManager({ configuration: f.configuration, validateAudio: async bytes => ({ ...audio, bytes: Buffer.from(bytes), evidence: {} }), transcribe: f.provider });
  t.after(() => manager.close()); const input = metadata(manager.instanceId, audio.bytes), job = manager.reserve(input, 'alice');
  manager.submit(job.ticket, audio.bytes); await until(() => manager.query(job.ticket).state === 'failed');
  const final = manager.query(job.ticket); assert.equal(final.outcome, 'unknown'); assert.equal(final.error.code, 'ASR_DISABLED'); assert.equal(final.automaticRetry, false);
  assert.equal(manager.submit(job.ticket, audio.bytes).ticket, job.ticket); assert.equal(manager.reserve(input, 'alice').ticket, job.ticket);
  assert.equal(f.requests.length, 1); assert.equal(f.generated.length, 1);
});
