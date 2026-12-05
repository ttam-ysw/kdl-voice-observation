import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createAliyunProvider, parseProviderResponse } from '../../backend/asr/aliyun.mjs';
import { allowedEndpoint } from '../../config/asr.mjs';
import { config, KEY, TOKEN, listen, close } from './helpers.mjs';

const success = (text = '  黄三没有传球，不对，是蓝三没有传球。\n') => ({
  request_id: 'fictional-provider-001', output: { text, sentence: { sentence_end: true } }, usage: { duration: 1.2 },
});
const audio = { bytes: Buffer.from('fictional-test-bytes'), mimeType: 'audio/webm', format: 'webm' };

async function upstream(t, handler, { timeoutMs = 2000 } = {}) {
  let calls = 0;
  const server = http.createServer(handler);
  const port = await listen(server);
  t.after(() => close(server));
  const provider = createAliyunProvider(config(), { timeoutMs, request: (url, options, callback) => {
    calls++;
    assert.equal(url.protocol, 'https:');
    assert.equal(url.hostname, 'dashscope.aliyuncs.com');
    assert.equal(options.rejectUnauthorized, true);
    assert.equal(options.agent, false);
    return http.request(new URL(`http://127.0.0.1:${port}${url.pathname}`), options, callback);
  } });
  return { provider, calls: () => calls };
}
test('independent HTTP upstream receives only audio/allowed parameters; exact final text is preserved', async (t) => {
  let received;
  const mock = await upstream(t, (req, res) => {
    assert.equal(req.headers.authorization, `Bearer ${KEY}`);
    assert.equal(req.headers['x-dashscope-sse'], 'disable');
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      received = JSON.parse(Buffer.concat(chunks));
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(success()));
    });
  });
  const result = await mock.provider(audio);
  assert.deepEqual(received, { model: 'qwen-audio-3.0-asr-flash', input: { messages: [{ role: 'user',
    content: [{ type: 'input_audio', input_audio: { data: `data:audio/webm;base64,${audio.bytes.toString('base64')}` } }] }] },
  parameters: { format: 'webm', language_hints: ['zh'] } });
  assert.equal(result.text, success().output.text);
  assert.equal(result.providerRequestId, 'fictional-provider-001');
  assert.equal(result.usageDurationSeconds, 1.2);
  assert.equal(mock.calls(), 1);
});
for (const [status, code] of [[301, 'UPSTREAM_REDIRECT'], [401, 'UPSTREAM_AUTH'], [403, 'UPSTREAM_AUTH'],
  [429, 'UPSTREAM_RATE_LIMIT'], [500, 'UPSTREAM_ERROR']]) {
  test(`HTTP ${status}: safe error, no leaked body and no retry/redirect`, async (t) => {
    const mock = await upstream(t, (_req, res) => {
      res.writeHead(status, { 'content-type': 'application/json', location: 'http://127.0.0.1/private' });
      res.end(JSON.stringify({ secret: KEY, text: 'private-transcript-marker' }));
    });
    await assert.rejects(mock.provider(audio), (error) => {
      assert.equal(error.code, code);
      assert.equal(error.outcome, 'responded');
      assert.ok(!JSON.stringify(error).includes(KEY));
      return true;
    });
    assert.equal(mock.calls(), 1);
  });
}
test('deadline and network disconnect remain unknown without automatic retry', async (t) => {
  for (const disconnect of [false, true]) {
    const mock = await upstream(t, (req) => { if (disconnect) req.socket.destroy(); }, { timeoutMs: 50 });
    await assert.rejects(mock.provider(audio), { code: disconnect ? 'UPSTREAM_NETWORK' : 'UPSTREAM_TIMEOUT', outcome: 'unknown' });
    assert.equal(mock.calls(), 1);
  }
});
test('cancellation closes an in-flight upstream and does not retry', async (t) => {
  const mock = await upstream(t, () => {});
  const controller = new AbortController();
  const result = mock.provider(audio, controller.signal);
  controller.abort();
  await assert.rejects(result, { code: 'CANCELLED', outcome: 'unknown' });
  assert.equal(mock.calls(), 1);
});
test('oversize, wrong content type and compressed responses fail without retaining body', async (t) => {
  for (const [headers, body, code] of [
    [{ 'content-type': 'application/json', 'content-length': '300000' }, '', 'UPSTREAM_TOO_LARGE'],
    [{ 'content-type': 'application/json' }, 'x'.repeat(270000), 'UPSTREAM_TOO_LARGE'],
    [{ 'content-type': 'text/event-stream' }, 'data: {}', 'UPSTREAM_INVALID'],
    [{ 'content-type': 'application/json', 'content-encoding': 'gzip' }, '', 'UPSTREAM_INVALID'],
  ]) {
    const mock = await upstream(t, (_req, res) => { res.writeHead(200, headers); res.end(body); });
    await assert.rejects(mock.provider(audio), { code });
  }
});
test('empty, partial, invalid, sensitive, malformed UTF-8 and missing request ID never become success', async (t) => {
  for (const [body, code] of [
    [JSON.stringify(success(' \n')), 'UPSTREAM_EMPTY'],
    [JSON.stringify({ ...success(), output: { text: 'partial', sentence: { sentence_end: false } } }), 'UPSTREAM_NOT_FINAL'],
    [JSON.stringify(success(KEY)), 'SENSITIVE_RESPONSE'],
    [JSON.stringify(success(TOKEN)), 'SENSITIVE_RESPONSE'],
    [JSON.stringify({ ...success(), request_id: undefined }), 'UPSTREAM_INVALID'],
    [JSON.stringify({ ...success(), output: { text: 'unmarked partial' } }), 'UPSTREAM_NOT_FINAL'],
    ['not-json', 'UPSTREAM_INVALID'],
  ]) assert.throws(() => parseProviderResponse(body, [KEY, TOKEN]), { code });
  const mock = await upstream(t, (_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(Buffer.from([0xff, 0xfe]));
  });
  await assert.rejects(mock.provider(audio), { code: 'UPSTREAM_INVALID' });
});
test('endpoint allowlist rejects foreign region, arbitrary host/URL/userinfo/port/query/redirect targets', () => {
  const path = '/api/v1/services/aigc/multimodal-generation/generation';
  for (const prefix of ['http://dashscope.aliyuncs.com', 'https://dashscope-intl.aliyuncs.com',
    'https://dashscope.aliyuncs.com.evil.example', 'https://127.0.0.1', 'https://user@dashscope.aliyuncs.com',
    'https://dashscope.aliyuncs.com:444']) assert.equal(allowedEndpoint(prefix + path), false);
  assert.equal(allowedEndpoint(`https://dashscope.aliyuncs.com${path}?key=x`), false);
  assert.equal(allowedEndpoint(`https://safe-space.cn-beijing.maas.aliyuncs.com${path}`), true);
  assert.equal(config({ KDL_ASR_REGION: 'ap-southeast-1' }).ready, false);
  assert.equal(config({ KDL_ASR_API_KEY: '' }).ready, false);
  assert.equal(config({ KDL_ASR_CLIENT_TOKEN: KEY }).ready, false);
  assert.equal(config({ KDL_ASR_WORKSPACE_ID: 'evil.example/' }).ready, false);
});
