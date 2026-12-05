import { handleRequest } from '../backend/core.mjs';

// 这是已归一化 HTTP 描述到核心的映射，不是阿里云内置运行时 Handler。
// 未实现 event/base64/requestContext 解析、鉴权、监听或云部署。
export function mapFunctionComputeHttp(description = {}) {
  if (description === null || typeof description !== 'object' || Array.isArray(description)) {
    return handleRequest(description);
  }
  return handleRequest({ method: description.method, path: description.path });
}

export const FUNCTION_COMPUTE_BOUNDARY = Object.freeze({
  target: 'custom-runtime-http',
  implemented: 'normalized-method-path-mapping-only',
  cloudEntryReady: false,
  deployed: false,
  audioAccepted: false,
});
