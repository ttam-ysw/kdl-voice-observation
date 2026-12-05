import { createAsrServer } from './asr-server.mjs';
import { boundary, readBody, bodyLength, noBody, metadataJson } from '../adapters/asr-http.mjs';
import { ASR_LIMITS } from '../config/asr.mjs';
import { AsrError, fail, safeError, containsSecret, ticketPattern } from './asr/contract.mjs';
import { asrRoute } from './core/asr-api.mjs';
import { createAsrBrowserState, requireAsrGrant, executeAsrRequest } from './core/asr-service.mjs';
export const m014Headers = {
  'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY', 'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; font-src 'none'; connect-src 'self'; media-src blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  'Permissions-Policy': 'microphone=(self), camera=(), geolocation=(), payment=()',
};

/** Same-origin browser gateway. No API exists to enable billing or supply provider secrets.
 * @param {import('./types/team-gateway.ts').M014ServerOptions} options */
export function createM014Server({ assets, manifest, authorization, identifyMember, now = () => Date.now(), classroomNitro, firstTextAck, ...options }) {
  const runtime = createAsrServer(options), { server, manager, configuration } = runtime;
  server.removeAllListeners('request');
  const state = createAsrBrowserState(now());
  const maxReaders = identifyMember ? 24 : ASR_LIMITS.bodyReaders;
  // The HttpOnly cookie identifies this browser. Each classroom has a separate
  // capability, so starting the next class cannot revoke in-flight work from
  // the previous one or reuse its authority for another classroom.
  let readers = 0;
  const secrets = [configuration.apiKey, configuration.clientToken];
  const readied = () => configuration.ready && authorization?.enabled;
  /** @type {import('./core/asr-service.mjs').AsrServicePorts} */
  const ports = { manager, authorization, state, team: Boolean(identifyMember), now, ready: readied, firstTextAck,
    notReadyCode: () => configuration.code ?? 'ASR_DISABLED' };
  /** @param {import('node:http').ServerResponse} res @param {number} code @param {unknown} value
   * @param {string | undefined} method @param {import('node:http').OutgoingHttpHeaders} extra */
  function send(res, code, value, method, extra = {}) {
    if (containsSecret(value, secrets)) { code = 500; value = { ok: false, error: { code: 'SENSITIVE_RESPONSE' } }; }
    const body = Buffer.from(JSON.stringify(value));
    if (res.destroyed || res.headersSent) return;
    res.writeHead(code, { ...m014Headers, ...extra, 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length });
    res.end(method === 'HEAD' ? undefined : body);
  }
  /** @param {import('node:http').IncomingMessage} req */
  function sameOrigin(req) {
    if ((req.headers.origin !== `http://${req.headers.host}` && !(req.method === 'GET' && req.headers.origin === undefined)) || req.headers['sec-fetch-site'] !== 'same-origin'
      || req.headers['x-kdl-request'] !== '1') fail('CROSS_ORIGIN_NOT_ALLOWED');
  }
  /** @param {import('node:http').IncomingMessage} req */
  function cookie(req) {
    const pairs = String(req.headers.cookie ?? '').split(';').map(x => x.trim()).filter(x => x.startsWith('kdl_m014='));
    return pairs.length === 1 ? pairs[0].slice(9) : null;
  }
  /** @param {import('node:http').IncomingMessage} req @param {string} owner */
  function requireGrant(req, owner) {
    sameOrigin(req);
    return requireAsrGrant(ports, req.headers['x-kdl-page'], owner, identifyMember ? null : cookie(req));
  }
  server.on('request', async (req, res) => {
    req.pause(); res.once('finish', () => req.destroy());
    /** @type {Buffer | undefined} */
    let bytes;
    let ownsReader = false;
    /** @type {string | undefined} */
    let uploadTicket;
    /** @param {unknown} error */
    const sendFailure = error => {
      if (uploadTicket) manager.uploadFailed(uploadTicket, error);
      const safe = safeError(error); send(res, safe.status, { ok: false, error: { code: safe.code, outcome: safe.outcome, automaticRetry: false } }, req.method);
    };
    /** @param {import('./core/asr-service.mjs').AsrRequest} request */
    async function dispatch(request) {
      /** @param {import('./core/asr-service.mjs').AsrResponse} value */
      const deliver = value => send(res, value.status, value.body, req.method, value.headers ?? {});
      // Only the six documented raw routes bind Nitro. Old suffix aliases retain
      // the same TS service through the inline path instead of a wider H3 route.
      if (classroomNitro?.capabilities?.includes('asr') && asrRoute(req.url, req.method)) {
        await classroomNitro.invokeClassroomNitro(classroomNitro.listener, req, res,
          { kind: 'asr', ports, request, send: deliver, onError: sendFailure,
            onAsrError: value => sendFailure(new AsrError(value.code, value.outcome)) });
      } else deliver(executeAsrRequest(ports, request));
    }
    try {
      boundary(req, /** @type {import('node:net').AddressInfo} */ (server.address()).port);
      // Reject duplicate cookies/capability headers, including values Node would join.
      const watched = ['cookie', 'x-kdl-page', 'x-kdl-request', 'sec-fetch-site'];
      for (const name of watched) if (req.rawHeaders.filter((_, i) => i % 2 === 0).filter(h => h.toLowerCase() === name).length > 1) fail('INVALID_HEADERS');
      if (!req.url.startsWith('/api/')) {
        if (!(/** @type {(string | undefined)[]} */ (['GET', 'HEAD'])).includes(req.method)) fail('UNSUPPORTED_METHOD'); noBody(req);
        const asset = assets.get(req.url === '/' ? '/local-transcription.html' : req.url);
        if (!asset) fail('NOT_FOUND');
        res.writeHead(200, { ...m014Headers, 'X-KDL-Mode': 'M014-local-transcription', 'X-KDL-Build-Sha256': manifest.sha256,
          'Content-Type': asset.type, 'Content-Length': asset.bytes.length });
        res.end(req.method === 'HEAD' ? undefined : asset.bytes); return;
      }
      sameOrigin(req);
      const owner = identifyMember ? identifyMember(req) : '';
      if (req.url === '/api/m014/recover' || req.url === '/api/m014/ack') {
        // Read-only recovery uses the persisted opaque ticket AND its full identity.
        // It cannot issue a browser grant, reserve a job, submit audio, or consume quota.
        if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json') fail('INVALID_REQUEST');
        const length = bodyLength(req, ASR_LIMITS.metadataBytes + (req.url.endsWith('/ack') ? 512 : 100));
        if (readers >= maxReaders) fail('BUSY'); readers++; ownsReader = true;
        bytes = await readBody(req, length);
        await dispatch({ target: req.url, method: req.method, actor: owner, input: metadataJson(bytes) }); return;
      }
      if (req.url === '/api/m014/connect') {
        if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json') fail('INVALID_REQUEST');
        const length = bodyLength(req, 1024);
        if (readers >= maxReaders) fail('BUSY'); readers++; ownsReader = true;
        bytes = await readBody(req, length);
        await dispatch({ target: req.url, method: req.method, actor: owner, input: metadataJson(bytes), cookie: identifyMember ? null : cookie(req) }); return;
      }
      const access = requireGrant(req, owner);
      if (!readied()) fail(configuration.code ?? 'ASR_DISABLED');
      const root = req.url === '/api/v1/asr/jobs', parts = req.url.split('/'), ticket = parts[5];
      const item = parts.length === 6 && ticketPattern.test(ticket), upload = parts.length === 7 && ticketPattern.test(ticket) && parts[6] === 'audio';
      if (!root && !item && !upload) fail('NOT_FOUND');
      if (!root && identifyMember) manager.assertOwner(ticket, owner);
      if (!root && manager.uploadMetadata(ticket).sessionId !== access.sessionId) fail('UNAUTHORIZED');
      if (item && (/** @type {(string | undefined)[]} */ (['GET', 'DELETE'])).includes(req.method)) {
        noBody(req); await dispatch({ target: req.url, method: /** @type {string} */ (req.method), actor: owner }); return;
      }
      if (!(root && req.method === 'POST') && !(upload && req.method === 'PUT')) fail('UNSUPPORTED_METHOD');
      const length = bodyLength(req, root ? ASR_LIMITS.metadataBytes : ASR_LIMITS.audioBytes);
      if (root && req.headers['content-type'] !== 'application/json') fail('UNSUPPORTED_MEDIA');
      const metadata = upload ? manager.uploadMetadata(ticket) : null;
      if (upload && (length !== /** @type {import('./types/asr-contract.ts').AsrMetadata} */ (metadata).byteLength || req.headers['content-type'] !== /** @type {import('./types/asr-contract.ts').AsrMetadata} */ (metadata).mimeType)) fail('INVALID_REQUEST');
      if (readers >= maxReaders) fail('BUSY'); readers++; ownsReader = true;
      if (upload) { uploadTicket = ticket; manager.uploadStarted(ticket); }
      bytes = await readBody(req, length);
      await dispatch({ target: req.url, method: /** @type {string} */ (req.method), actor: owner,
        input: root ? metadataJson(bytes) : undefined, bytes, grant: access, metadata: metadata ?? undefined });
    } catch (error) {
      sendFailure(error);
    } finally { bytes?.fill(0); if (ownsReader) readers--; }
  });
  return runtime;
}
