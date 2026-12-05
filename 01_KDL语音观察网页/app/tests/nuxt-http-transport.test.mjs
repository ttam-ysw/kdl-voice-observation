import test from 'node:test';
import assert from 'node:assert/strict';
import { createHttpTransport, HttpTransportError } from '../frontend-pilot/src/services/http-transport.ts';
import { ApiClient } from '../frontend-pilot/src/api.ts';
const json=(value,status=200,headers={})=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json',...headers}});
const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return{promise,resolve};};
const tick=()=>new Promise(resolve=>setImmediate(resolve));

test('HTTP transport refuses origin escapes and normalized/encoded traversal before any request',async()=>{
 let calls=0;const http=createHttpTransport({fetcher:async()=>{calls++;return json({});}});
 for(const path of ['https://evil.example/api/x','//evil.example/api/x','/api/../x','/api/./x','/api/%2e%2e/x','/api/%252e%252e/x','/api/x%2fy','/api/x%252fy','/api/x%5cy','/api/x\\y','/api//x','/api/x#private','/api/%ZZ','/api/x\r\n'])await assert.rejects(http.request({path}),e=>e instanceof HttpTransportError&&!e.dispatched&&!e.uncertain);
 assert.equal(calls,0);
 assert.equal((await http.request({path:'/api/online/interviews?classId=fictional&label=%E4%B8%AD%E6%96%87'})).ok,true);
});

test('HTTP transport has one request and preserves JSON/raw bytes, authority headers and 206 range bytes',async()=>{
 const calls=[],raw=new Uint8Array([9,1,2,8]).subarray(1,3);let nonce='ephemeral-page';
 const http=createHttpTransport({fetcher:async(path,init)=>{calls.push({path,init});return init.method==='GET'?new Response(raw,{status:206,headers:{'content-type':'audio/webm','content-range':'bytes 1-2/4'}}):json({accepted:true});}});
 await http.request({path:'/api/online/commands',json:{operationId:'same-op',text:'  =1+1 中文\n'},csrfToken:()=> 'ephemeral-csrf'});
 await http.request({path:'/api/v1/asr/jobs/ticket/audio',method:'PUT',body:raw,mimeType:'audio/webm',pageNonce:()=>nonce});nonce='new-page';
 const result=await http.request({path:'/api/online/materials/id/audio',response:'bytes'});
 assert.equal(calls.length,3);assert.equal(calls[1].init.body,raw);assert.deepEqual(new Uint8Array(result.value),raw);assert.equal(result.status,206);assert.equal(result.headers.get('content-range'),'bytes 1-2/4');
 assert.equal(calls[0].init.headers['x-csrf-token'],'ephemeral-csrf');assert.equal(calls[1].init.headers['x-kdl-page'],'ephemeral-page');assert.deepEqual(calls[2].init.headers,{'x-kdl-request':'1'});
 for(const {init}of calls){assert.equal(init.credentials,'same-origin');assert.equal(init.cache,'no-store');assert.equal(init.redirect,'error');}
 assert.equal(JSON.parse(calls[0].init.body).text,'  =1+1 中文\n');
});

test('invalid request bodies and aborted-before-send authority never call fetch',async()=>{
 let calls=0;const http=createHttpTransport({fetcher:async()=>{calls++;return json({});}}),abort=new AbortController();abort.abort();
 for(const options of [{method:'GET',json:{}},{method:'HEAD',body:new Blob(['raw'])},{json:new Blob(['raw'])},{json:{},body:new Uint8Array([1])},{json:()=>{}}])await assert.rejects(http.request({path:'/api/test',...options}),e=>!e.dispatched&&!e.uncertain);
 await assert.rejects(http.request({path:'/api/test',method:'POST',json:{},signal:abort.signal}),e=>e.name==='AbortError'&&!e.dispatched&&!e.uncertain);assert.equal(calls,0);
});

test('a scope change during delayed authority resolution blocks the write before sending old data',async()=>{
 const csrf=deferred();let calls=0,current=true,asked=false;
 const http=createHttpTransport({fetcher:async()=>{calls++;return json({});}});
 const work=http.request({path:'/api/test',json:{operationId:'same-op'},csrfToken:()=>{asked=true;return csrf.promise;},isCurrent:()=>current});
 while(!asked)await tick();current=false;csrf.resolve('new-session-token');await assert.rejects(work,e=>e.name==='AbortError'&&!e.dispatched);assert.equal(calls,0);
});

test('a timed out dispatched write remains uncertain even when fetch ignores cancellation; never retries',async()=>{
 let calls=0,cancelled=0;const late=deferred();
 const http=createHttpTransport({timeoutMs:5,fetcher:async()=>{calls++;return late.promise;}});
 await assert.rejects(http.request({path:'/api/test',json:{operationId:'same-op'}}),e=>e.code==='REQUEST_TIMEOUT'&&e.dispatched&&e.uncertain&&e.outcome==='unknown');
 late.resolve(new Response(new ReadableStream({cancel(){cancelled++;}})));await tick();assert.equal(calls,1);assert.equal(cancelled,1);
});

