import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { networkInterfaces } from 'node:os';
import { appRoot, hash, validateManifest, ensureNoLinks } from './files.mjs';
import { securityHeaders } from './serve.mjs';

const ipv4 = value => {
  const parts = value.split('.');
  if (parts.length !== 4 || parts.some(part => !/^\d+$/.test(part) || Number(part) > 255)) return null;
  return parts.reduce((out, part) => ((out << 8) | Number(part)) >>> 0, 0);
};
const host = process.argv.find(arg => arg.startsWith('--host='))?.slice(7);
const distRoot = resolve(appRoot, 'revisions/m012-ui-accepted/dist');
const port = Number(process.argv.find(arg => arg.startsWith('--port='))?.slice(7) || 4186);
const address = ipv4(host || '');
const privateAddress = host === '127.0.0.1' || address !== null && (
  address >>> 24 === 10 || address >>> 20 === 0xac1 || address >>> 16 === 0xc0a8
);
if (!privateAddress || !Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Specify a local private IPv4 address and unprivileged port.');
const nic = Object.values(networkInterfaces()).flat().find(item => item.family === 'IPv4' && (!item.internal || host === '127.0.0.1') && item.address === host);
if (!nic) throw new Error('Selected network address is unavailable.');
const mask = ipv4(nic.netmask);
if (mask === null || mask === 0) throw new Error('Selected network requires a valid subnet mask.');
const subnet = address & mask;
const manifestFile = resolve(distRoot, 'build-manifest.json');
await ensureNoLinks(appRoot, manifestFile);
const manifest = validateManifest(JSON.parse(await readFile(manifestFile, 'utf8')));
for (const name of ['browser-results.json', 'edge-results.json']) {
  const verification = JSON.parse(await readFile(resolve(appRoot, 'evidence/m012-r1-progress', name), 'utf8'));
  if (verification.passed !== true || verification.sourceFingerprint !== manifest.sha256) throw new Error('Build must match the passed M012 verification: ' + name);
}
if (!manifest.files['m012.html']) throw new Error('M012 entry is missing from the verified build.');
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml' };
const assets = new Map();
for (const [name, fingerprint] of Object.entries(manifest.files)) {
  const path = resolve(distRoot, name);
  await ensureNoLinks(appRoot, path);
  const bytes = await readFile(path);
  if (hash(bytes) !== fingerprint) throw new Error('Build changed: ' + name);
  assets.set('/' + name, { bytes, type: mime[extname(name)] });
}
// Serve only verified public build bytes; never serve the repository or user data.
const headers = { ...securityHeaders, 'X-KDL-Demo': 'M012-audio-capture-demo-1-progress', 'X-KDL-Source-Sha256': manifest.sha256 };
const server = createServer((request, response) => {
  const reply = (status, message = '') => {
    const bytes = Buffer.from(message);
    response.writeHead(status, { ...headers, 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': bytes.length });
    response.end(request.method === 'HEAD' ? undefined : bytes);
  };
  const remote = ipv4(request.socket.remoteAddress || '');
  if (remote === null || (remote & mask) !== subnet) return reply(403, '仅供同一局域网预览');
  if (request.headers.host !== `${host}:${port}`) return reply(403, '请使用指定预览地址');
  if (!['GET', 'HEAD'].includes(request.method)) return reply(405, '不接收提交内容');
  if (request.headers['transfer-encoding'] || (request.headers['content-length'] && request.headers['content-length'] !== '0')) return reply(400, '不接收请求正文');
  let name;
  try { name = decodeURIComponent((request.url || '').split('?')[0]); } catch { return reply(400, '路径无效'); }
  if (name === '/favicon.ico') { response.writeHead(204, headers); return response.end(); }
  if (name === '/') name = '/m012.html';
  const asset = assets.get(name);
  if (!asset) return reply(404, '页面不存在');
  response.writeHead(200, { ...headers, 'Content-Type': asset.type, 'Content-Length': asset.bytes.length });
  response.end(request.method === 'HEAD' ? undefined : asset.bytes);
});
server.requestTimeout = 5000;
server.headersTimeout = 5000;
server.maxRequestsPerSocket = 50;
server.on('error', error => { console.error(error.message); process.exitCode = 1; });
server.listen(port, host, () => console.log(JSON.stringify({
  url: `http://${host}:${port}/`, address: host, netmask: nic.netmask, port, pid: process.pid,
  demo: headers['X-KDL-Demo'], sourceSha256: manifest.sha256,
  publicAssets: assets.size, startedAt: new Date().toISOString()
})));
