import https from 'node:https';
import http from 'node:http';
import { randomBytes, createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createM014Server, m014Headers } from './m014-server.mjs';
import { ASR_LIMITS } from '../config/asr.mjs';
import { bodyLength, readBody, noBody, metadataJson } from '../adapters/asr-http.mjs';
import { fail, safeError } from './asr/contract.mjs';
import { createFairGate } from './asr/fair-gate.mjs';
import { registrationForOrigin } from '../config/site-registration.mjs';
import { csrfFor, csrfMatches, forwardFusion, fusionRoute, validFusionBackend } from './fusion-gateway.mjs';
import { onlineRoute, onlineErrorResponse, parseOnlineJson } from './m028-online-api.mjs';
import { executeOnlineClassroomRequest } from './core/online-classroom-service.mjs';
import { selectionRoute } from './core/online-classroom-api.mjs';
import { executeSelectionStream } from './core/selection-stream.mjs';
import { sharedRoute, SharedMaterialError, SHARED_LIMITS } from './m028-shared-api.mjs';
import { executeSharedMaterialRequest } from './core/shared-material-service.mjs';
import { evidenceRoute, EvidenceError, EVIDENCE_BODY_BYTES } from './m028-evidence-api.mjs';
import { executeEvidenceRequest } from './core/evidence-service.mjs';
import { interviewRoute, InterviewError, INTERVIEW_LIMITS } from './m028-interview-api.mjs';
import { executeInterviewRequest } from './core/interview-service.mjs';
import { createInterviewStreamGateway } from './core/interview-stream-gateway.mjs';
import { guidanceRoute, GuidanceError, GUIDANCE_BODY_BYTES } from './m028-guidance-api.mjs';
import { executeGuidanceRequest } from './core/guidance-service.mjs';
import { tgmdRoute, dispatchTgmdRequest, parseTgmdJson, tgmdErrorResponse, TGMD_BODY_BYTES } from './core/tgmd-api.mjs';
import { createNuxtFrontendPublication, createFrontendPublicationRegistry } from './nuxt-frontend.mjs';
import { assertValidatedFrontendStage } from './core/frontend-stage.mjs';
import { browserStopContentSecurityPolicy } from './core/frontend-release.mjs';

export const TEAM_LIMITS = Object.freeze({ ...ASR_LIMITS, concurrency: 20, queueLength: 40,
  queueTimeoutMs: 120000, maxJobs: 600, bodyReaders: 24 });
const cookieName = 'kdl_team';
/** @param {import('node:http').IncomingMessage} req */
const cookie = req => {
  const values = String(req.headers.cookie ?? '').split(';').map(s => s.trim()).filter(s => s.startsWith(cookieName + '='));
  return values.length === 1 ? values[0].slice(cookieName.length + 1) : null;
};

/** @param {import('./types/team-gateway.ts').TeamServerOptions} options
 * @returns {Promise<import('./types/team-gateway.ts').TeamRuntime>} */
