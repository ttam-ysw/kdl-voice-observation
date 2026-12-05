import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appRoot, frontendFiles, frontendRoot, distRoot, hash, ensureNoLinks, validateManifest } from './files.mjs';
import { development, parsePort } from '../config/development.mjs';

export const securityHeaders = Object.freeze({
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'none'; connect-src 'none'; media-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'Permissions-Policy': 'microphone=(), camera=(), geolocation=(), payment=()',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store'
});
/** @type {Record<string, string>} */
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml' };

export async function createFrontendServer({ built = false } = {}) {
  const root = built ? distRoot : frontendRoot;
  if (built) await ensureNoLinks(appRoot, resolve(root, 'build-manifest.json'));
  const manifest = built ? validateManifest(JSON.parse(await readFile(resolve(root, 'build-manifest.json'), 'utf8'))) : null;
  const names = built ? Object.keys(/** @type {import('../backend/types/deployment-entry.ts').PublicBuildManifest} */ (manifest).files) : await frontendFiles(root);
  const allowed = new Set(names.map(name => '/' + name));
  const server = createServer(async (request, response) => {
    /** @param {number} status @param {string} body */
    const finish = (status, body = '') => {
      response.writeHead(status, { ...securityHeaders, 'Content-Type': 'text/plain; charset=utf-8' });
      response.end(request.method === 'HEAD' ? '' : body);
    };
    try {
      const port = /** @type {import('node:net').AddressInfo} */ (server.address()).port;
      if (!(/** @type {(string | undefined)[]} */ ([`${development.host}:${port}`, `localhost:${port}`])).includes(request.headers.host)) return finish(403, '仅允许本机预览');
      if (!(/** @type {(string | undefined)[]} */ (['GET', 'HEAD'])).includes(request.method)) return finish(405, '不接收提交内容');
      if (request.headers['transfer-encoding'] || (request.headers['content-length'] && request.headers['content-length'] !== '0')) return finish(400, '不接收请求正文');
      const raw = (request.url ?? '').split('?')[0];
      // Do not normalize traversal into a permitted name.
      let name;
      try { name = decodeURIComponent(raw); } catch { return finish(400, '路径无效'); }
      if (name === '/favicon.ico') { response.writeHead(204, securityHeaders); return response.end(); }
      if (name === '/') name = '/index.html';
      if (name.includes('\\') || name.split('/').some(segment => segment === '..' || segment.startsWith('.')) || !allowed.has(name)) return finish(404, '页面不存在');
      await ensureNoLinks(appRoot, resolve(root, name.slice(1)));
      const content = await readFile(resolve(root, name.slice(1)));
      if (built && hash(content) !== /** @type {import('../backend/types/deployment-entry.ts').PublicBuildManifest} */ (manifest).files[name.slice(1)]) return finish(503, '构建文件已变化，请重新构建');
      response.writeHead(200, { ...securityHeaders, 'Content-Type': mime[extname(name)], 'Content-Length': content.length });
      response.end(request.method === 'HEAD' ? undefined : content);
    } catch { finish(500, '本地预览未就绪'); }
  });
  server.requestTimeout = 5000;
  server.headersTimeout = 5000;
  server.maxRequestsPerSocket = 50;
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const portArg = process.argv.find(arg => arg.startsWith('--port='))?.slice(7);
  const port = parsePort(portArg);
  const server = await createFrontendServer({ built: process.argv.includes('--built') });
  server.listen(port, development.host, () => console.log(`KDL纯前端交互预览：http://${development.host}:${port}（无后端、无录音）`));
}
