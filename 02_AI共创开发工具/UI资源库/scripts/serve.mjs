import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { libraryRoot, sourceMap } from './catalog.mjs';
const mobileManifest=JSON.parse(await readFile(resolve(libraryRoot,'基准/M027-手机卡牌-v1/来源清单.json'),'utf8'));
const publicFiles = new Map([
  ['/', 'preview/index.html'], ['/gallery.css', 'preview/gallery.css'],
  ['/gallery.js', 'preview/gallery.js'], ['/sample.html', 'preview/sample.html'],
  ['/sample.js', 'preview/sample.js'], ['/sample.css', 'preview/sample.css'],
  ...[...sourceMap].map(([name, path]) => ['/source/' + name, path]),
  ['/m027-mobile-v1/',mobileManifest.files.find(file=>file.name==='index.html').path],
  ...mobileManifest.files.map(file=>['/m027-mobile-v1/'+file.name,file.path]),
]);
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png' };
export function createLibraryServer() {
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'microphone=(), camera=(), geolocation=(), payment=()');
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src 'self'; connect-src 'none'; media-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'");
    if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405).end(); return; }
    try {
      const pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
      const file = publicFiles.get(pathname);
      if (!file) { res.writeHead(404).end('Not found'); return; }
      const bytes = await readFile(resolve(libraryRoot, file));
      res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream' });
      res.end(req.method === 'HEAD' ? undefined : bytes);
    } catch { res.writeHead(400).end('Invalid resource'); }
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const port = Number(process.argv.find(arg => arg.startsWith('--port='))?.split('=')[1] || 4236);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid port');
  const server = createLibraryServer();
  server.on('error', error => { console.error(error.message); process.exitCode = 1; });
  server.listen(port, '127.0.0.1', () => console.log(`UI资源库 http://127.0.0.1:${port}/ （本机、虚构数据、无业务服务）`));
}