export async function createTeamServer({ certificate, assets, manifest, configuration, authorization, members,
  port = 0, origin: configuredOrigin, browserStopControlOrigin, now = () => Date.now(), dependencies = {}, decodeConcurrency = 4, onRequestAdmitted,
  fusionBackend, onlineClassrooms, onlineMaterials, onlineEvidence, onlineInterviews, onlineGuidance, writeAdmission, firstTextAck, entryPath = '/local-transcription.html', frontendRelease, frontendStage, classroomNitro }) {
  if (frontendStage !== undefined) assertValidatedFrontendStage(frontendStage);
  if (classroomNitro && (!onlineClassrooms || typeof classroomNitro.listener !== 'function'
    || typeof classroomNitro.invokeClassroomNitro !== 'function')) throw Error('TEAM_CLASSROOM_NITRO_INVALID');
  if (!['/local-transcription.html', '/fusion-live.html'].includes(entryPath)
    || entryPath === '/fusion-live.html' && !assets.has(entryPath)) throw Error('TEAM_ENTRY_ASSET_MISSING');
  if (![2,4].includes(decodeConcurrency)) throw Error('DEPLOYMENT_DECODE_CONCURRENCY_INVALID');
  if (fusionBackend && !validFusionBackend(fusionBackend)) throw Error('FUSION_BACKEND_INVALID');
  const contentSecurityPolicy = browserStopContentSecurityPolicy(m014Headers['Content-Security-Policy'], configuredOrigin, browserStopControlOrigin);
  const frontend = frontendStage !== undefined || frontendRelease === undefined ? undefined : createNuxtFrontendPublication({
    assets, release: frontendRelease, contentSecurityPolicy,
    registration: registrationForOrigin(configuredOrigin),
  });
  const filing = registrationForOrigin(configuredOrigin);
  const entry = Buffer.from(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>KDL团队课堂观察</title>${filing ? '<link rel="stylesheet" href="/site-registration.css">' : ''}<script type="module" src="/m025-connect.js"></script><body class="registration-entry"><main><p id="status">正在连接你的团队入口…</p><a href="${entryPath}">查看本机已有记录</a></main>${filing}</body></html>`);
  const script = Buffer.from(`import {teamCopy} from '/m025-copy.js';const token=new URLSearchParams(location.hash.slice(1)).get('member');history.replaceState(null,'',location.pathname);if(!token){location.replace('${entryPath}');}else{try{const r=await fetch('/m025-connect',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'content-type':'application/json','x-kdl-request':'1'},body:JSON.stringify({token})});if(!r.ok)throw Error();location.replace('${entryPath}');}catch{document.getElementById('status').textContent=teamCopy.denied;}}`);
  const frontendPublications = frontendStage === undefined ? undefined : createFrontendPublicationRegistry({
    legacy: { assets: new Map([...assets, ['/', { bytes: entry, type: 'text/html; charset=utf-8' }],
      ['/m025-connect.js', { bytes: script, type: 'text/javascript; charset=utf-8' }]]), buildSha256: manifest.sha256 },
    initial: frontendStage, contentSecurityPolicy,
    registration: registrationForOrigin(configuredOrigin),
  });
  members.check();
  const requestGate = createFairGate({ concurrency: 1, queueLength: 100, spacingMs: 60 });
  const bridge = randomBytes(32).toString('hex');
  const csrfSecret = randomBytes(32);
  const inner = createM014Server({ port: 0, assets, manifest, configuration, authorization, now, firstTextAck,
    classroomNitro: classroomNitro?.capabilities?.includes('asr') ? classroomNitro : undefined,
    providerOptions: { pollMs: 1500, timeoutMs: 60000, async requestGate({ owner, signal, deadline, kind }) {
      const release = await requestGate.take(owner, signal, deadline);
      try { members.active(owner); if (now() >= Date.parse(/** @type {string} */ (authorization.expiresAt))) fail('ASR_DISABLED');
        onRequestAdmitted?.({ at: now(), kind });
      } finally { release(); }
    } },
    identifyMember(req) {
      if (req.headers['x-kdl-bridge'] !== bridge) fail('UNAUTHORIZED');
      const owner = req.headers['x-kdl-member']; members.active(owner); return /** @type {string} */ (owner);
    },
    dependencies: { ...dependencies, limits: TEAM_LIMITS, team: true, decodeConcurrency,
      beforeDispatch(owner) { writeAdmission?.(); members.active(owner); if (now() >= Date.parse(/** @type {string} */ (authorization.expiresAt))) fail('ASR_DISABLED'); } },
  });
  inner.server.maxConnections = 64;
  await /** @type {Promise<void>} */ (new Promise((done, reject) => { inner.server.once('error', reject); inner.server.listen(0, '127.0.0.1', done); }));
  const innerPort = /** @type {import('node:net').AddressInfo} */ (inner.server.address()).port;
  /** @type {string} */
  let origin;
  let readers = 0;
  let passwordRequests = 0;
  /** @type {Map<string, {expires: number, attempts: number}>} */
  const loginAttempts = new Map();
  /** Bounded admission before expensive password verification. Only digests
   * identify accounts here; no password or request body is retained. @param {string} key @param {number} maximum */
  const admitLogin = (key, maximum) => {
    const time = now();
    for (const [name, value] of loginAttempts) if (value.expires <= time) loginAttempts.delete(name);
    const bucket = loginAttempts.get(key) ?? { expires: time + 300000, attempts: 0 };
    if (!loginAttempts.has(key) && loginAttempts.size >= 2048 || bucket.attempts >= maximum) fail('BUSY');
    bucket.attempts++; loginAttempts.set(key, bucket);
  };
  /** @type {Set<string | undefined>} */
  const ownerReaders = new Set();
  /** @type {Map<import('node:http').ServerResponse,string>} */
  const selectionStreams = new Map();
  const common = { ...m014Headers, 'Content-Security-Policy': contentSecurityPolicy, 'X-KDL-Transport': 'M025-team-HTTPS', 'Strict-Transport-Security': 'max-age=31536000' };
  /** @param {import('node:http').ServerResponse} res @param {number} status @param {Buffer} bytes
   * @param {string} type @param {import('node:http').OutgoingHttpHeaders} extra */
  const send = (res, status, bytes, type = 'application/json; charset=utf-8', extra = {}) => {
    if (res.headersSent || res.destroyed) return;
    res.writeHead(status, { ...common, ...extra, 'Content-Type': type, 'Content-Length': bytes.length }); res.end(bytes);
  };
  /** @param {import('node:http').ServerResponse} res @param {unknown} error */
  const sendError = (res, error) => {
    if (/** @type {{code?:string}|null|undefined} */ (error)?.code === 'COLLECTION_MAINTENANCE_BUSY') {
      send(res, 503, Buffer.from(JSON.stringify({ ok: false, error: { code: 'COLLECTION_MAINTENANCE_BUSY', outcome: 'not_sent', automaticRetry: false } }))); return;
    }
    const onlineError = onlineErrorResponse(error);
    if (onlineError) { send(res, onlineError.status, Buffer.from(JSON.stringify(onlineError.body))); return; }
    const tgmdError = tgmdErrorResponse(error);
    if (tgmdError) { send(res, tgmdError.status, Buffer.from(JSON.stringify(tgmdError.body))); return; }
    const safe = safeError(error); send(res, safe.status, Buffer.from(JSON.stringify({ ok: false,
      error: { code: safe.code, outcome: safe.outcome, automaticRetry: false } })));
  };
  /** @param {import('node:http').IncomingMessage} req @param {Buffer | undefined} body
   * @param {string | undefined} owner @returns {Promise<import('./types/team-gateway.ts').GatewayForwardResponse>} */
  function forward(req, body, owner) {
    return new Promise((done, reject) => {
      /** @type {import('node:http').OutgoingHttpHeaders} */
      const headers = { host: `127.0.0.1:${innerPort}`, origin: `http://127.0.0.1:${innerPort}`,
        'sec-fetch-site': 'same-origin', 'x-kdl-request': '1', 'x-kdl-bridge': bridge, 'x-kdl-member': owner };
      for (const key of ['content-type', 'x-kdl-page']) if (req.headers[key]) headers[key] = req.headers[key];
      if (body) headers['content-length'] = body.length;
      const request = http.request({ host: '127.0.0.1', port: innerPort, path: req.url, method: req.method, headers, agent: false }, response => {
        /** @type {Buffer[]} */
        const chunks = []; let size = 0;
        response.on('data', chunk => { size += chunk.length; if (size > ASR_LIMITS.responseBytes + 8192) response.destroy(Error('BOUNDED_RESPONSE')); else chunks.push(chunk); });
        response.on('error', reject); response.on('end', () => done({ status: /** @type {number} */ (response.statusCode), bytes: Buffer.concat(chunks) }));
      });
      request.on('error', reject); request.setTimeout(10000, () => request.destroy(Error('GATEWAY_TIMEOUT'))); request.end(body);
    });
  }
  const server = https.createServer({ key: certificate.key, cert: certificate.cert, minVersion: 'TLSv1.2', maxHeaderSize: 8192,
    requestTimeout: 10000, headersTimeout: 5000, keepAliveTimeout: 1000 }, async (req, res) => {
    const frontendSnapshot = frontendPublications?.snapshot(), currentFrontend = frontendSnapshot ?? frontend;
    req.pause(); res.once('finish', () => req.destroy());
    /** @type {Buffer | undefined} */
    let bytes;
    /** @type {string | undefined} */
    let owner;
    let reading = false;
    try {
      const names = req.rawHeaders.filter((_, i) => i % 2 === 0).map(n => n.toLowerCase());
      if (!/** @type {import('node:tls').TLSSocket} */ (req.socket).encrypted || req.headers.host !== new URL(origin).host
        || req.headers.origin !== undefined && req.headers.origin !== origin) fail('CROSS_ORIGIN_NOT_ALLOWED');
      if (new Set(names).size !== names.length || names.some(n => n === 'forwarded' || n.startsWith('x-forwarded-')
        || n.startsWith('x-kdl-bridge') || n.startsWith('x-kdl-member') || n.startsWith('x-kdl-fusion-'))
        || ['transfer-encoding', 'content-encoding', 'authorization'].some(n => req.headers[n] !== undefined)) fail('INVALID_HEADERS');
      const fusion = fusionBackend && fusionRoute(req.url, req.method);
      const online = onlineRoute(/** @type {string} */ (req.url), /** @type {string} */ (req.method));
      const selectionSync = selectionRoute(req.url ?? '', req.method ?? '');
      const shared = sharedRoute(/** @type {string} */ (req.url), /** @type {string} */ (req.method));
      const evidence = evidenceRoute(req.url, req.method);
      const interview = interviewRoute(/** @type {string} */ (req.url), /** @type {string} */ (req.method));
      const guidance = guidanceRoute(req.url, req.method);
      const tgmd = tgmdRoute(req.url ?? '', req.method ?? '');
      const frontendPage = req.url && (currentFrontend?.allowsPage(req.url) || currentFrontend?.allowsPageQuery(req.url));
      if (!req.url || req.url.length > (interview || guidance || selectionSync ? 720 : frontendPage ? 240 : 180) || /[%#\\\s]/.test(req.url)
        || (req.url.includes('?') && !fusion && !interview && !guidance && !selectionSync && !currentFrontend?.allowsPageQuery(req.url))) fail('INVALID_REQUEST');
      if (req.url.startsWith('/api/fusion/') && !fusion) fail('NOT_FOUND');
      if (req.url.startsWith('/api/tgmd/')) {
        if (!tgmd) fail('NOT_FOUND');
        if (!onlineClassrooms?.tgmd) {
          send(res, 503, Buffer.from(JSON.stringify({ok:false,code:'TGMD_UNAVAILABLE',error:'测评保存服务尚未配置。'}))); return;
        }
      }
      if (req.url.startsWith('/api/online/')) {
        if (!online && !shared && !evidence && !interview && !guidance) fail('NOT_FOUND');
        if (shared && !onlineMaterials) throw new SharedMaterialError('UNAVAILABLE');
        if (evidence && !onlineEvidence) throw new EvidenceError('UNAVAILABLE');
        if (interview && !onlineInterviews) throw new InterviewError('UNAVAILABLE');
        if (guidance && !onlineGuidance) throw new GuidanceError('UNAVAILABLE');
        if (!onlineClassrooms) {
          send(res, 503, Buffer.from(JSON.stringify({ ok: false, error: { code: 'ONLINE_UNAVAILABLE',
            message: '在线课堂管理服务尚未配置。', automaticRetry: false } }))); return;
        }
      }
      if (['/healthz', '/readyz'].includes(req.url)) {
        if (!(/** @type {(string | undefined)[]} */ (['GET', 'HEAD'])).includes(req.method)) fail('UNSUPPORTED_METHOD'); noBody(req);
        const ok = req.url === '/healthz' || configuration.ready && authorization.remaining() > 0 && now() < Date.parse(/** @type {string} */ (authorization.expiresAt));
        send(res, ok ? 200 : 503, req.method === 'HEAD' ? Buffer.alloc(0) : Buffer.from(JSON.stringify({ ok }))); return;
      }
      if (req.url === '/api/auth/login' || req.url === '/m025-login' || req.url === '/api/auth/logout') {
        writeAdmission?.();
        if (req.headers.origin !== origin || req.headers['sec-fetch-site'] !== 'same-origin'
          || req.headers['x-kdl-request'] !== '1') fail('CROSS_ORIGIN_NOT_ALLOWED');
        if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json') fail('INVALID_REQUEST');
        const accounts = onlineClassrooms?.accounts;
        if (!accounts) throw Object.assign(Error('登录服务暂不可用。'), { code: 'ONLINE_UNAVAILABLE', status: 503 });
        const logout = req.url === '/api/auth/logout';
        if (logout) {
          owner = members.authenticate(cookie(req));
          if (!csrfMatches(csrfSecret, cookie(req), req.headers['x-csrf-token'])) fail('CROSS_ORIGIN_NOT_ALLOWED');
        } else {
          admitLogin('ip:' + (req.socket.remoteAddress ?? 'unknown'), 80);
          admitLogin('global', 160);
          if (passwordRequests >= 2) fail('BUSY');
        }
        const length = bodyLength(req, logout ? 16 : 2048);
        if (readers >= TEAM_LIMITS.bodyReaders) fail('BUSY');
        readers++; reading = true; if (owner) ownerReaders.add(owner);
        bytes = await readBody(req, length);
        const input = parseOnlineJson(bytes);
        if (logout) {
          if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length) fail('INVALID_REQUEST');
          accounts.logout(cookie(req));
          send(res, 200, Buffer.from('{"ok":true}'), undefined, { 'Set-Cookie': `${cookieName}=; HttpOnly; Secure; SameSite=Strict; Max-Age=0; Path=/` });
        } else {
          if (!input || typeof input !== 'object' || Array.isArray(input)
            || Object.keys(input).sort().join(',') !== 'password,username') fail('INVALID_REQUEST');
          const username = /** @type {{username?:unknown}} */ (input).username;
          if (typeof username === 'string') admitLogin('account:' + createHash('sha256').update(username.trim().toLowerCase()).digest('hex'), 12);
          if (passwordRequests >= 2) fail('BUSY');
          passwordRequests++;
          try {
            const result = await accounts.login(input);
            send(res, 200, Buffer.from('{"ok":true}'), undefined, { 'Set-Cookie': `${cookieName}=${result.token}; HttpOnly; Secure; SameSite=Strict; Max-Age=${7 * 86400}; Path=/` });
          } finally { passwordRequests--; }
        }
        return;
      }
      if (req.url === '/m025-connect' || req.url.startsWith('/api/')) {
        writeAdmission?.();
        if ((req.headers.origin !== origin && !(req.method === 'GET' && !req.headers.origin))
          || req.headers['sec-fetch-site'] !== 'same-origin' || req.headers['x-kdl-request'] !== '1') fail('CROSS_ORIGIN_NOT_ALLOWED');
        if (!fusion && !online && !shared && !evidence && !interview && !guidance && !tgmd && now() >= Date.parse(/** @type {string} */ (authorization.expiresAt))
          && (req.url !== '/m025-connect' || !fusionBackend && !onlineClassrooms)) fail('ASR_DISABLED');
        if (req.url !== '/m025-connect') { owner = members.authenticate(cookie(req)); members.rate(owner); }
        if (req.url === '/m025-connect' && (req.method !== 'POST' || req.headers['content-type'] !== 'application/json')) fail('INVALID_REQUEST');
        if (!(/** @type {(string | undefined)[]} */ (['POST', 'PUT', 'GET', 'DELETE'])).includes(req.method)) fail('UNSUPPORTED_METHOD');
        if (tgmd) {
          /** @param {number} status @param {unknown} value */
          const sendTgmd = (status, value) => {
            const json = Buffer.from(JSON.stringify(value));
            if (json.length >= 1024 && typeof req.headers['accept-encoding'] === 'string'
              && /(?:^|,)\s*gzip\s*(?:,|$)/i.test(req.headers['accept-encoding'])) {
              send(res, status, gzipSync(json), 'application/json; charset=utf-8', {'Content-Encoding':'gzip','Vary':'Accept-Encoding'});
            } else send(res, status, json);
          };
          if (req.method === 'GET') noBody(req);
          else {
            if (req.headers['content-type'] !== 'application/json' || !csrfMatches(csrfSecret, cookie(req), req.headers['x-csrf-token'])) fail('CROSS_ORIGIN_NOT_ALLOWED');
            const length = bodyLength(req, TGMD_BODY_BYTES);
            if (readers >= TEAM_LIMITS.bodyReaders || ownerReaders.has(owner)) fail('BUSY');
            readers++; reading = true; ownerReaders.add(owner); bytes = await readBody(req, length);
          }
          const ports = {store: /** @type {import('./core/tgmd-store.mjs').TgmdStorePort} */ (onlineClassrooms?.tgmd)};
          const request = {target:req.url,method:/** @type {string} */(req.method),actor:/** @type {string} */(owner),input:bytes ? parseTgmdJson(bytes) : undefined};
          if (classroomNitro?.capabilities?.includes('tgmd')) {
            await classroomNitro.invokeClassroomNitro(classroomNitro.listener,req,res,{kind:'tgmd',ports,request,
              send:sendTgmd,onError:error=>sendError(res,error)});
          } else sendTgmd(200,dispatchTgmdRequest(ports.store,request));
          return;
        }
        if (guidance) {
          if (req.method === 'GET') noBody(req);
          else {
            if (req.headers['content-type'] !== 'application/json' || !csrfMatches(csrfSecret, cookie(req), req.headers['x-csrf-token'])) fail('CROSS_ORIGIN_NOT_ALLOWED');
            const length = bodyLength(req, GUIDANCE_BODY_BYTES);
            if (readers >= TEAM_LIMITS.bodyReaders || ownerReaders.has(owner)) fail('BUSY');
            readers++; reading = true; ownerReaders.add(owner); bytes = await readBody(req, length);
          }
          const ports = { store: /** @type {import('./types/guidance-store.ts').GuidanceStorePort} */ (onlineGuidance) };
          const request = { target: req.url, method: /** @type {string} */ (req.method), actor: /** @type {string} */ (owner),
            input: bytes ? parseOnlineJson(bytes) : undefined };
          if (classroomNitro?.capabilities?.includes('guidance')) {
            await classroomNitro.invokeClassroomNitro(classroomNitro.listener, req, res, { kind: 'guidance', ports, request,
              send: (status, value) => send(res, status, Buffer.from(JSON.stringify(value))),
              onError: error => sendError(res, error) });
          } else {
            send(res, 200, Buffer.from(JSON.stringify(executeGuidanceRequest(ports, request))));
          }
          return;
        }
        if (interview) {
          if (req.method === 'GET') noBody(req);
          else {
            if (!csrfMatches(csrfSecret, cookie(req), req.headers['x-csrf-token'])
              || interview.kind !== 'audioWrite' && req.headers['content-type'] !== 'application/json') fail('CROSS_ORIGIN_NOT_ALLOWED');
            const length = bodyLength(req, interview.kind === 'audioWrite' ? INTERVIEW_LIMITS.audioBytes : INTERVIEW_LIMITS.jsonBytes);
            if (readers >= TEAM_LIMITS.bodyReaders || ownerReaders.has(owner)) fail('BUSY');
            readers++; reading = true; ownerReaders.add(owner); bytes = await readBody(req, length);
          }
          if (interview.kind === 'streamTicket') {
            send(res, 200, Buffer.from(JSON.stringify(interviewStreamGateway.ticket(req, /** @type {string} */ (owner), parseOnlineJson(/** @type {Buffer} */ (bytes)))))); return;
          }
          if(interview.kind==='streamAudio'){
            if(!onlineInterviews?.stream)throw new InterviewError('UNAVAILABLE');
            const output=onlineInterviews.stream.exportAudio({actor:/** @type {string} */(owner),classId:interview.classId,interviewId:interview.interviewId},interview.segmentId,interview.startSample,interview.endSample);
            res.writeHead(200,{...common,'Content-Type':'audio/wav','Content-Length':output.byteLength,'Content-Disposition':`attachment; filename="${interview.interviewId}-${interview.segmentId}.wav"`});
            try{await pipeline(Readable.from(output.bytes),res);}catch{res.destroy();}return;
          }
          const ports = { store: /** @type {import('./types/collection-api.ts').InterviewStorePort} */ (onlineInterviews) };
          const request = { target: req.url, method: /** @type {string} */ (req.method), actor: /** @type {string} */ (owner),
            input: bytes && ['command', 'speech','streamRetry'].includes(interview.kind) ? parseOnlineJson(bytes) : undefined,
            bytes, contentType: req.headers['content-type'], range: req.headers.range };
          // The authenticated speech request has been fully read and validated.
          // PCM is sent at real-time pace; keep its response open for the bounded
          // provider handshake, up to 60 seconds of audio and final settlement.
          if (interview.kind === 'speech') res.setTimeout(120000);
          /** @param {import('./types/collection-api.ts').BinaryResponse} value */
          const sendBinary = value => send(res, value.status, value.bytes, value.type, value.headers);
          if (classroomNitro?.capabilities?.includes('interviews')) {
            await classroomNitro.invokeClassroomNitro(classroomNitro.listener, req, res, { kind: 'interviews', ports, request,
              send: (status, value) => send(res, status, Buffer.from(JSON.stringify(value))), sendBinary,
              onError: error => sendError(res, error) });
          } else {
            const value = await executeInterviewRequest(ports, request);
            if ('binary' in value) sendBinary(value);
            else send(res, 200, Buffer.from(JSON.stringify(value)));
          }
          return;
        }
        if (evidence) {
          if (req.method === 'GET') noBody(req);
          else {
            if (req.headers['content-type'] !== 'application/json'
              || !csrfMatches(csrfSecret, cookie(req), req.headers['x-csrf-token'])) fail('CROSS_ORIGIN_NOT_ALLOWED');
            const length = bodyLength(req, EVIDENCE_BODY_BYTES);
            if (readers >= TEAM_LIMITS.bodyReaders || ownerReaders.has(owner)) fail('BUSY');
            readers++; reading = true; ownerReaders.add(owner); bytes = await readBody(req, length);
          }
          const ports = { store: /** @type {import('./types/evidence-store.ts').EvidenceStorePort} */ (onlineEvidence) };
          const request = { target: req.url, method: /** @type {string} */ (req.method), actor: /** @type {string} */ (owner),
            input: bytes ? parseOnlineJson(bytes) : undefined };
          if (classroomNitro?.capabilities?.includes('evidence')) {
            await classroomNitro.invokeClassroomNitro(classroomNitro.listener, req, res, { kind: 'evidence', ports, request,
              send: (status, value) => send(res, status, Buffer.from(JSON.stringify(value))),
              onError: error => sendError(res, error) });
          } else {
            send(res, 200, Buffer.from(JSON.stringify(executeEvidenceRequest(ports, request))));
          }
          return;
        }
        if (shared) {
          if (req.method === 'GET') noBody(req);
          else {
            if (!csrfMatches(csrfSecret, cookie(req), req.headers['x-csrf-token'])
              || shared.kind !== 'audio' && req.headers['content-type'] !== 'application/json') fail('CROSS_ORIGIN_NOT_ALLOWED');
            const length = bodyLength(req, shared.kind === 'audio' ? SHARED_LIMITS.audioBytes : SHARED_LIMITS.jsonBytes);
            if (readers >= TEAM_LIMITS.bodyReaders || ownerReaders.has(owner)) fail('BUSY');
            readers++; reading = true; ownerReaders.add(owner); bytes = await readBody(req, length);
          }
          const ports = { store: /** @type {import('./types/collection-api.ts').SharedStorePort} */ (onlineMaterials), evidence: onlineEvidence };
          const request = { target: req.url, method: /** @type {string} */ (req.method), actor: /** @type {string} */ (owner),
            input: bytes && shared.kind !== 'audio' ? parseOnlineJson(bytes) : undefined,
            bytes, contentType: req.headers['content-type'], range: req.headers.range };
          /** @param {import('./types/collection-api.ts').BinaryResponse} value */
          const sendBinary = value => send(res, value.status, value.bytes, value.type, value.headers);
          if (classroomNitro?.capabilities?.includes('shared-materials')) {
            await classroomNitro.invokeClassroomNitro(classroomNitro.listener, req, res, { kind: 'materials', ports, request,
              send: (status, value) => send(res, status, Buffer.from(JSON.stringify(value))), sendBinary,
              onError: error => sendError(res, error) });
          } else {
            const value = executeSharedMaterialRequest(ports, request);
            if ('binary' in value) sendBinary(value);
            else send(res, 200, Buffer.from(JSON.stringify(value)));
          }
          return;
        }
        if (online) {
          if (online === 'command' || online === 'reconcile' || online === 'accountCommand') {
            if (req.headers['content-type'] !== 'application/json'
              || !csrfMatches(csrfSecret, cookie(req), req.headers['x-csrf-token'])) fail('CROSS_ORIGIN_NOT_ALLOWED');
            const length = bodyLength(req, online === 'accountCommand' ? 4096 : 1600000);
            if (readers >= TEAM_LIMITS.bodyReaders || ownerReaders.has(owner)) fail('BUSY');
            readers++; reading = true; ownerReaders.add(owner); bytes = await readBody(req, length);
          } else noBody(req);
          const input = bytes ? parseOnlineJson(bytes) : undefined;
          const ports = { store: /** @type {import('./types/collection-api.ts').OnlineStorePort} */ (onlineClassrooms),
            interviews: onlineInterviews, guidance: onlineGuidance,
            capabilities: { sharedEvidence: Boolean(onlineMaterials), interviews: Boolean(onlineInterviews), guidance: Boolean(onlineGuidance) } };
          const request = { target: req.url, method: /** @type {string} */ (req.method), actor: /** @type {string} */ (owner),
            input, csrfToken: csrfFor(csrfSecret, cookie(req)),
            assertAdmitted() { writeAdmission?.(); if (members.authenticate(cookie(req)) !== owner) fail('UNAUTHORIZED'); } };
          /** @type {import('./core/selection-stream.mjs').SelectionStreamPort | undefined} */
          const stream = online === 'selectionEvents' ? {
            begin() {
              if (selectionStreams.size >= 32 || [...selectionStreams.values()].filter(value => value === owner).length >= 4) fail('BUSY');
              selectionStreams.set(res, /** @type {string} */ (owner));
              const cleanup = () => { selectionStreams.delete(res); };
              res.once('close', cleanup); res.once('finish', cleanup);
              req.socket.setTimeout(0); res.setTimeout(0);
              res.writeHead(200, { ...common, 'Content-Type': 'text/event-stream; charset=utf-8',
                'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' }); res.flushHeaders();
            },
            write(event, value, id) {
              if (res.destroyed || res.writableEnded || res.writableLength > 262144) return false;
              const data = `${id ? 'id: ' + id + '\n' : ''}event: ${event}\ndata: ${JSON.stringify(value)}\n\n`;
              if (Buffer.byteLength(data) > 2097152) return false;
              return res.write(data);
            },
            end() { if (!res.destroyed && !res.writableEnded) res.end(); },
            onClose(listener) { res.once('close', listener); return () => { res.off('close', listener); }; },
            assertAdmitted() { writeAdmission?.(); if (members.authenticate(cookie(req)) !== owner) fail('UNAUTHORIZED'); },
          } : undefined;
          if (classroomNitro) {
            // Invoke the real artifact's listener and its private request map.
            // Identity and body admission above remain the sole HTTPS boundary.
            await classroomNitro.invokeClassroomNitro(classroomNitro.listener, req, res, { ports, request,
              ...(stream ? { stream } : {}),
              send: (status, value) => send(res, status, Buffer.from(JSON.stringify(value))),
              onError: error => sendError(res, error) });
          } else if (stream) await executeSelectionStream(ports.store, request, stream);
          else send(res, 200, Buffer.from(JSON.stringify(await executeOnlineClassroomRequest(ports, request))));
          return;
        }
        if (fusion) {
          if (fusion === 'session') {
            noBody(req);
            send(res, 200, Buffer.from(JSON.stringify({ csrfToken: csrfFor(csrfSecret, cookie(req)), memberId: owner }))); return;
          }
          const fusionRead = fusion === 'changes' || fusion === 'record' || fusion === 'config'
            || fusion === 'classDetails' || fusion === 'sources';
          if (!fusionRead && (req.headers['content-type'] !== 'application/json'
            || !csrfMatches(csrfSecret, cookie(req), req.headers['x-csrf-token']))) fail('CROSS_ORIGIN_NOT_ALLOWED');
          if (fusionRead) noBody(req);
          else {
            const length = bodyLength(req, 1600000);
            if (readers >= TEAM_LIMITS.bodyReaders || ownerReaders.has(owner)) fail('BUSY');
            readers++; reading = true; ownerReaders.add(owner); bytes = await readBody(req, length);
          }
          const result = await forwardFusion(fusionBackend, { member: /** @type {string} */ (owner), target: req.url,
            method: /** @type {string} */ (req.method), body: bytes, now });
          send(res, result.status, result.bytes); return;
        }
        if ((/** @type {(string | undefined)[]} */ (['GET', 'DELETE'])).includes(req.method)) noBody(req);
        else {
          const length = bodyLength(req, req.url === '/m025-connect' ? 100 : req.url.endsWith('/audio') ? ASR_LIMITS.audioBytes : ASR_LIMITS.metadataBytes + (req.url === '/api/m014/ack' ? 512 : 100));
          if (readers >= TEAM_LIMITS.bodyReaders || owner && ownerReaders.has(owner)) fail('BUSY');
          readers++; reading = true; if (owner) ownerReaders.add(owner); bytes = await readBody(req, length);
        }
        if (req.url === '/m025-connect') {
          const input = metadataJson(/** @type {Buffer} */ (bytes)); if (Object.keys(/** @type {object} */ (input)).join(',') !== 'token') fail('INVALID_REQUEST');
          (members.authenticateLegacy ?? members.authenticate)(/** @type {Record<string, unknown>} */ (input).token);
          const lifetime = fusionBackend || onlineClassrooms ? 7 * 86400
            : Math.max(1, Math.floor((Date.parse(/** @type {string} */ (authorization.expiresAt)) - now()) / 1000));
          send(res, 200, Buffer.from('{"ok":true}'), undefined, { 'Set-Cookie': `${cookieName}=${/** @type {Record<string, unknown>} */ (input).token}; HttpOnly; Secure; SameSite=Strict; Max-Age=${lifetime}; Path=/` }); return;
        }
        const result = await forward(req, bytes, owner); send(res, result.status, result.bytes); return;
      }
      if (!(/** @type {(string | undefined)[]} */ (['GET', 'HEAD'])).includes(req.method)) fail('UNSUPPORTED_METHOD'); noBody(req);
      const frontendOwned = currentFrontend?.owns(req.url);
      const frontendAsset = frontendOwned ? currentFrontend?.asset(req.url) : undefined;
      const asset = frontendOwned ? frontendAsset
        : req.url === '/' ? { bytes: entry, type: 'text/html; charset=utf-8' }
        : req.url === '/m025-connect.js' ? { bytes: script, type: 'text/javascript; charset=utf-8' } : assets.get(req.url);
      if (!asset) fail('NOT_FOUND');
      send(res, 200, req.method === 'HEAD' ? Buffer.alloc(0) : asset.bytes, asset.type,
        { ...frontendAsset?.headers, 'X-KDL-Build-Sha256': frontendSnapshot?.buildSha256 ?? manifest.sha256 });
    } catch (error) {
      sendError(res, error);
    } finally { bytes?.fill(0); if (reading) { readers--; if (owner) ownerReaders.delete(owner); } }
  });
  server.maxConnections = 64; server.maxHeadersCount = 32; server.maxRequestsPerSocket = 1;
  server.setTimeout(10000, socket => socket.destroy());
  const interviewStreamGateway = createInterviewStreamGateway({engine:onlineInterviews?.stream,origin:()=>origin,
    authenticate:req=>members.authenticate(cookie(req)),sessionKey:req=>cookie(req)??'',admit:writeAdmission,now});
  interviewStreamGateway.attach(server);
  for (const event of ['connect', 'clientError']) server.on(event, (/** @type {unknown} */ _req, /** @type {import('node:stream').Duplex} */ socket) => socket.destroy());
  for (const event of ['checkContinue', 'checkExpectation']) server.on(event, (/** @type {import('node:http').IncomingMessage} */ req, /** @type {import('node:http').ServerResponse} */ res) => { res.writeHead(417, { 'content-length': 0 }); res.end(); req.destroy(); });
  await /** @type {Promise<void>} */ (new Promise((done, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', done); }));
  origin = configuredOrigin ?? `https://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
  return { server, inner, origin, expiresAt: authorization.expiresAt, ...(frontendPublications ? { frontendPublications } : {}),
    async stop() {
      interviewStreamGateway.close();
      // Keep read-only recovery and the exclusive owner alive if settlement times out.
      if (inner.manager.durable) await inner.manager.drain({ timeoutMs: 120000 });
      await /** @type {Promise<void>} */ (new Promise(done => { server.close(() => { inner.server.close(() => { requestGate.close(); done(); }); inner.server.closeAllConnections(); }); server.closeAllConnections(); }));
    } };
}