test('abort and scope changes while reading response bytes cannot become a successful write receipt',async()=>{
 for(const mode of ['abort','scope']){
  const abort=new AbortController();let current=true,reading=false,controller,calls=0;
  const http=createHttpTransport({fetcher:async()=>{calls++;return new Response(new ReadableStream({start(c){controller=c;reading=true;}}),{headers:{'content-type':'application/json'}});}});
  const work=http.request({path:'/api/test',json:{operationId:'same-op'},signal:abort.signal,isCurrent:()=>current});while(!reading)await tick();
  if(mode==='abort')abort.abort();else{current=false;controller.enqueue(new TextEncoder().encode('{}'));controller.close();}
  await assert.rejects(work,e=>e.name==='AbortError'&&e.dispatched&&e.uncertain);assert.equal(calls,1);
 }
});

test('streamed/declared oversize, invalid UTF8 and invalid JSON stay uncertain after a write',async()=>{
 for(const response of [json({},200,{'content-length':'33'}),new Response('x'.repeat(33)),new Response(new Uint8Array([255])),new Response('{')]){
  let calls=0;const http=createHttpTransport({fetcher:async()=>{calls++;return response;}});
  await assert.rejects(http.request({path:'/api/test',json:{operationId:'same-op'},maxResponseBytes:32}),e=>e instanceof HttpTransportError&&e.kind==='response'&&e.dispatched&&e.uncertain);assert.equal(calls,1);
 }
});

test('nonJSON denied responses retain known status, and JSON cannot be accepted as original audio',async()=>{
 const denied=createHttpTransport({fetcher:async()=>new Response('denied',{status:403})});
 await assert.rejects(denied.request({path:'/api/test',json:{}}),e=>e.status===403&&!e.uncertain&&e.dispatched);
 const range=createHttpTransport({fetcher:async()=>new Response(null,{status:416})});await assert.rejects(range.request({path:'/api/test',response:'bytes'}),e=>e.status===416&&!e.uncertain);
 const binary=createHttpTransport({fetcher:async()=>json({})});await assert.rejects(binary.request({path:'/api/test',response:'bytes'}),e=>e.code==='INVALID_BINARY');
});

test('API adapter retains uncertain dispatched writes on explicit AbortError and makes no replacement request',async()=>{
 const abort=new AbortController();let sent=false,calls=0;const api=new ApiClient(async()=>{calls++;sent=true;return new Promise(()=>{});});
 const work=api.request('/api/online/commands',{body:{operationId:'original-op'},signal:abort.signal});while(!sent)await tick();abort.abort();
 await assert.rejects(work,e=>e.name==='AbortError'&&e.uncertain&&e.dispatched);assert.equal(calls,1);
});

test('default online JSON preserves readable histories above 10MiB while explicit endpoint limits still fail closed',async()=>{
 const history='虚构历史'.repeat(900000),payload={protocol:'kdl.shared.v1',history};assert(Buffer.byteLength(JSON.stringify(payload))>10*1024*1024);
 const http=createHttpTransport({fetcher:async()=>json(payload)}),result=await http.request({path:'/api/online/materials/fictional'});
 assert.equal(result.value.history,history);
 await assert.rejects(http.request({path:'/api/online/materials/fictional',maxResponseBytes:1024}),e=>e.code==='RESPONSE_TOO_LARGE'&&!e.uncertain);
 const capped=createHttpTransport({maxJsonBytes:1024,fetcher:async()=>json(payload)});
 await assert.rejects(capped.request({path:'/api/online/materials/fictional'}),{code:'RESPONSE_TOO_LARGE'});
});

test('default bytes do not invent a 128MiB response ceiling or enforce declared content length as actual size',async()=>{
 const bytes=new Uint8Array([1,2,3]),make=length=>createHttpTransport({fetcher:async()=>new Response(bytes,{headers:{'content-type':'audio/webm','content-length':String(length)}})});
 assert.deepEqual(new Uint8Array((await make(128*1024*1024+1).request({path:'/api/online/materials/fictional/audio',response:'bytes'})).value),bytes);
 assert.deepEqual(new Uint8Array((await make(1).request({path:'/api/online/materials/fictional/audio',response:'bytes'})).value),bytes);
 await assert.rejects(make(128*1024*1024+1).request({path:'/api/online/materials/fictional/audio',response:'bytes',maxResponseBytes:32}),{code:'RESPONSE_TOO_LARGE'});
 const cappedJson=createHttpTransport({maxJsonBytes:1,fetcher:async()=>new Response(bytes,{headers:{'content-type':'audio/webm'}})});
 assert.deepEqual(new Uint8Array((await cappedJson.request({path:'/api/online/materials/fictional/audio',response:'bytes'})).value),bytes);
});
