import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appRoot, frontendRoot, ensureNoLinks, hash, validateManifest, validFrontendName } from './files.mjs';
import { securityHeaders } from './serve.mjs';

export const outputRoot = resolve(appRoot, 'dist-m021');
export async function buildM021(destination = outputRoot, entry = 'm021.html') {
  const files = {}, bytes = new Map();
  async function visit(name) {
    if (bytes.has(name)) return;
    if (!validFrontendName(name)) throw new Error('Invalid frontend dependency');
    const path = resolve(frontendRoot, name); await ensureNoLinks(appRoot, path);
    const value = await readFile(path); bytes.set(name, value);
    if (['.js', '.mjs', '.html', '.css'].includes(extname(name))) {
      for (const match of value.toString('utf8').matchAll(/(?:from\s*|new URL\(\s*|(?:href|src)=|@import\s*)['"](\.\/[^'"?#]+)['"]/g)) {
        const child = resolve(dirname(path), match[1]).slice(frontendRoot.length + 1).replaceAll('\\', '/'); await visit(child);
      }
    }
  }
  await visit(entry); bytes.set('index.html', bytes.get(entry));
  for (const name of [...bytes.keys()].sort()) {
    const path = resolve(destination, name); await ensureNoLinks(appRoot, path, { allowMissing: true }); await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes.get(name)); files[name] = hash(bytes.get(name));
  }
  const manifest = { files, sha256: hash(JSON.stringify(files)) }; validateManifest(manifest);
  await writeFile(resolve(destination, 'build-manifest.json'), JSON.stringify(manifest, null, 2) + '\n'); return manifest;
}

export async function createM021Server(destination = outputRoot) {
  await ensureNoLinks(appRoot, resolve(destination, 'build-manifest.json'));
  const manifest = validateManifest(JSON.parse(await readFile(resolve(destination, 'build-manifest.json'), 'utf8')));
  const assets = new Map(), types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };
  for (const [name, sha] of Object.entries(manifest.files)) {
    const path = resolve(destination, name); await ensureNoLinks(appRoot, path); const value = await readFile(path);
    if (hash(value) !== sha) throw new Error('Demo build changed: ' + name); assets.set('/' + name, value);
  }
  const server = createServer((req, res) => {
    const headers = { ...securityHeaders, 'X-KDL-Demo': destination === outputRoot ? 'M021-ui-r3' : destination.endsWith('dist-m021-r8') ? 'M021-ui-r8' : destination.endsWith('dist-m021-r7') ? 'M021-ui-r7' : destination.endsWith('dist-m021-r6') ? 'M021-ui-r6-paint' : 'M021-ui-r4', 'X-KDL-Source-Sha256': manifest.sha256 };
    const reject = (status, body = '') => { res.writeHead(status, { ...headers, 'Content-Type': 'text/plain; charset=utf-8' }); res.end(req.method === 'HEAD' ? undefined : body); };
    if (!['127.0.0.1', '::1'].includes(req.socket.remoteAddress) || ![`127.0.0.1:${server.address().port}`, `localhost:${server.address().port}`].includes(req.headers.host)) return reject(403);
    if (!['GET', 'HEAD'].includes(req.method)) return reject(405);
    if (req.headers['transfer-encoding'] || (req.headers['content-length'] && req.headers['content-length'] !== '0')) return reject(400);
    let path; try { path = decodeURIComponent((req.url || '').split('?')[0]); } catch { return reject(400); }
    if (path === '/') path = '/m021.html';
    if (path === '/favicon.ico') return reject(204);
    const value = assets.get(path); if (!value) return reject(404);
    res.writeHead(200, { ...headers, 'Content-Type': `${types[extname(path)]}; charset=utf-8`, 'Content-Length': value.length }); res.end(req.method === 'HEAD' ? undefined : value);
  });
  server.requestTimeout = 5000; server.headersTimeout = 5000; return { server, manifest };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const destination = process.argv.includes('--r8') ? resolve(appRoot, 'dist-m021-r8') : process.argv.includes('--r7') ? resolve(appRoot, 'dist-m021-r7') : process.argv.includes('--r6') ? resolve(appRoot, 'dist-m021-r6') : process.argv.includes('--r4') ? resolve(appRoot, 'dist-m021-r4') : outputRoot;
  if (process.argv.includes('--build')) { const manifest = await buildM021(destination); console.log(JSON.stringify({ built: true, assets: Object.keys(manifest.files).length, sha256: manifest.sha256 })); }
  else {
    const port = Number(process.argv.find(value => value.startsWith('--port='))?.slice(7) || 4209);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid port');
    const { server, manifest } = await createM021Server(destination); server.listen(port, '127.0.0.1', () => console.log(JSON.stringify({ url: `http://127.0.0.1:${port}/`, sha256: manifest.sha256 }))); 
  }
}

