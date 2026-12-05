import http from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseServerArguments, serverConfiguration } from '../config/server.mjs';
import { createNodeHttpHandler, writeHttpResponse } from '../adapters/node-http.mjs';
import { errorResponse } from './core.mjs';

/** @param {unknown} options */
export function createLocalServer(options = {}) {
  const configuration = serverConfiguration(options);
  const server = http.createServer({
    maxHeaderSize: configuration.maxHeaderSize,
    headersTimeout: configuration.headersTimeoutMs,
    requestTimeout: configuration.requestTimeoutMs,
    keepAliveTimeout: configuration.keepAliveTimeoutMs,
    requireHostHeader: true,
  });
  server.maxHeadersCount = configuration.maxHeadersCount;
  server.maxRequestsPerSocket = 1;
  server.setTimeout(configuration.socketTimeoutMs, (socket) => socket.destroy());
  server.on('request', createNodeHttpHandler({
    getPort: () => /** @type {import('node:net').AddressInfo | null} */ (server.address())?.port ?? configuration.port,
  }));
  // 不发送 100 Continue，也不接收后续正文。
  for (const event of ['checkContinue', 'checkExpectation']) {
    server.on(event, (request, response) => {
      request.pause();
      response.once('finish', () => request.destroy());
      writeHttpResponse(response, errorResponse(417, 'EXPECTATION_NOT_SUPPORTED'), request.method);
    });
  }
  server.on('upgrade', (_request, socket) => socket.destroy());
  server.on('connect', (_request, socket) => socket.destroy());
  server.on('clientError', (_error, socket) => {
    // 不记录请求行、音频或 Node 的原始错误对象。
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    else socket.destroy();
  });
  return server;
}

/** @param {unknown} options */
export async function startLocalServer(options = {}) {
  const configuration = serverConfiguration(options);
  const server = createLocalServer({ port: configuration.port });
  await new Promise((resolveListening, reject) => {
    server.once('error', reject);
    server.listen(configuration.port, configuration.host, () => {
      server.off('error', reject);
      resolveListening(undefined);
    });
  });
  return server;
}

const isMain = process.argv[1]
  && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    const args = process.argv.slice(2);
    const asrMode = args[0] === '--asr';
    const configuration = parseServerArguments(asrMode ? args.slice(1) : args);
    let server;
    if (asrMode) {
      const { asrConfiguration } = await import('../config/asr.mjs');
      const { startAsrServer } = await import('./asr-server.mjs');
      const privateConfiguration = asrConfiguration(process.env);
      delete process.env.KDL_ASR_API_KEY;
      delete process.env.KDL_ASR_CLIENT_TOKEN;
      ({ server } = await startAsrServer({ port: configuration.port, configuration: privateConfiguration }));
    } else server = await startLocalServer({ port: configuration.port });
    console.log(`KDL ${asrMode ? 'M013 ASR status' : 'M008 local health only'}: http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}/health`);
    for (const signal of ['SIGINT', 'SIGTERM']) {
      process.once(signal, () => {
        server.close();
        server.closeAllConnections();
      });
    }
  } catch {
    console.error('Local health server could not start. Check the command and port.');
    process.exitCode = 1;
  }
}
