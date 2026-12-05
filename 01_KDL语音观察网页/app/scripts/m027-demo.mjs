import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve,extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appRoot,hash,validateManifest,ensureNoLinks } from './files.mjs';
import { buildM021 } from './m021-demo.mjs';
import { securityHeaders } from './serve.mjs';
export const outputRoot=resolve(appRoot,'dist-m027-demo');
export const build=()=>buildM021(outputRoot,'m027.html');
export async function createM027Server(){
  const manifest=validateManifest(JSON.parse(await readFile(resolve(outputRoot,'build-manifest.json'),'utf8'))),assets=new Map();
  for(const [name,sha]of Object.entries(manifest.files)){const path=resolve(outputRoot,name);await ensureNoLinks(appRoot,path);const data=await readFile(path);if(hash(data)!==sha)throw Error('Demo changed: '+name);assets.set('/'+name,data);}
  const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml'};
  const server=createServer((req,res)=>{const headers={...securityHeaders,'X-KDL-Demo':'M027-r6','X-KDL-Source-Sha256':manifest.sha256};const send=(code,data='',type='text/plain')=>{res.writeHead(code,{...headers,'Content-Type':type+'; charset=utf-8'});res.end(req.method==='HEAD'?undefined:data);};
    if(!['127.0.0.1','::1'].includes(req.socket.remoteAddress)||![`127.0.0.1:${server.address().port}`,`localhost:${server.address().port}`].includes(req.headers.host))return send(403);
    if(!['GET','HEAD'].includes(req.method))return send(405);
    let path;try{path=decodeURIComponent((req.url||'/').split('?')[0]);}catch{return send(400);}
    if(path==='/')path='/index.html';if(path==='/favicon.ico')return send(204);
    if(!assets.has(path))return send(404);send(200,assets.get(path),types[extname(path)]||'application/octet-stream');
  });server.requestTimeout=5000;server.headersTimeout=5000;return {server,manifest};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  if(process.argv.includes('--build'))console.log(JSON.stringify(await build()));
  else {const port=Number(process.argv.find(s=>s.startsWith('--port='))?.slice(7)||4227);if(!Number.isInteger(port)||port<1024||port>65535)throw Error('Invalid port');const {server,manifest}=await createM027Server();server.listen(port,'127.0.0.1',()=>console.log(JSON.stringify({url:`http://127.0.0.1:${port}/`,sha256:manifest.sha256})));}
}



