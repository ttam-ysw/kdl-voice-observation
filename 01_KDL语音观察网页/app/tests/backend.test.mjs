import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import { handleRequest } from '../backend/core.mjs';
import { createLocalServer, startLocalServer } from '../backend/local-server.mjs';
import { describeHttpRequest, createNodeHttpHandler, SECURITY_HEADERS } from '../adapters/node-http.mjs';
import { mapFunctionComputeHttp, FUNCTION_COMPUTE_BOUNDARY } from '../adapters/fc-http-boundary.mjs';
import { parseServerArguments, serverConfiguration, SERVER_DEFAULTS } from '../config/server.mjs';

test('health is explicitly local skeleton only; every feature is false', () => {
  const result = handleRequest({ method: 'GET', path: '/health' });
  assert.equal(result.statusCode, 200);
  const health = JSON.parse(result.body);
  assert.equal(health.status, 'local-skeleton-ready');
  assert.equal(health.goal, 'M008');
  assert.ok(Object.values(health.features).every((value) => value === false));
  assert.equal(Object.keys(health.features).length, 5);
  assert.equal(handleRequest({ method: 'HEAD', path: '/health' }).body, '');
});

for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
  test(`health rejects ${method}`, () => {
    const result = handleRequest({ method, path: '/health' });
    assert.equal(result.statusCode, 405);
    assert.equal(result.headers.allow, 'GET, HEAD');
  });
}

for (const path of ['/', '/asr', '/audio', '/transcribe', '/records', '/export', '/health/']) {
  test(`core has no implemented route ${path}`, () => {
    assert.equal(handleRequest({ method: 'GET', path }).statusCode, 404);
  });
}

for (const description of [null, [], 'GET /health', {}, { method: 'get', path: '/health' },
  { method: 'GET', path: 'https://example.test/health' },
  { method: 'GET', path: '//example.test/health' },
  { method: 'GET', path: '/health?audio=anything' },
  { method: 'GET', path: '/health#fragment' }]) {
  test(`malformed request descriptor rejects ${JSON.stringify(description)}`, () => {
    assert.equal(handleRequest(description).statusCode, 400);
  });
}

test('pure core and FC mapping do not read body or environment', () => {
  const description = { method: 'GET', path: '/health' };
  Object.defineProperty(description, 'body', { get: () => { throw new Error('Body must not be read'); } });
  assert.deepEqual(mapFunctionComputeHttp(description), handleRequest(description));
  assert.equal(FUNCTION_COMPUTE_BOUNDARY.cloudEntryReady, false);
  assert.equal(FUNCTION_COMPUTE_BOUNDARY.deployed, false);
  assert.equal(FUNCTION_COMPUTE_BOUNDARY.audioAccepted, false);
});

test('FC boundary maps the same minimal contract, not an invented event signature', () => {
  for (const description of [null, {}, { method: 'HEAD', path: '/health' },
    { method: 'POST', path: '/health' }, { method: 'GET', path: '/missing' }]) {
    assert.deepEqual(mapFunctionComputeHttp(description), handleRequest(description));
  }
  assert.equal(mapFunctionComputeHttp({ requestContext: { http: { method: 'GET' } }, rawPath: '/health' }).statusCode, 400);
});

function fakeRequest(headers = {}, extra = {}) {
  return { method: 'GET', url: '/health', headers: { host: '127.0.0.1:4174', ...headers }, ...extra };
}

test('HTTP adapter rejects non-local host, forged origin and duplicate host', () => {
  for (const host of ['evil.test:4174', '127.0.0.1.evil.test:4174', '127.0.0.1:9999', undefined, ['127.0.0.1:4174']]) {
    assert.equal(describeHttpRequest(fakeRequest({ host }), 4174).rejection.statusCode, 403);
  }
  for (const origin of ['https://evil.test', 'http://127.0.0.1:4173', 'null', ['http://127.0.0.1:4174']]) {
    assert.equal(describeHttpRequest(fakeRequest({ origin }), 4174).rejection.statusCode, 403);
  }
  assert.equal(describeHttpRequest(fakeRequest({}, { rawHeaders: ['Host', '127.0.0.1:4174', 'host', 'evil.test'] }), 4174).rejection.statusCode, 400);
  assert.ok(describeHttpRequest(fakeRequest({ host: 'localhost:4174', origin: 'http://localhost:4174' }), 4174).descriptor);
});

for (const headers of [{ 'content-length': '1' }, { 'content-length': '999999999' },
  { 'content-length': '-1' }, { 'content-length': '' }, { 'content-length': ['0'] },
  { 'transfer-encoding': 'chunked' }]) {
  test(`body framing is rejected without a body reader ${JSON.stringify(headers)}`, () => {
    assert.equal(describeHttpRequest(fakeRequest(headers), 4174).rejection.statusCode, 413);
  });
}

test('HTTP adapter refuses audio and other content types even without body', () => {
  for (const type of ['audio/webm', 'audio/mp4', 'audio/wav', 'application/json', 'multipart/form-data']) {
    assert.equal(describeHttpRequest(fakeRequest({ 'content-type': type }), 4174).rejection.statusCode, 415);
  }
  assert.ok(describeHttpRequest(fakeRequest({ 'content-length': '0' }), 4174).descriptor);
});

