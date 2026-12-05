// 平台无关纯函数：不导入网络、文件、环境或音频模块；不接收正文。
/** @param {number} statusCode @param {string} code @returns {import('./types/asr-http.ts').SkeletonResponse} */
export function errorResponse(statusCode, code) {
  return {
    statusCode,
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ ok: false, code }) + '\n',
  };
}

/** @param {unknown} description */
export function handleRequest(description = {}) {
  if (description === null || typeof description !== 'object' || Array.isArray(description)) {
    return errorResponse(400, 'INVALID_REQUEST_DESCRIPTION');
  }
  const { method, path } = /** @type {{method?: unknown, path?: unknown}} */ (description);
  if (typeof method !== 'string' || typeof path !== 'string'
    || !/^[A-Z]+$/.test(method) || !path.startsWith('/')
    || path.startsWith('//') || /[\s\\?#]/.test(path) || path.length > 256) {
    return errorResponse(400, 'INVALID_REQUEST_DESCRIPTION');
  }
  if (path !== '/health') return errorResponse(404, 'ROUTE_NOT_IMPLEMENTED');
  if (method !== 'GET' && method !== 'HEAD') {
    const response = errorResponse(405, 'METHOD_NOT_ALLOWED');
    response.headers.allow = 'GET, HEAD';
    return response;
  }
  const body = JSON.stringify({
    ok: true,
    status: 'local-skeleton-ready',
    goal: 'M008',
    features: {
      recording: false,
      asr: false,
      persistence: false,
      export: false,
      cloudDeployment: false,
    },
  }) + '\n';
  return {
    statusCode: 200,
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: method === 'HEAD' ? '' : body,
  };
}
