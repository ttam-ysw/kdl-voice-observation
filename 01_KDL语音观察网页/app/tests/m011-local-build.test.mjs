import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { posix, resolve } from 'node:path';
import { request } from 'node:http';
import { buildLocal, localRoot } from '../scripts/build-m011-local.mjs';
import { createLocalServer } from '../scripts/serve-m011-local.mjs';
import { frontendRoot, sourceFingerprint, hash, validateManifest } from '../scripts/files.mjs';
import { KEY, TOKEN } from './m013/helpers.mjs';

test('M011 mock entry dependency graph cannot reach the real storage adapter', async () => {
  const ui = await sourceFingerprint(), visited = new Set();
  async function visit(name) {
    if (visited.has(name)) return; visited.add(name);
    assert.ok(Object.hasOwn(ui.files, name), name); assert.doesNotMatch(name, /^(?:local|data\/)/);
    const source = await readFile(resolve(frontendRoot, name), 'utf8');
    for (const match of source.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"]([^'"]+)['"]/g)) {
      assert.ok(match[1].startsWith('.'), match[1]);
      await visit(posix.normalize(posix.join(posix.dirname(name), match[1])));
    }
  }
  await visit('m011-main.js'); assert.ok(visited.has('mock-session-service.js'));
  assert.ok(visited.has('observation-page.js')); assert.ok(!visited.has('local-session-service.js'));
});

test('separate local build is reproducible and its two static modes expose only allowed code', async () => {
  const manifest = await buildLocal(); validateManifest(manifest); assert.deepEqual(await buildLocal(), manifest);
  assert.ok(manifest.files['local.html'] && manifest.files['data/indexeddb-store.mjs']);
  for (const [name, sha] of Object.entries(manifest.files)) {
    const bytes = await readFile(resolve(localRoot, name));
    assert.equal(hash(bytes), sha, name);
    assert.doesNotMatch(name, /backend\/|config\/|\.env/);
    assert.ok(!bytes.includes(Buffer.from(KEY)) && !bytes.includes(Buffer.from(TOKEN)));
  }
  for (const demoOnly of [false, true]) {
    const server = await createLocalServer({ demoOnly }); await new Promise(done => server.listen(0, '127.0.0.1', done));
    const get = (path, options = {}) => new Promise((accept, reject) => {
      const req = request({ host: '127.0.0.1', port: server.address().port, path, ...options }, res => {
        const chunks = []; res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => accept({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
      }); req.on('error', reject); req.end();
    });
    try {
      const entry = await get('/'); assert.equal(entry.status, 200); assert.match(entry.body, demoOnly ? /m011-main\.js/ : /local-main\.js/);
      assert.equal(entry.headers['x-kdl-build-sha256'], manifest.sha256);
      assert.match(entry.headers['content-security-policy'], /connect-src 'none'/); assert.match(entry.headers['permissions-policy'], /microphone=\(\)/);
      for (const path of ['/data/indexeddb-store.mjs', '/local-main.js', '/local.html']) assert.equal((await get(path)).status, demoOnly ? 404 : 200);
      for (const path of ['/.env', '/.git/config', '/build-manifest.json', '/api/health', '/%2e%2e/local.html', '/backend/local-server.mjs']) assert.equal((await get(path)).status, 404);
      assert.equal((await get('/', { method: 'POST' })).status, 405);
      assert.equal((await get('/', { headers: { Host: 'attacker.invalid' } })).status, 403);
    } finally { await new Promise(done => server.close(done)); }
  }
  await assert.rejects(createLocalServer({ host: '0.0.0.0' }), /localhost/);
});
