import { createServer } from 'node:http';
import { resolve, relative, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

import { appRoot, ensureNoLinks, validFrontendName } from './files.mjs';
import { buildM014Local, localAssets } from './m014-local.mjs';

export const currentObservationOutput = resolve(appRoot, 'dist-current-observation');
export const staticPreviewNotice = '当前观察版静态UI开发预览：仅提供前端资源；转写、分析和课堂业务需要使用已授权的测试服务器。';

function outputDirectoryFor(value = currentObservationOutput) {
  const directory = resolve(value);
  if (relative(resolve(appRoot), dirname(directory)) !== '' ||
      !/^dist-current-observation(?:[-._][a-z0-9-]+)?$/i.test(basename(directory))) {
    throw new Error('CURRENT_OBSERVATION_OUTPUT_REQUIRED');
  }
  return directory;
}

export async function buildCurrentObservation({ outputDirectory = currentObservationOutput } = {}) {
  const directory = outputDirectoryFor(outputDirectory);
  await ensureNoLinks(appRoot, directory, { allowMissing: true });
  await ensureNoLinks(appRoot, resolve(directory, 'build-manifest.json'), { allowMissing: true });
  const manifest = await buildM014Local({ teamEntry: true, fusionEntry: true, outputDirectory: directory });
  if (!manifest.files['fusion-live.html'] || !manifest.files['fusion-live-portal.js'] || !manifest.files['m027-connect.html'] ||
      !manifest.files['m025-copy.js'] || manifest.files['index.html'] !== manifest.files['fusion-live.html']) {
    throw new Error('CURRENT_OBSERVATION_ENTRY_INCOMPLETE');
  }
  // Verify every written byte, including dynamically served pairing dependencies.
  await localAssets({ outputDirectory: directory });
  return manifest;
}

function requestedAsset(rawUrl) {
  const rawPath = String(rawUrl ?? '').split('?')[0];
  if (!rawPath.startsWith('/') || rawPath.startsWith('//')) return null;
  let pathname;
  try { pathname = decodeURIComponent(rawPath); } catch { return null; }
  if (pathname === '/') return '/index.html';
  if (!validFrontendName(pathname.slice(1))) return null;
  return pathname;
}

/** Static resources only: no business server, credentials, microphone or paid API. */
export async function createCurrentObservationPreview({ outputDirectory = currentObservationOutput, port = 4290 } = {}) {
  if (!Number.isInteger(port) || (port !== 0 && (port < 1024 || port > 65535))) throw new Error('INVALID_PORT');
  const directory = outputDirectoryFor(outputDirectory);
  const { manifest, assets } = await localAssets({ outputDirectory: directory });
  if (manifest.files['index.html'] !== manifest.files['fusion-live.html'] || !manifest.files['m025-copy.js']) {
    throw new Error('CURRENT_OBSERVATION_ENTRY_INCOMPLETE');
  }
  const headers = {
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
    'X-KDL-Preview-Mode': 'static-ui-development', 'X-KDL-Build-SHA256': manifest.sha256,
    'Permissions-Policy': 'microphone=(), camera=(), geolocation=(), payment=()',
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; connect-src 'none'; media-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  };
  const server = createServer((request, response) => {
    const method = request.method ?? '';
    const finish = (status, text, extra = {}) => {
      const bytes = Buffer.from(text);
      response.writeHead(status, { ...headers, ...extra, 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': bytes.length });
      response.end(method === 'HEAD' ? undefined : bytes);
    };
    if (method !== 'GET' && method !== 'HEAD') {
      finish(405, '静态UI开发预览只提供GET和HEAD资源请求。', { Allow: 'GET, HEAD' });
      return;
    }
    const name = requestedAsset(request.url);
    const asset = name && assets.get(name);
    if (!asset) {
      finish(404, '静态UI开发预览没有此资源，也不提供转写、分析或课堂业务API。');
      return;
    }
    response.writeHead(200, { ...headers, 'Content-Type': asset.type, 'Content-Length': asset.bytes.length });
    response.end(method === 'HEAD' ? undefined : asset.bytes);
  });
  server.requestTimeout = 10000;
  server.headersTimeout = 10000;
  server.maxHeadersCount = 64;
  await new Promise((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => { server.off('error', reject); resolveListen(); });
  });
  const address = server.address();
  return { server, manifest, outputDirectory: directory, mode: 'STATIC_UI_DEVELOPMENT',
    notice: staticPreviewNotice, url: `http://127.0.0.1:${address.port}/`,
    async close() { await new Promise((resolveClose, reject) => server.close(error => error ? reject(error) : resolveClose())); } };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const action = process.argv[2];
  if (action === 'build') {
    const manifest = await buildCurrentObservation();
    console.log(JSON.stringify({ mode: 'CURRENT_OBSERVATION_BUILD', outputDirectory: currentObservationOutput,
      entry: 'fusion-live.html', files: Object.keys(manifest.files).length, sha256: manifest.sha256 }));
  } else if (action === 'preview') {
    const options = process.argv.slice(3);
    if (options.some(option => !/^--port=\d+$/.test(option))) throw new Error('UNKNOWN_STATIC_PREVIEW_OPTION');
    await buildCurrentObservation();
    const port = Number(options.find(option => option.startsWith('--port='))?.slice(7) ?? 4290);
    const preview = await createCurrentObservationPreview({ port });
    console.log(`${preview.notice}\n${preview.url}\n构建SHA256：${preview.manifest.sha256}`);
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { preview.close().then(() => process.exit(0)); });
  } else throw new Error('Use: current-observation.mjs build | preview [--port=4290]');
}