test('excess headers cannot hide body framing beyond the Node header limit', () => {
  const rawHeaders = ['Host', '127.0.0.1:4174'];
  for (let index = 0; index < SERVER_DEFAULTS.maxHeadersCount; index += 1) rawHeaders.push(`X-${index}`, 'test');
  rawHeaders.push('Content-Length', '500');
  assert.equal(describeHttpRequest(fakeRequest({}, { rawHeaders }), 4174).rejection.statusCode, 431);
});

test('request handler pauses and closes, never consumes or echoes supplied body', () => {
  let paused = 0;
  let destroyed = 0;
  const request = fakeRequest({ 'content-length': '400', 'content-type': 'audio/webm' }, {
    pause: () => { paused += 1; }, destroy: () => { destroyed += 1; },
    on: () => { throw new Error('No input stream subscriptions'); },
    read: () => { throw new Error('No body reads'); },
    resume: () => { throw new Error('No body drain'); },
    pipe: () => { throw new Error('No body forwarding'); },
  });
  Object.defineProperty(request, 'body', { get: () => { throw new Error('No body property'); } });
  const response = new EventEmitter();
  response.writeHead = (status, headers) => { response.status = status; response.headers = headers; };
  response.end = (body) => { response.body = body; response.emit('finish'); };
  createNodeHttpHandler({ getPort: () => 4174 })(request, response);
  assert.equal(response.status, 413);
  assert.equal(paused, 1);
  assert.equal(destroyed, 1);
  assert.deepEqual(response.headers['cache-control'], 'no-store');
  assert.equal(response.headers['access-control-allow-origin'], undefined);
  assert.equal(JSON.parse(response.body).code, 'REQUEST_BODY_NOT_ALLOWED');
});

test('central local configuration cannot select a public host or enable cloud features', () => {
  assert.equal(SERVER_DEFAULTS.host, '127.0.0.1');
  assert.equal(serverConfiguration().port, 4174);
  assert.equal(serverConfiguration({ port: 0 }).port, 0);
  assert.equal(parseServerArguments(['--port', '4500']).port, 4500);
  assert.equal(parseServerArguments(['--port=4501']).port, 4501);
  for (const options of [{ host: '0.0.0.0' }, { cloud: true }, { port: null }, { port: -1 }, { port: 65536 }, { port: 1.5 }, { port: '4174' }]) {
    assert.throws(() => serverConfiguration(options));
  }
  for (const args of [['--port', '0'], ['--port', '-1'], ['--host', '0.0.0.0'], ['--port=65536'], ['4174']]) {
    assert.throws(() => parseServerArguments(args));
  }
});

test('server factory is inert and has bounded headers and timeouts', () => {
  const server = createLocalServer();
  assert.equal(server.listening, false);
  assert.equal(server.headersTimeout, SERVER_DEFAULTS.headersTimeoutMs);
  assert.equal(server.requestTimeout, SERVER_DEFAULTS.requestTimeoutMs);
  assert.equal(server.timeout, SERVER_DEFAULTS.socketTimeoutMs);
  assert.equal(server.maxHeadersCount, SERVER_DEFAULTS.maxHeadersCount);
  assert.equal(server.maxRequestsPerSocket, 1);
  assert.equal(SECURITY_HEADERS.connection, 'close');
});

async function request(port, path, options = {}) {
  return new Promise((resolve, reject) => {
    const outgoing = http.request({ hostname: '127.0.0.1', port, path, agent: false, ...options }, (response) => {
      let text = '';
      response.setEncoding('utf8');
      response.on('data', (part) => { text += part; });
      response.on('end', () => resolve({ statusCode: response.statusCode, headers: response.headers, text }));
      response.on('error', reject);
    });
    outgoing.on('error', reject);
    outgoing.setTimeout(2000, () => outgoing.destroy(new Error('Local test request timed out')));
    outgoing.end();
  });
}

test('real loopback HTTP health and rejects; no persistent server survives test', async (t) => {
  const server = await startLocalServer({ port: 0 });
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));
  const { address, port } = server.address();
  assert.equal(address, '127.0.0.1');
  const health = await request(port, '/health');
  assert.equal(health.statusCode, 200);
  assert.equal(JSON.parse(health.text).status, 'local-skeleton-ready');
  assert.equal(health.headers['access-control-allow-origin'], undefined);
  assert.equal(health.headers['cache-control'], 'no-store');
  assert.equal((await request(port, '/health', { method: 'HEAD' })).text, '');
  assert.equal((await request(port, '/asr', { method: 'POST' })).statusCode, 404);
  assert.equal((await request(port, '/health', { method: 'POST' })).statusCode, 405);
  assert.equal((await request(port, '/health', { headers: { host: 'evil.test' } })).statusCode, 403);
  assert.equal((await request(port, '/health', { headers: { origin: 'https://evil.test' } })).statusCode, 403);
  assert.equal((await request(port, '/health', { headers: { 'content-length': '500' } })).statusCode, 413);
  assert.equal((await request(port, '/health', { headers: { 'transfer-encoding': 'chunked' } })).statusCode, 413);
  assert.equal((await request(port, '/health', { headers: { 'content-type': 'audio/wav' } })).statusCode, 415);
  assert.equal((await request(port, '/health', { headers: { expect: '100-continue' } })).statusCode, 417);
});
