import http from 'node:http';
export function forwardFitness(req,body,backend){
  if(backend.host!=='127.0.0.1'||!Number.isInteger(backend.port)||backend.port<1024||backend.port>65535)throw Error('FITNESS_BACKEND_INVALID');
  return new Promise((done,reject)=>{const headers={host:req.headers.host};for(const name of ['origin','cookie','content-type','x-fitness-request','x-fitness-generation','x-fitness-version','x-kdl-request','x-kdl-page','sec-fetch-site'])if(req.headers[name])headers[name]=req.headers[name];if(body)headers['content-length']=body.length;
    const r=http.request({host:backend.host,port:backend.port,path:req.url,method:req.method,headers,agent:false},response=>{let size=0;const chunks=[];response.on('data',chunk=>{size+=chunk.length;if(size>6*1024*1024)response.destroy(Error('FITNESS_RESPONSE_LIMIT'));else chunks.push(chunk);});response.on('end',()=>{const extra={};for(const name of ['set-cookie','content-security-policy','permissions-policy','cache-control','x-frame-options','x-content-type-options','referrer-policy'])if(response.headers[name])extra[name]=response.headers[name];done({status:response.statusCode,bytes:Buffer.concat(chunks),type:response.headers['content-type'],headers:extra});});response.on('error',reject);});r.on('error',reject);r.setTimeout(16000,()=>r.destroy(Error('FITNESS_GATEWAY_TIMEOUT')));r.end(body);
  });
}
