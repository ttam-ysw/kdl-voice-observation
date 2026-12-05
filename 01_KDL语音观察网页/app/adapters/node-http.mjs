import { errorResponse, handleRequest } from '../backend/core.mjs';
import { SERVER_DEFAULTS } from '../config/server.mjs';

export const SECURITY_HEADERS = Object.freeze({
  'cache-control': 'no-store',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'microphone=(), camera=(), geolocation=()',
  'cross-origin-resource-policy': 'same-origin',
  connection: 'close',
});

/** @param {import('node:http').IncomingMessage} request @param {string} name */
function header(request, name) {
  const value = request.headers?.[name];
  return typeof value === 'string' ? value : value === undefined ? undefined : null;
}

/** @param {import('node:http').IncomingMessage} request @param {number} port */
export function describeHttpRequest(request, port) {
  if ((request.rawHeaders?.length ?? 0) > SERVER_DEFAULTS.maxHeadersCount * 2) {
    return { rejection: errorResponse(431, 'TOO_MANY_HEADERS') };
  }
  const importantHeaders = new Set(['host', 'origin', 'content-length', 'transfer-encoding']);
  const seen = new Set();
  for (let index = 0; index < (request.rawHeaders?.length ?? 0); index += 2) {
    const key = String(request.rawHeaders[index]).toLowerCase();
    if (importantHeaders.has(key) && seen.has(key)) {
      return { rejection: errorResponse(400, 'DUPLICATE_BOUNDARY_HEADER') };
    }
    seen.add(key);
  }
  const host = header(request, 'host');
  if (!(/** @type {(string | null | undefined)[]} */ ([ `127.0.0.1:${port}`, `localhost:${port}` ])).includes(host)) {
    return { rejection: errorResponse(403, 'LOCAL_HOST_REQUIRED') };
  }
  const origin = header(request, 'origin');
  if (origin !== undefined && origin !== `http://${host}`) {
    return { rejection: errorResponse(403, 'CROSS_ORIGIN_NOT_ALLOWED') };
  }
  // 拒绝带正文的请求头，不添加 data/end 监听，不调用 read/resume/pipe。
  const length = header(request, 'content-length');
  const transfer = header(request, 'transfer-encoding');
  if (transfer !== undefined || (length !== undefined && length !== '0')) {
    return { rejection: errorResponse(413, 'REQUEST_BODY_NOT_ALLOWED') };
  }
  const contentType = header(request, 'content-type');
  if (contentType !== undefined) {
    return { rejection: errorResponse(415, 'CONTENT_TYPE_NOT_SUPPORTED') };
  }
  return { descriptor: { method: request.method, path: request.url } };
}

/** @param {import('node:http').ServerResponse} response @param {import('../backend/types/asr-http.ts').SkeletonResponse} result @param {string | undefined} method */
export function writeHttpResponse(response, result, method) {
  response.writeHead(result.statusCode, { ...result.headers, ...SECURITY_HEADERS });
  response.end(method === 'HEAD' ? '' : result.body);
}

/** @param {{getPort: () => number}} options */
export function createNodeHttpHandler({ getPort }) {
  if (typeof getPort !== 'function') throw new TypeError('A local port resolver is required.');
  /** @type {import('../backend/types/asr-http.ts').HttpHandler} */
  return function nodeHttpHandler(request, response) {
    // HTTP 栈可能已收到套接字字节；应用不读取、保存、转发或解析正文。
    request.pause();
    response.once('finish', () => request.destroy());
    const { rejection, descriptor } = describeHttpRequest(request, getPort());
    const result = rejection ?? handleRequest(descriptor);
    writeHttpResponse(response, result, request.method);
  };
}
