import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createDoubaoProvider } from '../../backend/asr/doubao.mjs';
import { asrConfiguration, allowedDoubaoEndpoint, DOUBAO_MODEL } from '../../config/asr.mjs';
import { KEY, TOKEN, listen, close } from '../m013/helpers.mjs';

const audio = { bytes: Buffer.from('fictional-wav-bytes'), mimeType: 'audio/wav', format: 'wav' };
const environment = { KDL_ASR_ENABLE: '1', KDL_ASR_PROVIDER: 'doubao', KDL_ASR_MODEL: DOUBAO_MODEL,
  KDL_DOUBAO_API_KEY: KEY, KDL_ASR_CLIENT_TOKEN: TOKEN, KDL_ASR_AUDIO_MODE: 'wav',
  KDL_DOUBAO_BOOSTING_TABLE_ID: 'kdl-sports-v2', KDL_ASR_FFMPEG: process.env.KDL_ASR_FFMPEG,
  KDL_ASR_FFPROBE: process.env.KDL_ASR_FFPROBE };

async function mockProvider(t, handler) {
  const server = http.createServer(handler), port = await listen(server);
  t.after(() => close(server));
  const configuration = asrConfiguration(environment);
  assert.equal(configuration.ready, true);
  const provider = createDoubaoProvider(configuration, { uuid: () => '11111111-2222-4333-8444-555555555555',
    sleep: async () => {}, request: (url, options, callback) => http.request(
      new URL(`http://127.0.0.1:${port}${url.pathname}`), options, callback) });
  return { provider, configuration };
}

test('Doubao 2.0 submits exact audio, Mandarin hint and platform hotword table, then polls final text', async t => {
  let calls = 0, submitted;
  const mock = await mockProvider(t, (req, res) => {
    calls++;
    assert.equal(req.headers['x-api-key'], KEY);
    assert.equal(req.headers['x-api-resource-id'], 'volc.seedasr.auc');
    assert.equal(req.headers['x-api-request-id'], '11111111-2222-4333-8444-555555555555');
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString());
      res.setHeader('content-type', 'application/json');
      res.setHeader('x-api-status-code', '20000000');
      res.setHeader('x-tt-logid', 'fictional-log-id');
      if (req.url.endsWith('/submit')) {
        submitted = body; res.end('{}');
      } else res.end(JSON.stringify({ audio_info: { duration: 1234 }, result: { text: '全体验中完成三步上篮。' } }));
    });
  });
  const result = await mock.provider(audio);
  assert.equal(calls, 2);
  assert.deepEqual(submitted, { user: { uid: 'kdl-observation-local' },
    audio: { data: audio.bytes.toString('base64'), format: 'wav', language: 'zh-CN' },
    request: { model_name: 'bigmodel', enable_itn: true, enable_punc: true, show_utterances: true,
      boosting_table_id: 'kdl-sports-v2' } });
  assert.equal(result.text, '全体验中完成三步上篮。');
  assert.equal(result.providerRequestId, '11111111-2222-4333-8444-555555555555');
  assert.equal(result.providerLogId, 'fictional-log-id');
  assert.equal(result.usageDurationSeconds, 1.234);
});

test('Doubao queued response is polled and provider failures stay explicit', async t => {
  let query = 0;
  const mock = await mockProvider(t, (req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url.endsWith('/submit')) res.setHeader('x-api-status-code', '20000000');
    else res.setHeader('x-api-status-code', ++query === 1 ? '20000002' : '20000003');
    res.end('{}');
  });
  await assert.rejects(mock.provider(audio), { code: 'UPSTREAM_ERROR' });
  assert.equal(query, 2);
});

test('Doubao endpoint allowlist rejects alternate hosts, paths and query strings', () => {
  assert.equal(allowedDoubaoEndpoint('https://openspeech.bytedance.com/api/v3/auc/bigmodel/submit', 'submit'), true);
  for (const url of ['http://openspeech.bytedance.com/api/v3/auc/bigmodel/submit',
    'https://openspeech.bytedance.com.evil.test/api/v3/auc/bigmodel/submit',
    'https://openspeech.bytedance.com/api/v3/auc/bigmodel/recognize/flash',
    'https://openspeech.bytedance.com/api/v3/auc/bigmodel/submit?key=x']) {
    assert.equal(allowedDoubaoEndpoint(url, 'submit'), false);
  }
});
