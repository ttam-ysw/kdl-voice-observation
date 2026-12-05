import { createServer as httpServer } from 'node:http';
import { createServer as httpsServer } from 'node:https';
import { X509Certificate } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appRoot } from './files.mjs';
import { m021LocalAssets } from './m021-local.mjs';
import { loadM014LanCertificate, checkPhoneBoundary } from '../backend/m014-iphone.mjs';
import { allowedPeer, certificateProfile } from './serve-iphone-lan.mjs';
import { m014Headers } from '../backend/m014-server.mjs';
import { bodyLength, readBody, metadataJson, noBody } from '../adapters/asr-http.mjs';
import { fail, safeError } from '../backend/asr/contract.mjs';

// Both phones can use the disabled-ASR preparation entry. No credentials or
// allowance loader exists here; paid testing uses a separately authorized run.
export async function createM021PhoneServers({ certificate, assets, manifest, httpsPort = 4211, httpPort = 4212 }) {
  for (const port of [httpsPort, httpPort]) if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('INVALID_PORT');
  if (httpsPort === httpPort) throw Error('DISTINCT_PORTS_REQUIRED');
  const address = certificate.boundary.address, origin = `https://${address}:${httpsPort}`, setupUrl = `http://${address}:${httpPort}`;
  let readers = 0;
  const secure = httpsServer({ key: certificate.key, cert: certificate.cert, minVersion: 'TLSv1.2', maxHeaderSize: 8192 }, async (req, res) => {
    req.pause(); let bytes, reading = false;
    const send = (status, body, type = 'application/json; charset=utf-8') => {
      res.writeHead(status, { ...m014Headers, 'X-KDL-Mode': 'M021-phone-ASR-disabled', 'X-KDL-Build-Sha256': manifest.sha256, 'Content-Type': type, 'Content-Length': body.length }); res.end(req.method === 'HEAD' ? undefined : body);
    };
    try {
      checkPhoneBoundary(req, origin, certificate.boundary);
      if (req.url.startsWith('/api/')) {
        if (req.url !== '/api/m014/connect') fail('ASR_DISABLED');
        if (req.method !== 'POST' || req.headers.origin !== origin || req.headers['sec-fetch-site'] !== 'same-origin' || req.headers['x-kdl-request'] !== '1' || req.headers['content-type'] !== 'application/json') fail('CROSS_ORIGIN_NOT_ALLOWED');
        const length = bodyLength(req, 1024); if (readers >= 2) fail('BUSY'); readers++; reading = true;
        bytes = await readBody(req, length); const input = metadataJson(bytes);
        if (Object.keys(input).sort().join(',') !== 'createdAt,sessionId' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(input.sessionId) || typeof input.createdAt !== 'string' || !Number.isFinite(Date.parse(input.createdAt))) fail('INVALID_REQUEST');
        send(200, Buffer.from('{"ok":true,"ready":false,"code":"ASR_DISABLED"}')); return;
      }
      if (!['GET', 'HEAD'].includes(req.method)) fail('UNSUPPORTED_METHOD'); noBody(req);
      if (req.url === '/favicon.ico') { send(204, Buffer.alloc(0)); return; }
      const asset = assets.get(req.url === '/' ? '/local-transcription.html' : req.url); if (!asset) fail('NOT_FOUND');
      send(200, asset.bytes, asset.type);
    } catch (error) { const safe = safeError(error); send(safe.status, Buffer.from(JSON.stringify({ ok: false, error: { code: safe.code, outcome: safe.outcome, automaticRetry: false } }))); }
    finally { bytes?.fill(0); if (reading) readers--; }
  });
  const root = new X509Certificate(certificate.ca);
  const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>M021 手机测试准备</title><link rel="stylesheet" href="/setup.css"><body><main><h1>M021 手机测试准备</h1><p>安卓Chrome和iPhone Safari都连接电脑所在路由器的Wi-Fi，使用下面同一个地址。当前语音识别关闭；录音和虚构账本保存在本机浏览器。</p><section><h2>1 · HTTPS测试证书</h2><p>已安装并信任同一张KDL测试证书的iPhone无需重复安装。安卓需在系统设置中安装CA证书，菜单因机型而异。证书只用于本次局域网HTTPS测试。</p><p><a class="button" href="/kdl-lan-test-root.cer">安卓：下载CA证书</a></p><p><a class="button" href="/kdl-lan-test.mobileconfig">iPhone：下载证书描述文件</a></p><p>iPhone安装后，在“设置 → 通用 → 关于本机 → 证书信任设置”启用完全信任。</p></section><section><h2>2 · 打开测试页面</h2><p><a class="button" href="${origin}/">进入M021手机测试</a></p><p>新建虚构课堂后点击 Go，允许麦克风权限并等待入场。进入后按住说话、松开保存；小于0.8秒松手会取消。识别尚未开放时，可按页面提示手动输入虚构原文。</p><p>先验证回放、刷新和关闭重开，随后再按电脑给出的分组步骤验证导出与清理。请勿用旧课堂做清理测试。</p></section><details><summary>证书与入口信息</summary><p>固定测试地址：${origin}/</p><p>证书SHA-256：<code>${root.fingerprint256}</code></p><p>有效至：${root.validTo}</p><p>构建：<code>${manifest.sha256}</code></p><p>证书安装需要本人在设备上操作。结束测试后可从系统证书或描述文件设置移除。电脑不会读取手机课堂记录。</p></details></main></body></html>`;
  const setupAssets = new Map([
    ['/', { bytes: Buffer.from(html), type: 'text/html; charset=utf-8' }],
    ['/setup.css', { bytes: await readFile(resolve(appRoot, 'diagnostics/iphone-setup.css')), type: 'text/css; charset=utf-8' }],
    ['/kdl-lan-test-root.cer', { bytes: root.raw, type: 'application/x-x509-ca-cert' }],
    ['/kdl-lan-test.mobileconfig', { bytes: certificateProfile(root, root.subject.replace(/^CN=/, '')), type: 'application/x-apple-aspen-config' }],
  ]);
  const setup = httpServer((req, res) => {
    const send = (status, asset = { bytes: Buffer.alloc(0), type: 'text/plain' }) => { res.writeHead(status, { ...m014Headers, 'Permissions-Policy': 'microphone=(), camera=(), geolocation=()', 'Content-Type': asset.type, 'Content-Length': asset.bytes.length }); res.end(req.method === 'HEAD' ? undefined : asset.bytes); };
    if (!allowedPeer(req.socket.remoteAddress, certificate.boundary) || req.headers.host !== `${address}:${httpPort}`) return send(403);
    if (!['GET', 'HEAD'].includes(req.method)) return send(405);
    if (req.headers['transfer-encoding'] || req.headers['content-length'] && req.headers['content-length'] !== '0') return send(400);
    const asset = setupAssets.get(req.url); send(asset ? 200 : 404, asset);
  });
  for (const server of [secure, setup]) { server.requestTimeout = 10000; server.headersTimeout = 5000; server.keepAliveTimeout = 1000; server.maxConnections = 32; }
  const stop = async () => { await Promise.all([secure, setup].map(server => new Promise(done => { server.close(done); server.closeAllConnections(); }))); };
  try { for (const [server, port] of [[secure, httpsPort], [setup, httpPort]]) await new Promise((done, reject) => { server.once('error', reject); server.listen(port, address, () => { server.off('error', reject); done(); }); }); }
  catch (error) { await stop(); throw error; }
  return { secure, setup, stop, origin, setupUrl, sha256: manifest.sha256 };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.slice(2).some(arg => !/^--(?:https-port|http-port)=\d+$/.test(arg))) throw Error('UNKNOWN_ARGUMENT');
  const info = JSON.parse(await readFile(resolve(appRoot, 'evidence/m012-iphone-lan/certificate-info.json'), 'utf8'));
  const certificate = await loadM014LanCertificate(info.configPath);
  const runtime = await createM021PhoneServers({ certificate, ...await m021LocalAssets(),
    httpsPort: Number(process.argv.find(a => a.startsWith('--https-port='))?.slice(13) || 4211),
    httpPort: Number(process.argv.find(a => a.startsWith('--http-port='))?.slice(12) || 4212) });
  console.log(JSON.stringify({ origin: runtime.origin, setupUrl: runtime.setupUrl, pid: process.pid, sha256: runtime.sha256, paidChannel: false, certificateExpiresAt: certificate.expiresAt }));
}
