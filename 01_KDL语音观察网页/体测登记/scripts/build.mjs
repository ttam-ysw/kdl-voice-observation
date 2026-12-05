import { cp, readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
const root=resolve(import.meta.dirname,'..'),base=resolve(root,'../app/release-m024/m025-v1.0.0-20260928'),out=join(root,'dist/release');
const hash=b=>createHash('sha256').update(b).digest('hex');
const old=JSON.parse(await readFile(join(base,'release-manifest.json'),'utf8'));
if(old.sha256!=='fa95672b4a919f72c52acf48a2b3a2f22faa6a13573365ffa215939a63a56db7')throw Error('BASE_MANIFEST_CHANGED');
for(const [name,sum]of Object.entries(old.files))if(hash(await readFile(join(base,name)))!==sum)throw Error('BASE_FILE_CHANGED:'+name);
await mkdir(join(root,'dist'),{recursive:true});await cp(base,out,{recursive:true,force:true});
const gatewayFile=join(out,'backend/m025-server.mjs');let gateway=await readFile(gatewayFile,'utf8');
gateway="import { forwardFitness } from './fitness-proxy.mjs';\n"+gateway.replace('entryPath', 'entryPath');
if(gateway.includes('fusionBackend')){
  gateway=gateway.replace("fusionBackend, entryPath = '/local-transcription.html'", "fusionBackend, fitnessBackend, entryPath = '/local-transcription.html'");
}else{
  gateway=gateway.replace('decodeConcurrency = 4, onRequestAdmitted })','decodeConcurrency = 4, onRequestAdmitted, fitnessBackend })');
}
const anchor= "      if (!req.url || req.url.length > 180";
const proxy=`      if (fitnessBackend && (req.url === '/fitness' || req.url.startsWith('/fitness/'))) {
        if (req.url.length > 180 || /[%#\\\\\\s?]/.test(req.url) || !['GET','HEAD','POST','PUT'].includes(req.method)) fail('INVALID_REQUEST');
        if (['POST','PUT'].includes(req.method)) {
          if (req.headers.origin !== origin || req.headers['sec-fetch-site'] !== 'same-origin' || req.headers['x-fitness-request'] !== '1') fail('CROSS_ORIGIN_NOT_ALLOWED');
          if (readers >= TEAM_LIMITS.bodyReaders) fail('BUSY'); readers++; reading = true;
          bytes = await readBody(req, bodyLength(req, 4194304));
        } else noBody(req);
        const result = await forwardFitness(req, bytes, fitnessBackend);
        send(res, result.status, result.bytes, result.type, result.headers); return;
      }
`;
if(!gateway.includes(anchor)||!gateway.includes('fitnessBackend'))throw Error('GATEWAY_PATCH_TARGET_CHANGED');
gateway=gateway.replace(anchor,proxy+anchor);
// Only the added fitness route may reuse a TLS connection. Original routes still close.
const lifecycle="    req.pause(); res.once('finish', () => req.destroy()); let bytes, owner, reading = false;";
if(!gateway.includes(lifecycle)||!gateway.includes('server.maxRequestsPerSocket = 1;'))throw Error('FITNESS_KEEPALIVE_PATCH_TARGET_CHANGED');
gateway=gateway.replace("  const server = https.createServer(","  const fitnessInFlight = new WeakSet();\n  const server = https.createServer(");
gateway=gateway.replace('keepAliveTimeout: 1000','keepAliveTimeout: fitnessBackend ? 8000 : 1000');
gateway=gateway.replace(lifecycle,`    req.pause();
    const fitnessRequest = fitnessBackend && (req.url === '/fitness' || req.url?.startsWith('/fitness/'));
    if (fitnessBackend) {
      if (fitnessInFlight.has(req.socket)) { req.destroy(); return; }
      fitnessInFlight.add(req.socket);
      res.once('finish', () => fitnessInFlight.delete(req.socket));
      res.once('close', () => fitnessInFlight.delete(req.socket));
    }
    if (!fitnessRequest) { res.setHeader('Connection','close'); res.once('finish', () => req.destroy()); }
    let bytes, owner, reading = false;`);
gateway=gateway.replace('server.maxRequestsPerSocket = 1;', 'server.maxRequestsPerSocket = fitnessBackend ? 100 : 1;');
await writeFile(gatewayFile,gateway);await cp(join(root,'server/fitness-proxy.mjs'),join(out,'backend/fitness-proxy.mjs'));
const startFile=join(out,'scripts/start-m024-production.mjs');let start=await readFile(startFile,'utf8');const target='onRequestAdmitted: metric ?';if(!start.includes(target))throw Error('START_PATCH_TARGET_CHANGED');start=start.replace(target,"fitnessBackend: { host: '127.0.0.1', port: 4261 },\n      "+target);await writeFile(startFile,start);
await rm(join(out,'fitness-module'),{recursive:true,force:true});await mkdir(join(out,'fitness-module/public/ui-vendor/mobile-v1/_source/assets'),{recursive:true});await mkdir(join(out,'fitness-module/server'),{recursive:true});
const changed=['backend/m025-server.mjs','scripts/start-m024-production.mjs'];const added=['backend/fitness-proxy.mjs'];
for(const file of ['index.html','app.js','deletion-ui.js','connection-state.js','domain.js','store.js','archive.js','style.css','library-ui.css','fixed-screen.css','fixed-screen.js','wheel-picker.js','filing-icon.png','microphone.js','recorder-bridge.js','sw.js','media-recorder.mjs','input-preference.mjs','kdl-logo.png'])added.push('fitness-module/public/'+file);
const usedVendor=['tokens.css','observation.css','m021.css','components.js','brand-asset.js','m021-dialog.js','compact-dialog.js','history-popover-motion.js','interaction-tokens.js','m021-recorder.js','m021-paint.js','m021-capture-rules.js','m021-pigment-mesh.js','m021-paint-card.js','assets/kdl-logo-hd.png'];
for(const file of usedVendor)added.push('fitness-module/public/ui-vendor/mobile-v1/_source/'+file);added.push('fitness-module/server/server.mjs');
for(const name of added.filter(n=>n.startsWith('fitness-module/')))await cp(join(root,name.slice('fitness-module/'.length)),join(out,name));
const manifest={...old,createdAt:new Date().toISOString(),baseSha256:old.sha256,files:{...old.files}};for(const name of [...changed,...added])manifest.files[name]=hash(await readFile(join(out,name)));manifest.sha256=hash(JSON.stringify(manifest.files));await writeFile(join(out,'release-manifest.json'),JSON.stringify(manifest,null,2)+'\n');
await writeFile(join(root,'dist/build-summary.json'),JSON.stringify({baseSha256:old.sha256,releaseSha256:manifest.sha256,frontendSha256:old.frontendSha256,changed,added,originalFrontendUnchanged:true},null,2));console.log(JSON.stringify({release:out,releaseSha256:manifest.sha256,baseFiles:Object.keys(old.files).length,addedFiles:added.length,originalFrontendUnchanged:true}));
