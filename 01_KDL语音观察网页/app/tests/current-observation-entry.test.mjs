import assert from 'node:assert/strict';
import { request } from 'node:http';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { after, before, test } from 'node:test';

import { appRoot, hash } from '../scripts/files.mjs';
import { buildCurrentObservation, createCurrentObservationPreview, currentObservationOutput } from '../scripts/current-observation.mjs';

let outputDirectory, manifest, preview;

function http(pathname, method = 'GET') {
  return new Promise((resolveResponse, reject) => {
    const url = new URL(preview.url);
    const req = request({ host: url.hostname, port: url.port, path: pathname, method }, response => {
      const parts = [];
      response.on('data', chunk => parts.push(chunk));
      response.on('end', () => resolveResponse({ status: response.statusCode, headers: response.headers, bytes: Buffer.concat(parts) }));
    });
    req.on('error', reject);
    req.end(method === 'POST' ? 'synthetic body; no credentials' : undefined);
  });
}

before(async () => {
  outputDirectory = await mkdtemp(resolve(appRoot, 'dist-current-observation-test-'));
  manifest = await buildCurrentObservation({ outputDirectory });
  preview = await createCurrentObservationPreview({ outputDirectory, port: 0 });
});

after(async () => {
  if (preview) await preview.close();
  if (outputDirectory) await rm(outputDirectory, { recursive: true, force: true, maxRetries: 5 });
});

test('current build uses the actual fusion entry and includes dynamically served pairing dependencies', async () => {
  assert.equal(currentObservationOutput, resolve(appRoot, 'dist-current-observation'));
  assert.equal(manifest.files['index.html'], manifest.files['fusion-live.html']);
  for (const filename of ['fusion-live.html', 'fusion-live-portal.js', 'm027-connect.html', 'm025-copy.js',
    'fusion-coverage.css', 'fusion-card-review.css']) {
    assert.match(manifest.files[filename], /^[a-f0-9]{64}$/, filename);
  }
  for (const [filename, expected] of Object.entries(manifest.files)) {
    assert.equal(hash(await readFile(resolve(outputDirectory, filename))), expected, filename);
  }
  assert.equal(manifest.sha256, hash(JSON.stringify(manifest.files)));
  assert.match(await readFile(resolve(outputDirectory, 'index.html'), 'utf8'), /fusion-live-portal\.js/);
});

test('static preview binds loopback and serves GET/HEAD bytes whose hashes match the package', async () => {
  assert.equal(preview.server.address().address, '127.0.0.1');
  assert.equal(preview.mode, 'STATIC_UI_DEVELOPMENT');
  assert.match(preview.notice, /静态UI开发预览/);
  for (const pathname of ['/', '/fusion-live.html', '/m025-copy.js', '/fusion-coverage.css']) {
    const response = await http(pathname);
    assert.equal(response.status, 200);
    assert.equal(hash(response.bytes), manifest.files[pathname === '/' ? 'index.html' : pathname.slice(1)]);
    assert.equal(response.headers['x-kdl-preview-mode'], 'static-ui-development');
    assert.equal(response.headers['x-kdl-build-sha256'], manifest.sha256);
    assert.match(response.headers['permissions-policy'], /microphone=\(\)/);
    assert.match(response.headers['content-security-policy'], /connect-src 'none'/);
  }
  const response = await http('/m025-copy.js', 'HEAD');
  assert.equal(response.status, 200);
  assert.equal(response.bytes.length, 0);
  assert.equal(Number(response.headers['content-length']), (await readFile(resolve(outputDirectory, 'm025-copy.js'))).length);
});

test('static preview refuses traversal, hidden files, business APIs and methods that can mutate state', async () => {
  for (const pathname of ['/../package.json', '/%2e%2e/package.json', '/%252e%252e/package.json',
    '/..%5cpackage.json', '//fusion-live.html', '/.env', '/backend/local-server.mjs', '/api/m027/classrooms',
    '/api/m014/asr', '/healthz', '/build-manifest.json']) {
    const response = await http(pathname);
    assert.equal(response.status, 404, pathname);
    assert.match(response.bytes.toString('utf8'), /静态UI开发预览/);
  }
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
    const response = await http('/fusion-live.html', method);
    assert.equal(response.status, 405, method);
    assert.equal(response.headers.allow, 'GET, HEAD');
  }
});

test('unregistered files never become served assets and changed build bytes prevent another preview', async () => {
  await writeFile(resolve(outputDirectory, 'unexpected.js'), 'export const synthetic = true;');
  assert.equal((await http('/unexpected.js')).status, 404);
  const source = resolve(outputDirectory, 'm025-copy.js');
  const original = await readFile(source);
  await writeFile(source, 'tampered static build');
  await assert.rejects(createCurrentObservationPreview({ outputDirectory, port: 0 }), /BUILD_CHANGED/);
  await writeFile(source, original);
});

test('current commands refuse historical running output paths and invalid listening ports', async () => {
  await assert.rejects(buildCurrentObservation({ outputDirectory: resolve(appRoot, 'dist-m014-local') }),
    /CURRENT_OBSERVATION_OUTPUT_REQUIRED/);
  await assert.rejects(buildCurrentObservation({ outputDirectory: resolve(appRoot, '..', 'dist-current-observation') }),
    /CURRENT_OBSERVATION_OUTPUT_REQUIRED/);
  await assert.rejects(createCurrentObservationPreview({ outputDirectory, port: -1 }), /INVALID_PORT/);
  await assert.rejects(createCurrentObservationPreview({ outputDirectory, port: 80 }), /INVALID_PORT/);
  await access(resolve(outputDirectory, 'fusion-live.html'));
});
