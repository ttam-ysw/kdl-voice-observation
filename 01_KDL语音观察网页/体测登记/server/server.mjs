import http from 'node:http';
import https from 'node:https';
import { readFile, writeFile, rename, mkdir, stat } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { baseProjects, validateValue } from '../public/domain.js';

const headers={ 'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY',
  'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; media-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'", 'Permissions-Policy':'microphone=(self), camera=(), geolocation=()' };
const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const fail=(code,status=400)=>{throw Object.assign(Error(code),{status});};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
async function atomic(path,bytes){const temp=path+'.'+randomUUID();await writeFile(temp,bytes,{flag:'wx',mode:0o600});await rename(temp,path);}
async function body(req,max){const length=Number(req.headers['content-length']);if(!Number.isSafeInteger(length)||length<0||length>max||req.headers['transfer-encoding'])fail('BODY_LIMIT',413);const chunks=[];let size=0;for await(const c of req){size+=c.length;if(size>max)fail('BODY_LIMIT',413);chunks.push(c);}if(size!==length)fail('BODY_LENGTH');return Buffer.concat(chunks);}
export async function createFitnessServer({root,stateDir,origin,token,asrToken,asrPort=8443,port=0,proxyAsr}={}){
  if(!token||token.length<32)throw Error('ACCESS_KEY_REQUIRED');
  const roster=JSON.parse(await readFile(join(stateDir,'roster.json'),'utf8'));
  let people=roster.people;
  if(!Array.isArray(people)||!people.length||new Set(people.map(p=>p.id)).size!==people.length)throw Error('ROSTER_INVALID');
  await mkdir(join(stateDir,'audio'),{recursive:true});
  const dbPath=join(stateDir,'results.json');let db;try{db=JSON.parse(await readFile(dbPath,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;db={schema:'kdl-fitness-results/v1',events:[],captures:[]};}
  const catalog=()=>({...baseProjects,...db.projects});
  const rosterPeople=()=>[...roster.people,...(db.people||[])];
  people=rosterPeople();
  const removed=(kind,id,data=db)=>!!data.deleted?.[kind]?.[id];
  const recordRemoved=(item,data=db)=>removed('person',item.studentId,data)||removed('project',item.project,data)||removed('session',item.lessonId||item.sessionId,data)||removed('score',item.id,data)||removed('capture',item.captureId||item.id,data);
  const state=()=>{const activePeople=rosterPeople().filter(p=>!removed('person',p.id)),ids=new Set(activePeople.map(p=>p.id));return {ok:true,generation:db.generation||'legacy',roster:{...roster,people:activePeople},projects:Object.fromEntries(Object.entries(catalog()).filter(([id])=>!removed('project',id))),sessions:(db.sessions||[]).filter(s=>!removed('session',s.id)).map(s=>({...s,studentIds:s.studentIds.filter(id=>ids.has(id))})),activeSessionId:removed('session',db.activeSessionId)?null:db.activeSessionId||null,events:db.events,captures:db.captures,deleted:db.deleted||{},archive:{people:rosterPeople(),projects:catalog(),sessions:db.sessions||[]}};};
  const cleanName=(value,max=30)=>typeof value==='string'&&value.trim().length>0&&value.trim().length<=max&&!/[\x00-\x1f]/.test(value);
  const datasetValid=value=>value===undefined||['pre','post'].includes(value);
  let queue=Promise.resolve();
  async function mutation(fn){const work=queue.then(async()=>{const next=structuredClone(db);const result=await fn(next);await atomic(dbPath,JSON.stringify(next));db=next;return result;});queue=work.catch(()=>{});return work;}
  function auth(req){const cookies=String(req.headers.cookie||'').split(';').map(x=>x.trim()).filter(x=>x.startsWith('kdl_fitness='));if(cookies.length!==1||!equal(cookies[0].slice(12),token))fail('UNAUTHORIZED',401);}
  const staticFiles=new Set(['index.html','app.js','deletion-ui.js','connection-state.js','domain.js','store.js','archive.js','style.css','library-ui.css','fixed-screen.css','fixed-screen.js','wheel-picker.js','filing-icon.png','kdl-logo.png','sw.js','media-recorder.mjs','input-preference.mjs','microphone.js','recorder-bridge.js',...['tokens.css','observation.css','m021.css','components.js','brand-asset.js','assets/kdl-logo-hd.png','m021-dialog.js','compact-dialog.js','history-popover-motion.js','interaction-tokens.js','m021-recorder.js','m021-paint.js','m021-capture-rules.js','m021-pigment-mesh.js','m021-paint-card.js'].map(name=>'ui-vendor/mobile-v1/_source/'+name)]);
  const json=(res,status,value,extra={})=>{const bytes=Buffer.from(JSON.stringify(value));res.writeHead(status,{...headers,...extra,'Content-Type':'application/json; charset=utf-8','Content-Length':bytes.length});res.end(bytes);};
  async function asr(req,bytes){
    if(proxyAsr)return proxyAsr(req,bytes);
    const path=req.url.slice('/fitness/asr'.length);
    if(!/^\/api\/(?:m014\/(?:connect|recover)|v1\/asr\/jobs(?:\/[0-9a-f-]{36}(?:\/audio)?)?)$/.test(path))fail('NOT_FOUND',404);
    const host=new URL(origin).host;
    return new Promise((done,reject)=>{const upstream=https.request({host:'127.0.0.1',port:asrPort,servername:new URL(origin).hostname,path,method:req.method,headers:{host,origin,'sec-fetch-site':'same-origin','x-kdl-request':'1',cookie:'kdl_team='+asrToken,...(req.headers['x-kdl-page']?{'x-kdl-page':req.headers['x-kdl-page']}:{}),...(bytes?{'content-type':req.headers['content-type'],'content-length':bytes.length}:{})}},r=>{const chunks=[];let size=0;r.on('data',c=>{size+=c.length;if(size>300000)r.destroy(Error('RESPONSE_LIMIT'));else chunks.push(c);});r.on('end',()=>done({status:r.statusCode,bytes:Buffer.concat(chunks)}));r.on('error',reject);});upstream.setTimeout(12000,()=>upstream.destroy(Error('ASR_TIMEOUT')));upstream.on('error',reject);upstream.end(bytes);});
  }
  const server=http.createServer(async(req,res)=>{
    try{
      if(req.headers.origin&&req.headers.origin!==origin)fail('CROSS_ORIGIN',403);
      if(!req.url||req.url.length>180||/[?%#\\\s]/.test(req.url)||!req.url.startsWith('/fitness'))fail('NOT_FOUND',404);
      if(req.url==='/fitness/health'){if(req.method!=='GET')fail('METHOD',405);json(res,200,{ok:true});return;}
      if(req.method!=='GET'&&req.method!=='HEAD'&&(req.headers.origin!==origin||req.headers['x-fitness-request']!=='1'))fail('CROSS_ORIGIN',403);
      if(req.url==='/fitness/api/login'&&req.method==='POST'){
        const input=JSON.parse(await body(req,200));if(!equal(input.token,token))fail('UNAUTHORIZED',401);
        json(res,200,{ok:true},{'Set-Cookie':`kdl_fitness=${token}; HttpOnly; Secure; SameSite=Strict; Path=/fitness; Max-Age=604800`});return;
      }
      if(req.url.startsWith('/fitness/api/')||req.url.startsWith('/fitness/asr/')){
        auth(req);
        if(req.url.startsWith('/fitness/api/')&&['POST','PUT'].includes(req.method)&&req.headers['x-fitness-version']!=='12')fail('CLIENT_UPDATE_REQUIRED',409);
        if(db.generation&&['POST','PUT'].includes(req.method)&&req.headers['x-fitness-generation']!==db.generation)fail('DATA_RESET_RELOAD',409);
        // Native audio controls cannot add custom headers; the same authenticated
        // HttpOnly, SameSite=Strict cookie still protects original recordings.
        if(req.headers['x-fitness-request']!=='1'&&!(req.method==='GET'&&/^\/fitness\/api\/audio\/[0-9a-f-]{36}$/.test(req.url)))fail('REQUEST_HEADER',403);
        if(req.url.startsWith('/fitness/asr/')){const bytes=['POST','PUT'].includes(req.method)?await body(req,4194304):undefined;const r=await asr(req,bytes);res.writeHead(r.status,{...headers,'Content-Type':'application/json; charset=utf-8','Content-Length':r.bytes.length});res.end(r.bytes);return;}
        if(req.method==='GET'&&req.url==='/fitness/api/ping'){json(res,200,{ok:true});return;}
        if(req.method==='GET'&&req.url==='/fitness/api/state'){json(res,200,state());return;}
        if(req.method==='POST'&&req.url==='/fitness/api/delete'){
          const input=JSON.parse(await body(req,1000));
          if(!['session','person','project','score','capture'].includes(input.kind)||typeof input.id!=='string'||typeof input.deleted!=='boolean')fail('INVALID_DELETE');
          await mutation(next=>{
            const list=input.kind==='session'?next.sessions||[]:input.kind==='person'?[...roster.people,...(next.people||[])]:input.kind==='project'?Object.entries({...baseProjects,...next.projects}).map(([id,p])=>({id,...p})):input.kind==='score'?next.events.filter(e=>e.type==='score'):next.captures;
            if(!list.some(item=>item.id===input.id))fail('DELETE_TARGET_MISSING',404);
            if(input.deleted&&input.kind==='project'&&!removed('project',input.id,next)&&Object.keys({...baseProjects,...next.projects}).filter(id=>!removed('project',id,next)).length<=1)fail('LAST_PROJECT_REQUIRED',409);
            next.deleted||={};next.deleted[input.kind]||={};
            if(input.deleted)next.deleted[input.kind][input.id]||={at:new Date().toISOString()};else delete next.deleted[input.kind][input.id];
          });json(res,200,state());return;
        }
        if(req.method==='POST'&&['/fitness/api/people','/fitness/api/projects','/fitness/api/sessions','/fitness/api/attendance'].includes(req.url)){
          const input=JSON.parse(await body(req,2000));
          await mutation(next=>{
            next.people||=[];next.projects||={};next.sessions||=[];
            const allPeople=[...roster.people,...next.people];
            if(req.url.endsWith('/people')){
              if(!uuid.test(input.id)||!cleanName(input.name)||input.sessionId&&!next.sessions.some(s=>s.id===input.sessionId))fail('INVALID_PERSON');
              const old=allPeople.find(p=>p.id===input.id);
              if(old){if(old.name!==input.name.trim())fail('IDENTITY_CONFLICT',409);return;}
              const number=String(Math.max(...allPeople.map(p=>Number(p.number)||0))+1);
              if(input.sessionId&&removed('session',input.sessionId,next))fail('ITEM_DELETED',409);next.people.push({id:input.id,number,name:input.name.trim(),gender:'',grade:'',school:'',source:'user-added'});
              if(input.sessionId)next.sessions.find(s=>s.id===input.sessionId).studentIds.push(input.id);
            }else if(req.url.endsWith('/projects')){
              if(!/^custom_[0-9a-f-]{36}$/.test(input.id)||!uuid.test(input.id.slice(7))||!cleanName(input.name,20)||!['clock','seconds','meters'].includes(input.format))fail('INVALID_PROJECT');
              const old=next.projects[input.id];if(old){if(old.name!==input.name.trim()||old.format!==input.format)fail('IDENTITY_CONFLICT',409);return;}
              if(Object.values({...baseProjects,...next.projects}).some(p=>p.name.replace(/\s/g,'')===input.name.replace(/\s/g,'')))fail('PROJECT_NAME_EXISTS',409);
              if(Object.keys(next.projects).length>=50)fail('PROJECT_LIMIT');
              const distance=input.format==='meters';next.projects[input.id]={name:input.name.trim(),kind:distance?'distance':'time',format:input.format,unit:distance?'厘米':'秒',max:distance?100000:7200,tab:input.id};
            }else if(req.url.endsWith('/sessions')){
              if(!uuid.test(input.id)||!cleanName(input.title,40)||!/^\d{4}-\d{2}-\d{2}$/.test(input.date))fail('INVALID_SESSION');
              const old=next.sessions.find(s=>s.id===input.id);if(old){if(old.title!==input.title.trim()||old.date!==input.date)fail('IDENTITY_CONFLICT',409);return;}
              next.sessions.push({id:input.id,title:input.title.trim(),date:input.date,studentIds:[],createdAt:new Date().toISOString()});next.activeSessionId=input.id;
            }else{
              const lesson=next.sessions.find(s=>s.id===input.sessionId);
              if(removed('session',input.sessionId,next)||removed('person',input.studentId,next))fail('ITEM_DELETED',409);if(!lesson||!allPeople.some(p=>p.id===input.studentId)||typeof input.present!=='boolean')fail('INVALID_ATTENDANCE');
              lesson.studentIds=lesson.studentIds.filter(id=>id!==input.studentId);if(input.present)lesson.studentIds.push(input.studentId);
            }
          });people=rosterPeople();json(res,200,state());return;
        }
        if(req.method==='POST'&&req.url==='/fitness/api/events'){
          const event=JSON.parse(await body(req,12000));
          if(!uuid.test(event.id)||!['score','void','capture-dismiss'].includes(event.type)||!Number.isFinite(Date.parse(event.at)))fail('INVALID_EVENT');
          if(event.type==='score'){
            if(!people.some(p=>p.id===event.studentId)||!catalog()[event.project]||!datasetValid(event.dataset)||!['normal','absent','exempt'].includes(event.status)||!['manual','voice'].includes(event.source))fail('INVALID_EVENT');
            if(event.status==='normal'){try{validateValue(event.project,event.value,catalog());}catch{fail('INVALID_SCORE');}}else if(event.value!==null)fail('INVALID_EVENT');
            if(event.source==='voice'&&!uuid.test(event.captureId))fail('CAPTURE_REQUIRED');
          }else if(event.type==='capture-dismiss'){if(!uuid.test(event.captureId))fail('INVALID_EVENT');}else if(!uuid.test(event.targetId))fail('INVALID_EVENT');
          const result=await mutation(next=>{const old=next.events.find(e=>e.id===event.id);if(old){if(JSON.stringify(old)!==JSON.stringify(event))fail('IDENTITY_CONFLICT',409);return {duplicate:true};}if(event.type==='score'&&recordRemoved(event,next))fail('ITEM_DELETED',409);if(event.type==='score'&&event.sessionId!=null&&(!uuid.test(event.sessionId)||!next.sessions?.some(s=>s.id===event.sessionId)))fail('INVALID_RECORD_SESSION');if(event.type==='void'){const target=next.events.find(e=>e.id===event.targetId&&e.type==='score');if(!target)fail('TARGET_MISSING',409);if(recordRemoved(target,next))fail('ITEM_DELETED',409);if(event.sessionId!==undefined&&(event.sessionId||null)!==(target.sessionId||null))fail('TARGET_SESSION_CONFLICT',409);if(event.dataset&&(event.dataset!== (target.dataset||'pre')))fail('DATASET_CONFLICT',409);}if((event.source==='voice'||event.type==='capture-dismiss')&&!next.captures.some(c=>c.id===event.captureId))fail('CAPTURE_REQUIRED',409);if(event.source==='voice'){const c=next.captures.find(c=>c.id===event.captureId);if((c.lessonId||null)!==(event.sessionId||null))fail('CAPTURE_SESSION_CONFLICT',409);if((c.dataset||'pre')!==(event.dataset||'pre')||c.project!==event.project)fail('CAPTURE_DATASET_CONFLICT',409);if(next.events.some(e=>e.type==='score'&&e.captureId===event.captureId))fail('CAPTURE_ALREADY_SAVED',409);}next.events.push(event);return {duplicate:false};});json(res,200,{ok:true,...result});return;
        }
        const capture=req.url.match(/^\/fitness\/api\/audio\/([0-9a-f-]{36})$/);
        if(capture&&uuid.test(capture[1])){
          const file=join(stateDir,'audio',capture[1]);
          if(req.method==='PUT'){const bytes=await body(req,4194304);if(bytes.length<16)fail('AUDIO_EMPTY');try{const old=await readFile(file);if(!old.equals(bytes))fail('IDENTITY_CONFLICT',409);}catch(e){if(e.code!=='ENOENT')throw e;await atomic(file,bytes);}json(res,200,{ok:true});return;}
          if(req.method==='GET'){const metadata=db.captures.find(c=>c.id===capture[1]);if(!metadata)fail('NOT_FOUND',404);const bytes=await readFile(file);res.writeHead(200,{...headers,'Content-Type':metadata.mimeType,'Content-Length':bytes.length});res.end(bytes);return;}
        }
        if(req.method==='POST'&&req.url==='/fitness/api/captures'){
          const input=JSON.parse(await body(req,14000));
          if(!uuid.test(input.id)||!people.some(p=>p.id===input.studentId)||!catalog()[input.project]||!datasetValid(input.dataset)||!Number.isFinite(Date.parse(input.at))||!/^audio\/[a-z0-9;= ."-]{1,100}$/i.test(input.mimeType)||!Number.isFinite(input.durationMs)||input.durationMs<=0||input.durationMs>26000||!(input.rawText===null||typeof input.rawText==='string'&&input.rawText.length<=8000))fail('INVALID_CAPTURE');
          await stat(join(stateDir,'audio',input.id));
          await mutation(next=>{const old=next.captures.find(c=>c.id===input.id);if(!old){if(recordRemoved(input,next))fail('ITEM_DELETED',409);if(input.lessonId!=null&&(!uuid.test(input.lessonId)||!next.sessions?.some(s=>s.id===input.lessonId)))fail('INVALID_RECORD_SESSION');next.captures.push(input);}else if(old.rawText===null&&typeof input.rawText==='string'){if((old.lessonId||null)!==(input.lessonId||null))fail('CAPTURE_SESSION_CONFLICT',409);if(old.studentId!==input.studentId||old.project!==input.project||(old.dataset||'pre')!==(input.dataset||'pre'))fail('IDENTITY_CONFLICT',409);old.rawText=input.rawText;}else if(JSON.stringify(old)!==JSON.stringify(input))fail('IDENTITY_CONFLICT',409);});json(res,200,{ok:true});return;
        }
        fail('NOT_FOUND',404);
      }
      if(!['GET','HEAD'].includes(req.method))fail('METHOD',405);
      const name=['/fitness','/fitness/'].includes(req.url)?'index.html':req.url.slice('/fitness/'.length);
      if(!staticFiles.has(name))fail('NOT_FOUND',404);
      const bytes=await readFile(join(root,'public',name));const ext=name.split('.').pop();res.writeHead(200,{...headers,'Content-Type':({html:'text/html; charset=utf-8',js:'text/javascript; charset=utf-8',mjs:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',png:'image/png'})[ext],'Content-Length':bytes.length});res.end(req.method==='HEAD'?undefined:bytes);
    }catch(e){json(res,e.status||500,{ok:false,error:{code:e.status?e.message:'SERVER_ERROR'}});}
  });
  server.requestTimeout=15000;server.headersTimeout=10000;server.maxConnections=32;
  await new Promise((done,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',done);});origin ||= `http://127.0.0.1:${server.address().port}`;return {server,close:()=>new Promise(done=>server.close(done)),port:server.address().port};
}
if(process.argv[1]===new URL(import.meta.url).pathname||process.argv[1]&&resolve(process.argv[1])===resolve(new URL(import.meta.url).pathname.replace(/^\/(\w:)/,'$1'))){
  const root=resolve(import.meta.dirname,'..'),stateDir=process.env.FITNESS_STATE_DIR||join(root,'.private');const cfg=JSON.parse(await readFile(join(stateDir,'access.json'),'utf8'));
  const runtime=await createFitnessServer({root,stateDir,origin:cfg.origin,token:cfg.token,asrToken:cfg.asrToken,asrPort:cfg.asrPort,port:Number(process.env.FITNESS_PORT||4261)});
  console.log(JSON.stringify({status:'FITNESS_READY',port:runtime.port}));for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>runtime.close().then(()=>process.exit(0)));
}
