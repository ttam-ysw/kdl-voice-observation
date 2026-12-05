import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { networkInterfaces } from 'node:os';
import { appRoot, distRoot, hash, validateManifest, ensureNoLinks } from './files.mjs';
import { securityHeaders } from './serve.mjs';

const host = process.argv.find(arg => arg.startsWith('--host='))?.slice(7);
const port = Number(process.argv.find(arg => arg.startsWith('--port='))?.slice(7) || 4182);
if (!host || !/^192\.168\.\d+\.\d+$/.test(host) || !Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Specify a local network IPv4 address and unprivileged port.');
const nic = Object.values(networkInterfaces()).flat().find(item => item.family === 'IPv4' && !item.internal && item.address === host);
if (!nic) throw new Error('Selected network address is unavailable.');
const ipv4 = value => {
  const parts = value.split('.');
  if (parts.length !== 4 || parts.some(part => !/^\d+$/.test(part) || Number(part) > 255)) return null;
  return parts.reduce((out, part) => ((out << 8) | Number(part)) >>> 0, 0);
};
const mask = ipv4(nic.netmask), subnet = ipv4(host) & mask;
const manifestFile = resolve(distRoot, 'build-manifest.json'); await ensureNoLinks(appRoot, manifestFile);
const manifest = validateManifest(JSON.parse(await readFile(manifestFile, 'utf8')));
const verification = JSON.parse(await readFile(resolve(appRoot, 'evidence/m011-r5/browser-results.json'), 'utf8'));
if (verification.passed !== true || verification.sourceFingerprint !== manifest.sha256) throw new Error('Build must match the passed M011 browser verification.');
const details = JSON.parse(await readFile(resolve(appRoot, 'evidence/m011-r5/details-results.json'), 'utf8'));
if (details.passed !== true || details.sourceFingerprint !== manifest.sha256) throw new Error('Build must also match the fixed-layout and return-animation verification.');
const recording = JSON.parse(await readFile(resolve(appRoot, 'evidence/m011-r5/recording-results.json'), 'utf8'));
if (recording.passed !== true || recording.sourceFingerprint !== manifest.sha256) throw new Error('Build must also match the oval, latest-record and letter-ratio verification.');
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml' };
const assets = new Map();
for (const [name, fingerprint] of Object.entries(manifest.files)) {
  const path = resolve(distRoot, name); await ensureNoLinks(appRoot, path);
  const bytes = await readFile(path);
  if (hash(bytes) !== fingerprint) throw new Error('Build changed: ' + name);
  assets.set('/' + name, { bytes, type: mime[extname(name)] });
}
// Only immutable verified public assets are retained. No classroom or approval files.
const headers = { ...securityHeaders, 'X-KDL-Demo': 'M011-session-and-cards-demo-5', 'X-KDL-Source-Sha256': manifest.sha256 };
const server = createServer((request, response) => {
  const reply = (status, message = '') => {
    const bytes = Buffer.from(message);
    response.writeHead(status, { ...headers, 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': bytes.length }); response.end(request.method === 'HEAD' ? undefined : bytes);
  };
  const remote = ipv4(request.socket.remoteAddress || '');
  if (remote === null || (remote & mask) !== subnet) return reply(403, '仅供同一局域网预览');
  if (request.headers.host !== `${host}:${port}`) return reply(403, '请使用指定预览地址');
  if (!['GET', 'HEAD'].includes(request.method)) return reply(405, '不接收提交内容');
  if (request.headers['transfer-encoding'] || (request.headers['content-length'] && request.headers['content-length'] !== '0')) return reply(400, '不接收请求正文');
  let name;
  try { name = decodeURIComponent((request.url || '').split('?')[0]); } catch { return reply(400, '路径无效'); }
  if (name === '/favicon.ico') { response.writeHead(204, headers); return response.end(); }
  if (name === '/') name = '/m011.html';
  const asset = assets.get(name); if (!asset) return reply(404, '页面不存在');
  response.writeHead(200, { ...headers, 'Content-Type': asset.type, 'Content-Length': asset.bytes.length }); response.end(request.method === 'HEAD' ? undefined : asset.bytes);
});
server.requestTimeout = 5000; server.headersTimeout = 5000; server.maxRequestsPerSocket = 50;
server.on('error', error => { console.error(error.message); process.exitCode = 1; });
server.listen(port, host, () => console.log(JSON.stringify({ url: `http://${host}:${port}/`, address: host, port, pid: process.pid, demo: headers['X-KDL-Demo'], sourceSha256: manifest.sha256, publicAssets: assets.size, startedAt: new Date().toISOString() })));
