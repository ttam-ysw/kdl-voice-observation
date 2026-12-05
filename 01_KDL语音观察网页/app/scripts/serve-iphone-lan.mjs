import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { readFile } from 'node:fs/promises';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { networkInterfaces } from 'node:os';
import { X509Certificate, createPrivateKey, randomUUID } from 'node:crypto';
import { appRoot, hash, ensureNoLinks, validateManifest } from './files.mjs';
import { localRoot } from './build-m011-local.mjs';
import { securityHeaders } from './serve.mjs';

/** @param {unknown} value */
export function ipv4(value) {
  const parts = String(value).split('.');
  if (parts.length !== 4 || parts.some(part => !/^(0|[1-9]\d{0,2})$/.test(part) || Number(part) > 255)) return null;
  return parts.reduce((out, part) => ((out << 8) | Number(part)) >>> 0, 0);
}
/** @param {string} address @param {import('../backend/types/deployment-transport.ts').NetworkInterfaces} interfaces
 * @returns {import('../backend/types/deployment-transport.ts').LanBoundary} */
export function lanBoundary(address, interfaces = networkInterfaces()) {
  const host = ipv4(address);
  if (host === null || !(host >>> 24 === 10 || host >>> 20 === 0xac1 || host >>> 16 === 0xc0a8)) throw new Error('A current private LAN IPv4 address is required.');
  const nic = Object.values(interfaces).flat().find(item => /** @type {import('node:os').NetworkInterfaceInfo} */ (item).family === 'IPv4' && !/** @type {import('node:os').NetworkInterfaceInfo} */ (item).internal && /** @type {import('node:os').NetworkInterfaceInfo} */ (item).address === address);
  const mask = ipv4(nic?.netmask);
  if (!nic || mask === null || !mask) throw new Error('Selected LAN interface is unavailable.');
  return { address, netmask: nic.netmask, mask, subnet: host & mask };
}
/** @param {unknown} remoteAddress @param {import('../backend/types/deployment-transport.ts').PeerBoundary} boundary */
export function allowedPeer(remoteAddress, boundary) {
  const remote = ipv4(remoteAddress);
  return remote !== null && (remote & boundary.mask) === boundary.subnet;
}
/** @param {unknown} value */
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
/** @param {import('node:crypto').X509Certificate} root @param {unknown} name */
export function certificateProfile(root, name) {
  const id = randomUUID(), certId = randomUUID();
  return Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>PayloadType</key><string>Configuration</string><key>PayloadVersion</key><integer>1</integer>
<key>PayloadIdentifier</key><string>local.kdl.lan-test.${id}</string><key>PayloadUUID</key><string>${id}</string>
<key>PayloadDisplayName</key><string>${escape(name)}</string><key>PayloadDescription</key><string>KDL局域网录音测试证书。只包含证书，不含应用、VPN或设备管理。</string>
<key>PayloadRemovalDisallowed</key><false/><key>PayloadContent</key><array><dict>
<key>PayloadType</key><string>com.apple.security.root</string><key>PayloadVersion</key><integer>1</integer>
<key>PayloadIdentifier</key><string>local.kdl.lan-test.${id}.certificate</string><key>PayloadUUID</key><string>${certId}</string>
<key>PayloadDisplayName</key><string>${escape(name)}</string><key>PayloadCertificateFileName</key><string>kdl-lan-test-root.cer</string>
<key>PayloadContent</key><data>${root.raw.toString('base64')}</data></dict></array></dict></plist>`);
}

/** @param {import('../backend/types/deployment-transport.ts').LanServerOptions} options */
export async function createIphoneLanServers({ configPath, httpPort = 4188, httpsPort = 4187 }) {
  for (const port of [httpPort, httpsPort]) if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Use an unprivileged fixed port.');
  if (httpPort === httpsPort) throw new Error('Setup and HTTPS must use different ports.');
  const privateRoot = dirname(resolve(configPath));
  for (const name of ['server-config.json', 'server.key', 'server.crt', 'root.crt']) await ensureNoLinks(privateRoot, resolve(privateRoot, name));
  if (resolve(configPath) !== resolve(privateRoot, 'server-config.json')) throw new Error('Expected the generated certificate config.');
  // Private certificate file retains its original partial guards and format.
  const config = /** @type {{address:string;schemaVersion?:unknown;rootSigningKeyRetained?:unknown;name:string}} */ (JSON.parse(await readFile(configPath, 'utf8'))), boundary = lanBoundary(config.address);
  if (config.schemaVersion !== 1 || config.rootSigningKeyRetained !== false || !/^KDL LAN Test \d{4}-\d{2}-\d{2}$/.test(config.name)) throw new Error('Invalid test certificate config.');
  const key = await readFile(resolve(privateRoot, 'server.key')), cert = await readFile(resolve(privateRoot, 'server.crt')), ca = await readFile(resolve(privateRoot, 'root.crt'));
  const leaf = new X509Certificate(cert), root = new X509Certificate(ca), now = Date.now();
  if (!root.ca || leaf.ca || !root.verify(root.publicKey) || !leaf.verify(root.publicKey) || !leaf.checkIssued(root)
    || !leaf.checkPrivateKey(createPrivateKey(key)) || !leaf.checkIP(boundary.address)
    || [root, leaf].some(item => now < Date.parse(item.validFrom) || now >= Date.parse(item.validTo))) throw new Error('Test certificate/key/address verification failed.');
  await ensureNoLinks(appRoot, resolve(localRoot, 'build-manifest.json'));
  const manifest = validateManifest(JSON.parse(await readFile(resolve(localRoot, 'build-manifest.json'), 'utf8')));
  const types = /** @type {Record<string, string>} */ ({ '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml' });
  const product = /** @type {Map<string, import('../backend/types/team-gateway.ts').GatewayAsset>} */ (new Map());
  for (const [name, sha] of Object.entries(manifest.files)) {
    const path = resolve(localRoot, name); await ensureNoLinks(appRoot, path);
    const bytes = await readFile(path); if (hash(bytes) !== sha) throw new Error('Public build changed: ' + name);
    product.set('/' + name, { bytes, type: types[extname(name)] });
  }
  if (!product.has('/local-recording.html')) throw new Error('Recording entry is missing.');
  const recordingUrl = `https://${boundary.address}:${httpsPort}/`, setupUrl = `http://${boundary.address}:${httpPort}/`;
  const setupTemplatePath = resolve(appRoot, 'diagnostics/iphone-setup.html'), setupCssPath = resolve(appRoot, 'diagnostics/iphone-setup.css');
  await ensureNoLinks(appRoot, setupTemplatePath); await ensureNoLinks(appRoot, setupCssPath);
  let html = await readFile(setupTemplatePath, 'utf8');
  for (const [name, value] of Object.entries({ CERTIFICATE_NAME: config.name, EXPIRES: new Date(root.validTo).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }), RECORDING_URL: recordingUrl, FINGERPRINT: root.fingerprint256 })) html = html.replaceAll(`{{${name}}}`, escape(value));
  const setup = new Map([
    ['/', { bytes: Buffer.from(html), type: types['.html'] }],
    ['/setup.css', { bytes: await readFile(setupCssPath), type: types['.css'] }],
    ['/kdl-lan-test.mobileconfig', { bytes: certificateProfile(root, config.name), type: 'application/x-apple-aspen-config' }],
    ['/kdl-lan-test-root.cer', { bytes: root.raw, type: 'application/x-x509-ca-cert' }],
  ]);
  /** @param {boolean} recording @returns {(request: import('node:http').IncomingMessage, response: import('node:http').ServerResponse) => void} */
  function handler(recording) {
    const port = recording ? httpsPort : httpPort;
    const headers = { ...securityHeaders, ...(recording ? {
      'Content-Security-Policy': securityHeaders['Content-Security-Policy'].replace("media-src 'none'", 'media-src blob:'),
      'Permissions-Policy': 'microphone=(self), camera=(), geolocation=(), payment=()',
      'X-KDL-Build-Sha256': manifest.sha256,
    } : {}), 'X-KDL-Mode': recording ? 'M012-LAN-HTTPS-recording' : 'M012-iPhone-certificate-setup' };
    return (request, response) => {
      /** @param {number} status @param {Buffer} bytes @param {string} type */
      const send = (status, bytes = Buffer.alloc(0), type = 'text/plain; charset=utf-8') => {
        response.writeHead(status, { ...headers, 'Content-Type': type, 'Content-Length': bytes.length }); response.end(request.method === 'HEAD' ? undefined : bytes);
      };
      if (!allowedPeer(request.socket.remoteAddress, boundary) || request.headers.host !== `${boundary.address}:${port}`) return send(403);
      if (!(/** @type {(string | undefined)[]} */ (['GET', 'HEAD'])).includes(request.method)) return send(405);
      if (request.headers['transfer-encoding'] || (request.headers['content-length'] && request.headers['content-length'] !== '0')) return send(400);
      let name; try { name = decodeURIComponent((request.url || '').split('?')[0]); } catch { return send(400); }
      if (name === '/favicon.ico') return send(204);
      const asset = recording ? name === '/' ? product.get('/local-recording.html') : name === '/iphone-setup.html' ? setup.get('/') : product.get(name) || setup.get(name) : setup.get(name);
      if (!asset) return send(404);
      send(200, asset.bytes, asset.type);
    };
  }
  const http = createHttpServer(handler(false)), https = createHttpsServer({ key, cert: Buffer.concat([cert, Buffer.from('\n'), ca]), minVersion: 'TLSv1.2' }, handler(true));
  for (const server of [http, https]) { server.requestTimeout = 5000; server.headersTimeout = 5000; server.keepAliveTimeout = 3000; server.maxRequestsPerSocket = 50; server.maxConnections = 32; }
  return { http, https, boundary, meta: { setupUrl, recordingUrl, address: boundary.address, netmask: boundary.netmask, publicAssets: product.size, buildSha256: manifest.sha256, certificateName: config.name, certificateExpiresAt: new Date(root.validTo).toISOString(), certificateFingerprintSha256: root.fingerprint256 } };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const configPath = process.argv.find(arg => arg.startsWith('--config='))?.slice(9);
  if (!configPath) throw new Error('Pass the private generated certificate config path.');
  const httpPort = Number(process.argv.find(arg => arg.startsWith('--http-port='))?.slice(12) || 4188), httpsPort = Number(process.argv.find(arg => arg.startsWith('--https-port='))?.slice(13) || 4187);
  const runtime = await createIphoneLanServers({ configPath, httpPort, httpsPort });
  try {
    for (const [server, port] of /** @type {[import('node:http').Server | import('node:https').Server, number][]} */ ([[runtime.https, httpsPort], [runtime.http, httpPort]])) await /** @type {Promise<void>} */ (new Promise((done, fail) => {
      server.once('error', fail); server.listen(port, runtime.boundary.address, () => { server.removeListener('error', fail); done(); });
    }));
    for (const server of [runtime.http, runtime.https]) server.on('error', error => console.error(error.message));
    console.log(JSON.stringify({ ...runtime.meta, pid: process.pid, startedAt: new Date().toISOString() }));
  } catch (error) { runtime.http.close(); runtime.https.close(); throw error; }
}
