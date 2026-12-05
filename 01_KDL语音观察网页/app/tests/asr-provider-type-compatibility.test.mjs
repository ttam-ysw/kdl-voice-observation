import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import * as aliyun from '../backend/asr/aliyun.mjs';
import * as doubao from '../backend/asr/doubao.mjs';
import * as audio from '../backend/asr/audio.mjs';
import * as diagnostics from '../backend/asr/audio-diagnostics.mjs';
import { asrConfiguration } from '../config/asr.mjs';
import { sha256 } from '../backend/asr/contract.mjs';

// Fixed sources were captured before this typing batch. No provider socket is opened.
const directory = process.env.KDL_ASR_SERVICES_PRE_TYPES_DIR;
const baselineHashes = {
  aliyun: 'd636d87115620de2e988c666dcc805b16b7355f2850228aba089c4983a128b5b',
  doubao: '0de4e9cae3bd2e7f8063e4a9b8e7050cfd1c9ecd8b07b1253b7ba1ad983cf777',
  audio: 'b55b7a347504c8c3893d4866be4f3db46147b769c890cbfd9e0caebb56481300',
  'audio-diagnostics': '3e85d67effe9b97e981ca12db9d942950bce5df5b3e30908b53bc02b1a25e567',
};
const cache = new Map();
async function baseline(name) {
  if (cache.has(name)) return cache.get(name);
  const bytes = await readFile(resolve(directory, `${baselineHashes[name]}.bin`));
  assert.equal(sha256(bytes), baselineHashes[name], `${name} baseline must be the captured original`);
  let source = bytes.toString('utf8');
  for (const path of ['../../config/asr.mjs', './contract.mjs']) {
    const target = path === './contract.mjs' ? '../backend/asr/contract.mjs' : '../config/asr.mjs';
    source = source.replaceAll(`'${path}'`, `'${new URL(target, import.meta.url).href}'`);
  }
  if (name === 'audio-diagnostics') source = source.replace("'./audio.mjs'", JSON.stringify((await baseline('audio')).url));
  const url = `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
  const result = { module: await import(url), url };
  cache.set(name, result);
  return result;
}
const enabled = { skip: !directory && 'KDL_ASR_SERVICES_PRE_TYPES_DIR is required for captured-source comparison' };
const key = 'FICTIONAL_PROVIDER_TEST_KEY_0123456789';
const token = 'FICTIONAL_CLIENT_TEST_TOKEN_0123456789';
function configuration(provider) {
  return asrConfiguration({ KDL_ASR_ENABLE: '1', KDL_ASR_PROVIDER: provider,
    KDL_ASR_API_KEY: key, KDL_DOUBAO_API_KEY: key, KDL_ASR_CLIENT_TOKEN: token,
    KDL_ASR_HOTWORDS_ENABLE: '0', KDL_ASR_AUDIO_MODE: provider === 'doubao' ? 'wav' : 'direct',
    KDL_ASR_FFMPEG: process.execPath, KDL_ASR_FFPROBE: process.execPath });
}
const providerAudio = { bytes: Buffer.from('fictional source bytes'), mimeType: 'audio/wav', format: 'wav' };
function outcome(fn) {
  try { return { value: fn() }; }
  catch (error) { return { error: { name: error.name, message: error.message, code: error.code, status: error.status, outcome: error.outcome } }; }
}
async function asyncOutcome(fn) {
  try {
    const { upstreamLatencyMs, ...value } = await fn();
    assert.ok(Number.isInteger(upstreamLatencyMs) && upstreamLatencyMs >= 0);
    return { value };
  } catch (error) { return { error: { name: error.name, message: error.message, code: error.code, status: error.status, outcome: error.outcome } }; }
}
function transport(replies) {
  const calls = [];
  return { calls, request(url, options, callback) {
    const request = new EventEmitter();
    request.destroy = () => {};
    request.setTimeout = () => request;
    request.end = body => {
      calls.push({ url: url.href, options, body: JSON.parse(body) });
      const reply = replies[calls.length - 1];
      assert.ok(reply, 'provider must not submit or poll beyond the declared mock responses');
      queueMicrotask(() => {
        if (reply.disconnect) { request.emit('error', Error('fictional disconnect')); return; }
        const response = new EventEmitter();
        response.statusCode = reply.status ?? 200;
        response.headers = { 'content-type': 'application/json', ...reply.headers };
        response.destroy = () => {};
        callback(response);
        response.emit('data', Buffer.from(reply.raw ?? JSON.stringify(reply.body ?? {})));
        response.emit('end');
      });
    };
    return request;
  } };
}

test('Aliyun captured parser and payload preserve finality, primitive JSON, usage, leakage and errors', enabled, async () => {
  const old = (await baseline('aliyun')).module;
  const good = { request_id: 'fictional-request-1', output: { text: '  首次文字不修订。\n', sentence: { sentence_end: true } }, usage: { duration: 1.25 } };
  const cases = [good, null, [], false, { ...good, code: 'bad' }, { ...good, output: 'string' },
    { ...good, output: { ...good.output, is_final: false } },
    { ...good, output: { ...good.output, sentence: null } },
    { ...good, output: { ...good.output, sentences: [null] } },
    { ...good, output: { ...good.output, sentences: [false] } },
    { ...good, output: { ...good.output, sentences: [{ sentence_end: false }] } },
    { ...good, output: { ...good.output, text: ' \n' } }, { ...good, request_id: 'bad id' },
    ...[null, false, 'text', [], {}, { duration: -1 }, { duration: '1.25' }, { duration: 3600 }, { duration: 3600.1 }].map(usage => ({ ...good, usage })),
    { ...good, output: { ...good.output, text: key } }];
  for (const value of cases) {
    const body = JSON.stringify(value);
    assert.deepEqual(outcome(() => aliyun.parseProviderResponse(body, [key, token])),
      outcome(() => old.parseProviderResponse(body, [key, token])));
  }
  assert.deepEqual(outcome(() => aliyun.parseProviderResponse('invalid', [])), outcome(() => old.parseProviderResponse('invalid', [])));
  for (const config of [undefined, configuration('aliyun'), { ...configuration('aliyun'), hotwords: { enabled: true, vocabulary: { '全体验': 3 } } }]) {
    assert.deepEqual(aliyun.providerPayload(providerAudio, config), old.providerPayload(providerAudio, config));
  }
});

test('provider transports preserve exact endpoints, headers, submission count, polling gates and safe failures', enabled, async () => {
  for (const provider of ['aliyun', 'doubao']) {
    const original = (await baseline(provider)).module;
    const factoryName = provider === 'aliyun' ? 'createAliyunProvider' : 'createDoubaoProvider';
    const latest = provider === 'aliyun' ? aliyun : doubao;
    const successful = provider === 'aliyun'
      ? [{ body: { request_id: 'fictional-request-1', output: { text: '原文。', sentence: { sentence_end: true } }, usage: { duration: 1 } } }]
      : [{ headers: { 'x-api-status-code': '20000000' } },
        { headers: { 'x-api-status-code': '20000002' } },
        { headers: { 'x-api-status-code': '20000000', 'x-tt-logid': 'fictional-log' }, body: { result: { text: '原文。', additions: { duration: '1234' } } } }];
    const sequences = [successful, [{ status: 301 }], [{ status: 401 }], [{ status: 429 }], [{ disconnect: true }],
      provider === 'aliyun' ? [{ raw: 'invalid' }] : [{ headers: { 'x-api-status-code': '20000000' } }, { headers: { 'x-api-status-code': '55000031' } }]];
    for (const replies of sequences) {
      const states = [];
      for (const implementation of [original, latest]) {
        const mock = transport(replies), gates = [];
        const transcribe = implementation[factoryName](configuration(provider), { request: mock.request,
          uuid: () => '11111111-2222-4333-8444-555555555555', sleep: async () => {},
          requestGate: event => { gates.push({ owner: event.owner, kind: event.kind, hasDeadline: Number.isFinite(event.deadline) }); } });
        states.push({ result: await asyncOutcome(() => transcribe(providerAudio, undefined, { owner: 'fictional-owner' })), calls: mock.calls, gates });
      }
      assert.deepEqual(states[1], states[0]);
    }
  }
});

test('captured decoder cleanup, limits, diagnostic categories and abort behavior remain unchanged', enabled, async () => {
  const original = (await baseline('audio')).module;
  for (const [args, options] of [
    [['-e', 'process.stdout.write(Buffer.from("fictional decoded bytes"))'], {}],
    [['-e', 'process.stdout.write(Buffer.alloc(2000))'], { maxOutput: 100 }],
    [['-e', 'process.stderr.write("EBML header invalid private-tag");process.exit(1)'], {}],
    [['-e', 'process.stdin.resume();setInterval(()=>{},1000)'], { timeoutMs: 80 }],
  ]) {
    const results = [];
    for (const implementation of [original, audio]) {
      const stages = [];
      let result;
      try { result = { bytes: (await implementation.runDecoder(process.execPath, args, Buffer.from('fictional input'), { ...options, onDiagnostic: stage => stages.push(stage), phase: 'fixture' })).toString('hex') }; }
      catch (error) { result = { code: error.code, outcome: error.outcome }; }
      results.push({ result, stages });
    }
    assert.deepEqual(results[1], results[0]);
  }
  const controller = new AbortController(); controller.abort();
  for (const implementation of [original, audio]) await assert.rejects(implementation.runDecoder(process.execPath, [], Buffer.alloc(0), { signal: controller.signal }), { code: 'CANCELLED' });
  const text = `EBML opus error file ended prematurely header missing private-tag ${key}`;
  assert.deepEqual(audio.decoderMessageCodes(text), original.decoderMessageCodes(text));
  assert.equal(JSON.stringify(audio.decoderMessageCodes(text)).includes('private-tag'), false);
});

test('generated silent audio, original bytes, PCM transport and diagnostic six-attempt cap match captured sources', {
  skip: !directory ? enabled.skip : !process.env.KDL_ASR_FFMPEG || !process.env.KDL_ASR_FFPROBE ? 'local FFmpeg and FFprobe paths required' : false,
}, async () => {
  const oldAudio = (await baseline('audio')).module;
  const oldDiagnostics = (await baseline('audio-diagnostics')).module;
  const decoder = { ffmpeg: process.env.KDL_ASR_FFMPEG, ffprobe: process.env.KDL_ASR_FFPROBE };
  const bytes = execFileSync(decoder.ffmpeg, ['-v', 'error', '-nostdin', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono',
    '-t', '1.2', '-c:a', 'libopus', '-f', 'webm', 'pipe:1'], { windowsHide: true, encoding: null, env: audio.decoderEnvironment(), timeout: 12000 });
  const hash = sha256(bytes), meta = { mimeType: 'audio/webm', durationMs: 1200, byteLength: bytes.length, sourceSha256: hash };
  for (const transport of ['direct', 'wav']) {
    const results = [];
    for (const implementation of [oldAudio, audio]) {
      const result = await implementation.validateAudio(bytes, meta, { ...decoder, transport });
      results.push({ ...result, bytes: result.bytes.toString('hex') });
      result.bytes.fill(0);
      assert.equal(sha256(bytes), hash);
    }
    assert.deepEqual(results[1], results[0]);
  }
  const receipts = [];
  for (const implementation of [oldDiagnostics, diagnostics]) {
    const reports = [], diagnostic = implementation.createAudioDiagnostics({ ...decoder, onReport: report => reports.push(report) });
    for (let i = 0; i < 6; i++) {
      const { checkedAt, ...report } = await diagnostic(bytes, { 'content-type': meta.mimeType, 'x-kdl-audio-duration': '1200', 'x-kdl-audio-sha256': hash });
      assert.equal(report.code, 'OK'); assert.equal(report.sourceUnchanged, true);
      assert.equal(report.localOnly, true); assert.equal(report.cloudCalls, 0);
      reports[i] = report;
    }
    await assert.rejects(diagnostic(bytes, {}), { code: 'BUSY' });
    receipts.push(reports);
  }
  assert.deepEqual(receipts[1], receipts[0]);
  assert.equal(sha256(bytes), hash);
});
