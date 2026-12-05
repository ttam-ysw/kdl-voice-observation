import http from 'node:http';
import { asrConfiguration } from '../config/asr.mjs';
import { serverConfiguration } from '../config/server.mjs';
import { createAsrHttpHandler } from '../adapters/asr-http.mjs';
import { validateAudio } from './asr/audio.mjs';
import { createAliyunProvider } from './asr/aliyun.mjs';
import { createDoubaoProvider } from './asr/doubao.mjs';
import { createJobManager } from './asr/jobs.mjs';

// Dependency injection is only for in-process tests; no HTTP route configures these functions.
/** @param {import('./types/asr-http.ts').AsrServerOptions} options */
export function createAsrServer({ port = 4174, configuration = asrConfiguration(), dependencies = {}, providerOptions } = {}) {
  const local = serverConfiguration({ port });
  const provider = configuration.provider === 'doubao'
    ? createDoubaoProvider(configuration, providerOptions) : createAliyunProvider(configuration);
  const manager = createJobManager({ configuration, validateAudio,
    transcribe: provider, ...dependencies });
  const server = http.createServer({ maxHeaderSize: 8192, headersTimeout: 5000,
    requestTimeout: 10000, keepAliveTimeout: 1000, requireHostHeader: true,
    connectionsCheckingInterval: 1000 });
  server.maxHeadersCount = 32;
  server.maxRequestsPerSocket = 1;
  server.maxConnections = 16;
  server.setTimeout(10000, (socket) => socket.destroy());
  server.on('request', createAsrHttpHandler({ configuration, manager,
    getPort: () => /** @type {import('node:net').AddressInfo | null} */ (server.address())?.port ?? local.port }));
  for (const event of ['checkContinue', 'checkExpectation']) {
    server.on(event, (request, response) => {
      request.pause();
      response.writeHead(417, { connection: 'close', 'content-length': '0' });
      response.end(); response.once('finish', () => request.destroy());
    });
  }
  for (const event of ['upgrade', 'connect']) server.on(event, (_request, socket) => socket.destroy());
  server.on('clientError', (_error, socket) => {
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    else socket.destroy();
  });
  server.once('close', () => manager.close());
  return { server, manager, configuration, host: local.host, port: local.port };
}

/** @param {import('./types/asr-http.ts').AsrServerOptions} options */
export async function startAsrServer(options = {}) {
  const runtime = createAsrServer(options);
  await new Promise((resolve, reject) => {
    runtime.server.once('error', reject);
    runtime.server.listen(runtime.port, runtime.host, () => {
      runtime.server.off('error', reject); resolve(undefined);
    });
  });
  return runtime;
}
