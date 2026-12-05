import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { networkInterfaces } from 'node:os';
import { appRoot, hash, ensureNoLinks, validateManifest } from './files.mjs';
import { localRoot } from './build-m011-local.mjs';
import { securityHeaders } from './serve.mjs';

// Static public-code allowlist. No classroom database, uploads, or repository routes.
export async function createLocalServer({ host = '127.0.0.1', demoOnly = false, recording = false, audioDiagnostics = false } = {}) {
  if (audioDiagnostics && (!recording || demoOnly || host !== '127.0.0.1')) throw new Error('Audio diagnostics require the local recording entry.');
  if (recording && (demoOnly || host !== '127.0.0.1')) throw new Error('Real recording is available only at the localhost recording entry.');
  if (host !== '127.0.0.1' && !demoOnly) throw new Error('Local storage trial requires localhost; LAN endpoint is UI-only.');
  if (host !== '127.0.0.1' && !Object.values(networkInterfaces()).flat().some(n => n?.family === 'IPv4' && !n.internal && n.address === host)) throw new Error('Use a current local IPv4 address');
  await ensureNoLinks(appRoot, resolve(localRoot, 'build-manifest.json'));
  const manifest = validateManifest(JSON.parse(await readFile(resolve(localRoot, 'build-manifest.json'), 'utf8')));
  const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml' };
  const assets = new Map();
  for (const [name, sha] of Object.entries(manifest.files)) {
    if (demoOnly && (name.startsWith('data/') || name.startsWith('recording/') || name.startsWith('local'))) continue;
    const file = resolve(localRoot, name); await ensureNoLinks(appRoot, file);
    const bytes = await readFile(file); if (hash(bytes) !== sha) throw new Error('Build changed: ' + name);
    assets.set('/' + name, { bytes, type: mime[extname(name)] });
  }
  const diagnosticAssets = new Set();
  if (audioDiagnostics) for (const name of ['audio-check.html', 'audio-check.js', 'audio-check.css', 'microphone-check.js', 'diagnostic-playback.js']) {
    const file = resolve(appRoot, 'diagnostics', name); await ensureNoLinks(appRoot, file);
    assets.set('/' + name, { bytes: await readFile(file), type: mime[extname(name)] }); diagnosticAssets.add('/' + name);
  }
  if (audioDiagnostics) {
    const name = '/recording/media-owner-protocol.mjs';
    assets.set(name, { bytes: await readFile(resolve(appRoot, 'recording/media-owner-protocol.mjs')), type: 'text/javascript; charset=utf-8' }); diagnosticAssets.add(name);
  }
  const headers = { ...securityHeaders, ...(recording ? {
    'Content-Security-Policy': securityHeaders['Content-Security-Policy'].replace("media-src 'none'", 'media-src blob:'),
    'Permissions-Policy': 'microphone=(self), camera=(), geolocation=(), payment=()',
  } : {}), 'X-KDL-Build-Sha256': manifest.sha256, 'X-KDL-Mode': recording ? 'M012-local-recording' : demoOnly ? 'M011-iteration-9-ui' : 'M011-local-session' };
  const server = createServer((req, res) => {
    const reply = (status, body = '') => { res.writeHead(status, { ...headers, 'Content-Type': 'text/plain; charset=utf-8' }); res.end(req.method === 'HEAD' ? undefined : body); };
    if (req.headers.host !== `${host}:${server.address().port}`) return reply(403);
    if (!['GET', 'HEAD'].includes(req.method)) return reply(405);
    if (req.headers['transfer-encoding'] || (req.headers['content-length'] && req.headers['content-length'] !== '0')) return reply(400);
    let name;
    try { name = decodeURIComponent((req.url || '').split('?')[0]); } catch { return reply(400); }
    if (name === '/') name = recording ? '/local-recording.html' : demoOnly ? '/m011.html' : '/local.html';
    if (name === '/favicon.ico') return reply(204);
    const asset = assets.get(name); if (!asset) return reply(404);
    res.writeHead(200, { ...headers, ...(diagnosticAssets.has(name) ? { 'X-KDL-Diagnostic-Sha256': hash(asset.bytes) } : {}), 'Content-Type': asset.type, 'Content-Length': asset.bytes.length }); res.end(req.method === 'HEAD' ? undefined : asset.bytes);
  });
  server.requestTimeout = 5000; server.headersTimeout = 5000;
  return server;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const host = process.argv.find(a => a.startsWith('--host='))?.slice(7) || '127.0.0.1';
  const port = Number(process.argv.find(a => a.startsWith('--port='))?.slice(7) || 4183);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid port');
  const demoOnly = process.argv.includes('--demo-only');
  if (host !== '127.0.0.1' && !demoOnly) throw new Error('Local storage trial requires localhost; LAN endpoint is UI-only.');
  const recording = process.argv.includes('--recording');
  const server = await createLocalServer({ host, demoOnly, recording, audioDiagnostics: process.argv.includes('--audio-diagnostics') });
  server.listen(port, host, () => console.log(JSON.stringify({ url: `http://${host}:${port}/`, demoOnly, recording, pid: process.pid })));
}
