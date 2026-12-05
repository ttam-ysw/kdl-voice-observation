import http from 'node:http';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

const classroom = '[A-Za-z0-9][A-Za-z0-9_-]{0,159}';
const eventPath = new RegExp(`^/api/fusion/classes/${classroom}/record-events$`);
const changesPath = new RegExp(`^/api/fusion/classes/${classroom}/changes(?:\\?(?:after=(?:0|[1-9][0-9]{0,15})(?:&limit=(?:[1-9][0-9]{0,2}))?|limit=(?:[1-9][0-9]{0,2})(?:&after=(?:0|[1-9][0-9]{0,15}))?))?$`);
const recordPath = new RegExp(`^/api/fusion/classes/${classroom}/records/${classroom}$`);
const splitPath = new RegExp(`^/api/fusion/classes/${classroom}/records/${classroom}/split$`);
const reviewPath = new RegExp(`^/api/fusion/classes/${classroom}/judgments/${classroom}/review$`);
const closePath = new RegExp(`^/api/fusion/classes/${classroom}/close$`);
const observersPath = new RegExp(`^/api/fusion/classes/${classroom}/observers$`);
const joinPath = new RegExp(`^/api/fusion/classes/${classroom}/join$`);
const sourcesPath = new RegExp(`^/api/fusion/classes/${classroom}/sources$`);
const classPath = new RegExp(`^/api/fusion/classes/${classroom}$`);

/** @param {string | undefined} target @param {string | undefined} method
 * @returns {import('./types/team-gateway.ts').FusionRoute | null} */
export function fusionRoute(target, method) {
  if (target === '/api/fusion/session' && method === 'GET') return 'session';
  if (target === '/api/fusion/config' && method === 'GET') return 'config';
  if (target === '/api/fusion/classes' && method === 'POST') return 'classes';
  if (eventPath.test(/** @type {string} */ (target)) && method === 'POST') return 'events';
  if (changesPath.test(/** @type {string} */ (target)) && method === 'GET') return 'changes';
  if (recordPath.test(/** @type {string} */ (target)) && method === 'GET') return 'record';
  if (splitPath.test(/** @type {string} */ (target)) && method === 'PUT') return 'split';
  if (reviewPath.test(/** @type {string} */ (target)) && method === 'PUT') return 'review';
  if (closePath.test(/** @type {string} */ (target)) && method === 'POST') return 'close';
  if (observersPath.test(/** @type {string} */ (target)) && method === 'POST') return 'observers';
  if (joinPath.test(/** @type {string} */ (target)) && method === 'POST') return 'join';
  if (sourcesPath.test(/** @type {string} */ (target)) && method === 'GET') return 'sources';
  if (classPath.test(/** @type {string} */ (target)) && method === 'GET') return 'classDetails';
  return null;
}

/** @param {unknown} value @returns {value is import('./types/team-gateway.ts').FusionBackend} */
export function validFusionBackend(value) {
  // Preserve the original property reads, optional access and comparison order.
  return /** @type {{host?: unknown} | null | undefined} */ (value)?.host === '127.0.0.1'
    && Number.isSafeInteger(/** @type {{port?: unknown}} */ (value).port)
    && /** @type {number} */ (/** @type {{port?: unknown}} */ (value).port) > 0
    && /** @type {number} */ (/** @type {{port?: unknown}} */ (value).port) <= 65535
    && Buffer.isBuffer(/** @type {{key?: unknown}} */ (value).key)
    && /** @type {{key: Buffer}} */ (value).key.length === 32;
}

/** @param {Buffer} secret @param {string | null} token */
export function csrfFor(secret, token) {
  return createHmac('sha256', secret).update(/** @type {string} */ (token)).digest('hex');
}

/** @param {Buffer} secret @param {string | null} token @param {unknown} supplied */
export function csrfMatches(secret, token, supplied) {
  if (typeof supplied !== 'string' || !/^[a-f0-9]{64}$/.test(supplied)) return false;
  return timingSafeEqual(Buffer.from(csrfFor(secret, token), 'hex'), Buffer.from(supplied, 'hex'));
}

/** @param {Buffer} key @param {string} timestamp @param {string} member @param {string} method @param {string} target @param {Buffer} body */
export function fusionSignature(key, timestamp, member, method, target, body) {
  const hash = createHash('sha256').update(body).digest('hex');
  return createHmac('sha256', key).update(`${timestamp}\n${member}\n${method}\n${target}\n${hash}`).digest('hex');
}

/** @param {unknown} backend @param {import('./types/team-gateway.ts').FusionForwardRequest} input
 * @returns {Promise<import('./types/team-gateway.ts').GatewayForwardResponse>} */
export function forwardFusion(backend, { member, target, method, body = Buffer.alloc(0), now = Date.now }) {
  if (!validFusionBackend(backend) || !fusionRoute(target, method) || target === '/api/fusion/session')
    throw Error('FUSION_BACKEND_INVALID');
  const timestamp = String(now());
  /** @type {import('node:http').OutgoingHttpHeaders} */
  const headers = {
    host: `${backend.host}:${backend.port}`, 'content-type': 'application/json',
    'x-kdl-fusion-member': member, 'x-kdl-fusion-timestamp': timestamp,
    'x-kdl-fusion-signature': fusionSignature(backend.key, timestamp, member, method, target, body),
  };
  if (method !== 'GET') headers['content-length'] = body.length;
  return new Promise((resolve, reject) => {
    const request = http.request({ host: backend.host, port: backend.port, path: target, method, headers,
      agent: false, timeout: 10000 }, response => {
      /** @type {Buffer[]} */
      const parts = []; let size = 0;
      response.on('data', part => {
        size += part.length;
        if (size > 512 * 1024) response.destroy(Error('FUSION_RESPONSE_TOO_LARGE'));
        else parts.push(part);
      });
      response.on('error', reject);
      response.on('end', () => resolve({ status: /** @type {number} */ (response.statusCode), bytes: Buffer.concat(parts) }));
    });
    request.on('timeout', () => request.destroy(Error('FUSION_BACKEND_TIMEOUT')));
    request.on('error', reject);
    request.end(body);
  });
}
