import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { request } from 'node:http';
import { build } from '../scripts/build.mjs';
import { createFrontendServer } from '../scripts/serve.mjs';
import { frontendRoot, distRoot, hash, appRoot, frontendFiles, validFrontendName, validateManifest, ensureNoLinks } from '../scripts/files.mjs';
import { parsePort } from '../config/development.mjs';
import { KEY, TOKEN } from './m013/helpers.mjs';

test('端口参数限定整数且不改变回环主机', () => {
  assert.equal(parsePort(undefined), 4173);
  assert.equal(parsePort('43100'), 43100);
  for (const value of ['0', '-1', '65536', 'abc', '4173.5', ' ']) assert.throws(() => parsePort(value));
});

test('构建清单不信任磁盘路径、扩展名或伪造指纹', async () => {
  for (const name of ['../index.html', 'a/../index.html', 'C:/secret.js', '//server/file.js', 'a\\b.js', '.env', 'backend.json', '%252e%252e/index.html', 'assets//x.png']) assert.equal(validFrontendName(name), false, name);
  assert.throws(() => validateManifest({ files: { '../index.html': '0'.repeat(64) }, sha256: 'x' }));
  assert.throws(() => validateManifest({ files: { 'index.html': '0'.repeat(64) }, sha256: 'x' }));
  await assert.rejects(ensureNoLinks(frontendRoot, resolve(appRoot, 'package.json')), /超出/);
});

test('只构建前端白名单，并保留原始透明Logo字节', async () => {
  const result = await build();
  assert.ok(result.files['index.html']);
  assert.ok(result.files['assets/kdl-logo.png']);
  assert.equal(result.files['assets/kdl-logo.png'], '225e09df683ae42b6065b7171125ab48dce2f756c4b81a4956ef52efa4a7c095');
  for (const [name, fingerprint] of Object.entries(result.files)) {
    const bytes = await readFile(resolve(distRoot, name));
    assert.equal(hash(bytes), fingerprint);
    assert.ok(!bytes.includes(Buffer.from(KEY)) && !bytes.includes(Buffer.from(TOKEN)));
    assert.doesNotMatch(name, /backend|adapters|config|\.env|test|design/i);
  }
  const second = await build();
  assert.deepEqual(result, second, '无时间戳的构建清单可重现');
});

test('前端组件不直接调用录音、网络、存储底层或服务端配置', async () => {
  for (const name of await frontendFiles()) {
    if (!/\.(html|css|m?js)$/.test(name)) continue;
    const source = await readFile(resolve(frontendRoot, name), 'utf8');
    assert.doesNotMatch(source, /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|MediaRecorder|AudioContext|webkitAudioContext|getUserMedia|indexedDB|localStorage|sessionStorage|sendBeacon)\b/, name);
    assert.doesNotMatch(source, /\bprocess\.env\b|DASHSCOPE_API_KEY|ASR_API_KEY|ALIYUN_ACCESS_KEY/, name);
    assert.doesNotMatch(source, /https?:\/\/(?!www\.w3\.org\/2000\/svg)/, name);
    assert.doesNotMatch(source, /\b(?:eval|Function)\s*\(/, name);
  }
});

test('静态服务限制方法、Host、路径与敏感文件，带无网络/无麦克风策略', async () => {
  await build();
  const server = await createFrontendServer({ built: true });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  const port = server.address().port;
  const get = (path, options = {}) => new Promise((resolveResponse, reject) => {
    const req = request({ host: '127.0.0.1', port, path, ...options }, res => {
      const parts = [];
      res.on('data', p => parts.push(p));
      res.on('end', () => resolveResponse({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts).toString() }));
    });
    req.on('error', reject); req.end();
  });
  try {
    const normal = await get('/');
    assert.equal(normal.status, 200);
    assert.match(normal.headers['content-security-policy'], /connect-src 'none'/);
    assert.match(normal.headers['permissions-policy'], /microphone=\(\)/);
    assert.equal((await get('/', { method: 'HEAD' })).body, '');
    assert.equal((await get('/', { method: 'POST' })).status, 405);
    assert.equal((await get('/', { headers: { Host: 'attacker.invalid' } })).status, 403);
    for (const path of ['/.env', '/backend/local-server.mjs', '/%2e%2e/index.html', '/..%5cindex.html', '/build-manifest.json', '/package.json', '/api/health', '/.git/config']) assert.equal((await get(path)).status, 404, path);
    assert.equal((await get('/%ZZ')).status, 400);
  } finally { await new Promise(resolveClose => server.close(resolveClose)); }
});

test('已接受的V4设计依据保持原始指纹', async () => {
  const designRoot = resolve(appRoot, '../design/M008');
  const sources = {
    'M008-界面设计方案-v4.md': '0bed5ce7ce28386cef76c3660a2a27b75d665a575d17bd71c16815df5f64618a',
    'KDL-DESIGN-v4.md': '7b6dbb82734ef896a6394e3d3a3c30bbb7691832c0840e986580f70e5d3f2bbf',
    'v4-export-preview/M008-v4-首页两状态.png': 'c1acc8b72a1626b60d51c3550475e9a940233971c1d6124c74e0f33f03d16bed',
    'v4-export-preview/M008-v4-观察页两状态.png': 'efc734ad4b91cee17543c9513b4dc13df79717c6c6eda8a68c03059d099aeabd',
    'v4-export-preview/M008-v4-导出界面.png': '0df77219f4b5465374edc231c2082a2d4e431335dd8056aa5dcc114bd6818399'
  };
  for (const [name, fingerprint] of Object.entries(sources)) assert.equal(hash(await readFile(resolve(designRoot, name))), fingerprint, name);
});
