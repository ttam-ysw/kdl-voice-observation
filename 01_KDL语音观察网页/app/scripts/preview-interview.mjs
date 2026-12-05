// Read-only, loopback-only preview. Serves only the interview's import graph.
// No API routes, secrets, vendor adapters, model calls or product databases.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, resolve, relative, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appRoot, ensureNoLinks } from './files.mjs';

export async function startInterviewPreview({ port = 4295 } = {}) {
  const files = new Map();
  async function visit(file) {
    const key = '/' + relative(appRoot, file).replaceAll('\\', '/');
    if (files.has(key)) return;
    await ensureNoLinks(appRoot, file);
    const bytes = await readFile(file); files.set(key, bytes);
    for (const match of bytes.toString('utf8').matchAll(/(?:from\s*|import\s*|(?:href|src)=)['"](\.{1,2}\/[^'"?#]+)['"]/g)) await visit(resolve(dirname(file), match[1]));
  }
  const entry = '/frontend/interview-preview.html';
  await visit(resolve(appRoot, '.' + entry));
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (pathname === '/') { res.writeHead(302, { location: entry }); res.end(); return; }
    if (!['GET', 'HEAD'].includes(req.method) || !files.has(pathname)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': ({ '.html': 'text/html', '.css': 'text/css' }[extname(pathname)] || 'text/javascript') + '; charset=utf-8',
      'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; media-src blob:; img-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'" });
    res.end(req.method === 'HEAD' ? undefined : files.get(pathname));
  });
  await new Promise((done, fail) => { server.once('error', fail); server.listen(port, '127.0.0.1', done); });
  return { server, url: `http://127.0.0.1:${server.address().port}/`, close: () => new Promise(done => server.close(done)) };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const runtime = await startInterviewPreview();
  console.log(JSON.stringify({ url: runtime.url, cloud: 'disabled', persistence: 'browser-only', pid: process.pid }));
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => runtime.close());
}
