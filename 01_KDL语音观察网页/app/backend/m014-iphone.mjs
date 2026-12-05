import { createServer } from 'node:https';
import { request as localRequest } from 'node:http';
import { randomBytes, timingSafeEqual, X509Certificate, createPrivateKey } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { createM014Server, m014Headers } from './m014-server.mjs';
import { ASR_LIMITS, asrConfiguration } from '../config/asr.mjs';
import { bodyLength, readBody, noBody, metadataJson } from '../adapters/asr-http.mjs';
import { fail, safeError } from './asr/contract.mjs';
import { ensureNoLinks } from '../scripts/files.mjs';
import { lanBoundary, allowedPeer } from '../scripts/serve-iphone-lan.mjs';

/** @param {unknown} a @param {unknown} b */
const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
/** @param {import('node:http').IncomingMessage} request @param {string} name */
const cookie=(request,name)=>{const values=String(request.headers.cookie??'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(name+'='));return values.length===1?values[0].slice(name.length+1):null;};
const jsonType='application/json; charset=utf-8';
const html=Buffer.from('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>KDL 手机测试连接</title><script type="module" src="/m014-phone-connect.js"></script><body><p id="status">正在连接手机测试入口…</p><a href="/local-transcription.html">查看本机已有记录</a></body></html>');
const connectScript=Buffer.from(`const token=new URLSearchParams(location.hash.slice(1)).get('pair');history.replaceState(null,'',location.pathname);if(!token){location.replace('/local-transcription.html');}else{try{const r=await fetch('/m014-phone-connect',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'content-type':'application/json','x-kdl-request':'1'},body:JSON.stringify({token})});if(!r.ok)throw Error();location.replace('/local-transcription.html');}catch{document.getElementById('status').textContent='本次连接未完成，请使用电脑给出的当前测试链接。已有本机记录仍可查看。';}}`);

// Reuse the existing short-lived certificate; never export or log its private key.
/** @param {string} configPath @returns {Promise<import('./types/deployment-transport.ts').LoadedLanCertificate>} */
export async function loadM014LanCertificate(configPath){
  const rootPath=dirname(resolve(configPath));
  if(resolve(configPath)!==resolve(rootPath,'server-config.json'))throw new Error('CERTIFICATE_CONFIG_INVALID');
  for(const name of ['server-config.json','server.key','server.crt','root.crt'])await ensureNoLinks(rootPath,resolve(rootPath,name));
  // Existing private certificate format; its original partial checks remain below.
  const cfg=/** @type {{address: string;schemaVersion?:unknown;rootSigningKeyRetained?:unknown}} */(JSON.parse(await readFile(configPath,'utf8'))),boundary=lanBoundary(cfg.address);
  if(cfg.schemaVersion!==1||cfg.rootSigningKeyRetained!==false)throw new Error('CERTIFICATE_CONFIG_INVALID');
  const key=await readFile(resolve(rootPath,'server.key')),cert=await readFile(resolve(rootPath,'server.crt')),ca=await readFile(resolve(rootPath,'root.crt'));
  const leaf=new X509Certificate(cert),root=new X509Certificate(ca),now=Date.now();
  if(!root.ca||leaf.ca||!root.verify(root.publicKey)||!leaf.verify(root.publicKey)||!leaf.checkIssued(root)||!leaf.checkPrivateKey(createPrivateKey(key))||!leaf.checkIP(boundary.address)
    ||[root,leaf].some(c=>now<Date.parse(c.validFrom)||now>=Date.parse(c.validTo)))throw new Error('CERTIFICATE_INVALID');
  return {boundary,key,cert:Buffer.concat([cert,Buffer.from('\n'),ca]),ca,leaf,certificateFingerprint:root.fingerprint256,expiresAt:root.validTo};
}

/** @param {import('node:http').IncomingMessage} req @param {string} origin
 * @param {import('./types/deployment-transport.ts').PeerBoundary} boundary
 * @returns {asserts req is import('./types/deployment-transport.ts').PhoneRequest} */
export function checkPhoneBoundary(req,origin,boundary){
  if(!/** @type {import('node:tls').TLSSocket} */(req.socket).encrypted||!allowedPeer(req.socket.remoteAddress,boundary)||req.headers.host!==new URL(origin).host)fail('CROSS_ORIGIN_NOT_ALLOWED');
  if(req.rawHeaders.length>64)fail('INVALID_HEADERS');
  const names=req.rawHeaders.filter((_,i)=>i%2===0).map(s=>s.toLowerCase());
  for(const key of ['host','origin','cookie','content-length','content-type','transfer-encoding','content-encoding','authorization','x-kdl-request','x-kdl-page','sec-fetch-site','x-kdl-audio-duration','x-kdl-audio-sha256'])if(names.filter(n=>n===key).length>1)fail('INVALID_HEADERS');
  if(req.headers.origin!==undefined&&req.headers.origin!==origin)fail('CROSS_ORIGIN_NOT_ALLOWED');
  if(req.headers['transfer-encoding']!==undefined||req.headers['content-encoding']!==undefined||req.headers.authorization!==undefined)fail('INVALID_HEADERS');
  if(typeof req.url!=='string'||req.url.length>180||/[?%#\\\s]/.test(req.url))fail('INVALID_REQUEST');
}
/** @param {import('node:http').IncomingMessage} req @param {string} origin */
function sameOrigin(req,origin){
  if((req.headers.origin!==origin&&!(req.method==='GET'&&req.headers.origin===undefined))||req.headers['sec-fetch-site']!=='same-origin'||req.headers['x-kdl-request']!=='1')fail('CROSS_ORIGIN_NOT_ALLOWED');
}

/** TLS at the LAN edge; actual M014 gateway remains loopback-only and unchanged.
 * @param {import('./types/deployment-transport.ts').PhoneServerOptions} options
 * @returns {Promise<import('./types/deployment-transport.ts').DeploymentTransportRuntime>} */
export async function createM014IphoneServer({certificate,assets,manifest,configuration=asrConfiguration(),authorization,dependencies,diagnostics,port=0,now=()=>Date.now(),transportPolicy}){
  if(diagnostics && (configuration.enabled || configuration.ready || configuration.apiKey || configuration.clientToken || authorization?.enabled))throw new Error('DIAGNOSTICS_REQUIRE_DISABLED_ASR');
  const persistentPairing=transportPolicy?.persistentPairing;
  if(persistentPairing && (!/^[A-Za-z0-9_-]{43}$/.test(persistentPairing.token)||!/^[A-Za-z0-9_-]{43}$/.test(persistentPairing.cookie)
    ||!Number.isFinite(Date.parse(persistentPairing.expiresAt))||Date.parse(persistentPairing.expiresAt)<=now()
    ||Date.parse(persistentPairing.expiresAt)>now()+7*86400000))throw Error('DEPLOYMENT_PAIRING_INVALID');
  // Disabled diagnostic/preview mode historically permits absent authority.
  // This is an internal options port, not a cast of any network JSON payload.
  const inner=createM014Server(/** @type {import('./types/team-gateway.ts').M014ServerOptions} */({port:0,assets,manifest,configuration,authorization,dependencies}));
  await /** @type {Promise<void>} */(new Promise((done,reject)=>{inner.server.once('error',reject);inner.server.listen(0,'127.0.0.1',()=>{inner.server.off('error',reject);done();});}));
  const innerPort=/** @type {import('node:net').AddressInfo} */(inner.server.address()).port;
  const pairToken=persistentPairing?.token??randomBytes(32).toString('base64url'),pairCookie=persistentPairing?.cookie??randomBytes(32).toString('base64url'),expires=persistentPairing?Date.parse(persistentPairing.expiresAt):now()+3600000;
  let pairedPeer=/** @type {string | null | undefined} */(null),readers=0,origin='',publicPort=0,gatewayCookieValue=/** @type {string | null} */(null);
  const phoneCookieName=()=>`kdl_phone_${publicPort}`,gatewayCookieName=()=>`kdl_m014_${publicPort}`;
  /** @param {import('node:http').IncomingMessage} req */
  const paired=req=>(persistentPairing||req.socket.remoteAddress===pairedPeer)&&equal(cookie(req,phoneCookieName()),pairCookie)&&now()<expires;
  const common={...m014Headers,'X-KDL-Transport':'M014-LAN-HTTPS',...transportPolicy?.headers};
  /** @param {import('node:http').ServerResponse} res @param {number} status @param {Buffer} bytes
   * @param {string} type @param {import('node:http').OutgoingHttpHeaders} extra */
  const send=(res,status,bytes,type=jsonType,extra={})=>{if(res.headersSent||res.destroyed)return;res.writeHead(status,{...common,...extra,'Content-Type':type,'Content-Length':bytes.length});res.end(bytes);};
  /** @param {import('node:http').IncomingMessage} req @param {Buffer | undefined} body
   * @returns {Promise<import('./types/deployment-transport.ts').PhoneForwardResponse>} */
  function forward(req,body){
    return new Promise((done,reject)=>{
      /** @type {import('node:http').OutgoingHttpHeaders} */
      const headers={host:`127.0.0.1:${innerPort}`,'x-kdl-request':'1','sec-fetch-site':'same-origin'};
      if(req.headers.origin)headers.origin=`http://127.0.0.1:${innerPort}`;
      for(const name of ['content-type','x-kdl-page'])if(req.headers[name]!==undefined)headers[name]=req.headers[name];
      if(body)headers['content-length']=body.length;
      const capability=cookie(req,gatewayCookieName());if(capability&&/^[0-9a-f-]{36}$/.test(capability))headers.cookie=`kdl_m014=${capability}`;
      const upstream=localRequest({host:'127.0.0.1',port:innerPort,path:req.url,method:req.method,headers,agent:false},response=>{
        let size=0;const chunks=/** @type {Buffer[]} */([]);
        response.on('data',chunk=>{size+=chunk.length;if(size>ASR_LIMITS.responseBytes+8192)response.destroy(new Error('BOUNDED_RESPONSE_REQUIRED'));else chunks.push(Buffer.from(chunk));});
        response.on('error',reject);response.on('end',()=>{const bytes=Buffer.concat(chunks);for(const chunk of chunks)chunk.fill(0);done({status:/** @type {number} */(response.statusCode),bytes,type:response.headers['content-type']??jsonType,cookies:response.headers['set-cookie']});});
      });
      upstream.once('error',reject);upstream.setTimeout(10000,()=>upstream.destroy(new Error('LOCAL_GATEWAY_TIMEOUT')));upstream.end(body);
    });
  }
  const server=createServer({key:certificate.key,cert:certificate.cert,minVersion:'TLSv1.2',maxHeaderSize:8192,requestTimeout:10000,headersTimeout:5000,keepAliveTimeout:1000,requireHostHeader:true},async(req,res)=>{
    req.pause();res.once('finish',()=>req.destroy());
    /** @type {Buffer | undefined} */
    let bytes;
    let reader=false;
    try{
      if(transportPolicy)transportPolicy.checkBoundary(req,origin);
      else checkPhoneBoundary(req,origin,/** @type {import('./types/deployment-transport.ts').LanBoundary} */(certificate.boundary));
      if(transportPolicy && (/** @type {(string | undefined)[]} */(['/healthz','/readyz'])).includes(req.url)){
        if(!(/** @type {(string | undefined)[]} */(['GET','HEAD'])).includes(req.method))fail('UNSUPPORTED_METHOD');noBody(req);
        const ready=configuration.ready&&authorization?.enabled&&authorization.remaining()>0&&now()<expires;
        const status=req.url==='/healthz'||ready?200:503;
        send(res,status,req.method==='HEAD'?Buffer.alloc(0):Buffer.from(JSON.stringify({ok:status===200})));return;
      }
      if(req.url==='/m014-phone-connect'){
        sameOrigin(req,origin);
        if(req.method!=='POST'||req.headers['content-type']!=='application/json')fail('INVALID_REQUEST');
        if(now()>=expires)fail('UNAUTHORIZED');
        const length=bodyLength(req,100);if(readers>=2)fail('BUSY');readers++;reader=true;bytes=await readBody(req,length);
        const input=metadataJson(bytes);
        if(Object.keys(/** @type {object} */(input)).join(',')!=='token'||!equal(/** @type {Record<string,unknown>} */(input).token,pairToken)||(pairedPeer&&pairedPeer!==req.socket.remoteAddress))fail('UNAUTHORIZED');
        pairedPeer=req.socket.remoteAddress;
        const lifetime=Math.max(1,Math.floor((expires-now())/1000));
        const cookies=[`${phoneCookieName()}=${pairCookie}; HttpOnly; Secure; SameSite=Strict; Max-Age=${lifetime}; Path=/`];
        // In the isolated deployment, presenting the still-valid pairing token
        // can restore this observer's inner cookie after browser cookie loss.
        // This cannot be reached using a cookie alone or a failed pairing token.
        if(transportPolicy&&gatewayCookieValue)cookies.push(`${gatewayCookieName()}=${gatewayCookieValue}; HttpOnly; Secure; SameSite=Strict; Max-Age=${lifetime}; Path=/`);
        send(res,200,Buffer.from('{"ok":true}'),jsonType,{'Set-Cookie':cookies});return;
      }
      if(/** @type {string} */(req.url).startsWith('/api/')){
        if(diagnostics)fail('ASR_DISABLED');
        sameOrigin(req,origin);if(!paired(req))fail('UNAUTHORIZED');
        if(!(/** @type {(string | undefined)[]} */(['/api/m014/connect','/api/m014/recover','/api/v1/asr/jobs'])).includes(req.url)&&!/^\/api\/v1\/asr\/jobs\/[0-9a-f-]{36}(?:\/audio)?$/.test(/** @type {string} */(req.url)))fail('NOT_FOUND');
        if(!(/** @type {(string | undefined)[]} */(['POST','PUT','GET','DELETE'])).includes(req.method))fail('UNSUPPORTED_METHOD');
        if((/** @type {(string | undefined)[]} */(['GET','DELETE'])).includes(req.method))noBody(req);
        else{const length=bodyLength(req,/** @type {string} */(req.url).endsWith('/audio')?ASR_LIMITS.audioBytes:ASR_LIMITS.metadataBytes+100);if(readers>=2)fail('BUSY');readers++;reader=true;bytes=await readBody(req,length);}
        const answer=await forward(req,bytes);
        if(transportPolicy&&answer.cookies){
          const value=answer.cookies.map(c=>/^kdl_m014=([0-9a-f-]{36});/.exec(c)?.[1]).find(Boolean);
          if(value)gatewayCookieValue=value;
        }
        const extra=answer.cookies?{'Set-Cookie':answer.cookies.map(c=>{
          let value=c.replace(/^kdl_m014=/,gatewayCookieName()+'=')+'; Secure';
          if(persistentPairing)value=value.replace(/Max-Age=\d+/,`Max-Age=${Math.max(1,Math.floor((expires-now())/1000))}`);
          return value;
        })}:{};
        send(res,answer.status,answer.bytes,answer.type,extra);return;
      }
      if(req.url==='/m014-audio-check'){
        if(!diagnostics)fail('NOT_FOUND');sameOrigin(req,origin);if(!paired(req))fail('UNAUTHORIZED');
        if(req.method!=='POST')fail('UNSUPPORTED_METHOD');
        const length=bodyLength(req,ASR_LIMITS.audioBytes);if(readers>=1)fail('BUSY');readers++;reader=true;
        bytes=await readBody(req,length);req.socket.setTimeout(20000);
        const abort=new AbortController(),cancel=()=>abort.abort();res.once('close',cancel);
        try{send(res,200,Buffer.from(JSON.stringify(await diagnostics(bytes,req.headers,abort.signal))));}
        finally{res.off('close',cancel);}return;
      }
      if(!(/** @type {(string | undefined)[]} */(['GET','HEAD'])).includes(req.method))fail('UNSUPPORTED_METHOD');noBody(req);
      const asset=req.url==='/m014-phone-connect.js'?{bytes:connectScript,type:'text/javascript; charset=utf-8'}
        :req.url==='/'?{bytes:html,type:'text/html; charset=utf-8'}:assets.get(/** @type {string} */(req.url));
      if(!asset)fail('NOT_FOUND');
      res.writeHead(200,{...common,'X-KDL-Build-Sha256':manifest.sha256,'Content-Type':asset.type,'Content-Length':asset.bytes.length});res.end(req.method==='HEAD'?undefined:asset.bytes);
    }catch(error){const safe=safeError(error);send(res,safe.status,Buffer.from(JSON.stringify({ok:false,error:{code:safe.code,outcome:safe.outcome,automaticRetry:false}})));}
    finally{bytes?.fill(0);if(reader)readers--;}
  });
  server.maxHeadersCount=32;server.maxConnections=16;server.maxRequestsPerSocket=1;server.setTimeout(10000,socket=>socket.destroy());
  for(const event of ['checkContinue','checkExpectation'])server.on(event,(/** @type {import('node:http').IncomingMessage} */req,/** @type {import('node:http').ServerResponse} */res)=>{res.writeHead(417,{'content-length':0,connection:'close'});res.end();req.destroy();});
  for(const event of ['upgrade','connect'])server.on(event,(/** @type {unknown} */_req,/** @type {import('node:stream').Duplex} */socket)=>socket.destroy());
  server.on('clientError',(_error,socket)=>socket.destroy());
  const stop=()=>/** @type {Promise<void>} */(new Promise(done=>{server.close(()=>{inner.server.close(/** @type {() => void} */(done));inner.server.closeAllConnections();});server.closeAllConnections();}));
  try{await /** @type {Promise<void>} */(new Promise((done,reject)=>{server.once('error',reject);server.listen(port,transportPolicy?.bindAddress??/** @type {import('./types/deployment-transport.ts').LanBoundary} */(certificate.boundary).address,()=>{server.off('error',reject);done();});}));}
  catch(error){inner.server.close();inner.server.closeAllConnections();throw error;}
  publicPort=/** @type {import('node:net').AddressInfo} */(server.address()).port;origin=transportPolicy?.origin??`https://${transportPolicy?.bindAddress??/** @type {import('./types/deployment-transport.ts').LanBoundary} */(certificate.boundary).address}:${publicPort}`;
  return {server,inner,stop,get origin(){return origin;},pairingUrl:origin+'/#pair='+pairToken,expiresAt:new Date(expires).toISOString(),certificateFingerprint:certificate.certificateFingerprint};
}
