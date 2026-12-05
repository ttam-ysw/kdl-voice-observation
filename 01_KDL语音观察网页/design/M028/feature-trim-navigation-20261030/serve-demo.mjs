import {createServer} from 'node:http';
import {readFile,stat} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../../../app/frontend-pilot/demos/feature-trim-navigation-20261030/.output/public/',import.meta.url));
const base='/design/feature-trim-navigation-20261030-e7b3/';
const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'application/javascript','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.wav':'audio/wav','.ico':'image/x-icon'};
createServer(async(req,res)=>{try{const url=new URL(req.url,'http://localhost');if(!['GET','HEAD'].includes(req.method)){res.writeHead(405);res.end();return;}if(!url.pathname.startsWith(base)){res.writeHead(404);res.end();return;}let path=resolve(root,decodeURIComponent(url.pathname.slice(base.length))||'index.html');if(!path.startsWith(resolve(root)+sep)){res.writeHead(403);res.end();return;}if((await stat(path)).isDirectory())path=resolve(path,'index.html');const data=await readFile(path);res.writeHead(200,{'Content-Type':types[extname(path)]||'application/octet-stream','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(req.method==='HEAD'?undefined:data);}catch{res.writeHead(404);res.end();}}).listen(4320,'127.0.0.1',()=>console.log('KDL isolated demo: http://127.0.0.1:4320'+base));
