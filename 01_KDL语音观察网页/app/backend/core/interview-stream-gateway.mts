import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { InterviewError } from './interview-api.mjs';
import { decodeAudioBlock, streamObject, INTERVIEW_STREAM_SCHEMA } from '../../contracts/interview-stream-contracts.ts';
import type { InterviewStreamBinding, InterviewStreamEngine, InterviewStreamSeal } from '../types/interview-stream.ts';

interface Socket {
  readyState: number; bufferedAmount: number;
  send(value: string): void; close(code?: number, reason?: string): void; terminate(): void; ping(): void;
  on(type: 'message', listener: (bytes: Buffer, binary: boolean) => void): void;
  on(type: 'close' | 'error' | 'pong', listener: () => void): void;
}
interface SocketServer { handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer, listener: (socket: Socket) => void): void; close(): void }
// Pinned pure-JS dependency is sealed with the release, including its license.
const { WebSocketServer } = createRequire(import.meta.url)('../vendor/interview-ws.cjs') as { WebSocketServer: new (options: { noServer: true; maxPayload: number; perMessageDeflate: false; handleProtocols: (protocols: Set<string>) => string | false }) => SocketServer };
interface Options {
  engine?: InterviewStreamEngine; origin(): string;
  authenticate(req: IncomingMessage): string;
  sessionKey(req: IncomingMessage): string;
  admit?(): void; now?: () => number;
}
type Ticket = InterviewStreamBinding & { expires: number; sessionHash: string };
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
function need(value: unknown, code='INVALID'): asserts value { if(!value)throw new InterviewError(code); }

/** Same HTTPS trust boundary; only this exact path may upgrade. A ticket is
 * single-use, cookie-bound and never contains a provider credential or URL. */
export function createInterviewStreamGateway({engine,origin,authenticate,sessionKey,admit,now=Date.now}:Options) {
  const tickets=new Map<string,Ticket>(), clients=new Map<string,Socket>();
  const wss=new WebSocketServer({noServer:true,maxPayload:16000,perMessageDeflate:false,handleProtocols:protocols=>protocols.has(INTERVIEW_STREAM_SCHEMA)?INTERVIEW_STREAM_SCHEMA:false});
  let closed=false;
  function verify(req:IncomingMessage){
    const names=req.rawHeaders.filter((_part,index)=>index%2===0).map(part=>part.toLowerCase());
    need((req.socket as import('node:tls').TLSSocket).encrypted && req.headers.host===new URL(origin()).host && req.headers.origin===origin(),'FORBIDDEN');
    need(new Set(names).size===names.length && !names.some(name=>name==='forwarded'||name.startsWith('x-forwarded-')||name.startsWith('x-kdl-bridge')||name.startsWith('x-kdl-member')||name.startsWith('x-kdl-fusion-')),'FORBIDDEN');
    need(!['authorization','transfer-encoding','content-encoding'].some(name=>req.headers[name]!==undefined),'FORBIDDEN');
    need(req.headers['sec-fetch-site']===undefined || req.headers['sec-fetch-site']==='same-origin','FORBIDDEN');
  }
  function ticket(req:IncomingMessage,actor:string,input:unknown){
    need(engine && !closed,'UNAVAILABLE');admit?.();
    need(streamObject(input)&&input.schema===INTERVIEW_STREAM_SCHEMA && Object.keys(input).every(key=>['schema','classId','interviewId'].includes(key)));
    need(typeof input.classId==='string'&&typeof input.interviewId==='string');
    const binding={actor,classId:input.classId,interviewId:input.interviewId};engine.authorize(binding);
    for(const [id,value] of tickets)if(value.expires<=now())tickets.delete(id);
    need(tickets.size<256 && [...tickets.values()].filter(value=>value.actor===actor).length<8,'BUSY');
    const secret=randomBytes(24).toString('base64url'),expires=now()+30000;
    tickets.set(digest(secret),{...binding,expires,sessionHash:digest(sessionKey(req))});
    return {schema:INTERVIEW_STREAM_SCHEMA,ticket:secret,expiresAt:new Date(expires).toISOString(),path:'/api/online/interviews/stream'};
  }
  function upgrade(req:IncomingMessage,socket:Duplex,head:Buffer){
    try {
      need(engine && !closed && req.url==='/api/online/interviews/stream' && req.method==='GET','FORBIDDEN');verify(req);admit?.();
      const protocols=String(req.headers['sec-websocket-protocol']??'').split(',').map(value=>value.trim());
      need(protocols.length===2 && protocols[0]===INTERVIEW_STREAM_SCHEMA && /^[A-Za-z0-9_-]{32}$/.test(protocols[1]!),'FORBIDDEN');
      const key=digest(protocols[1]!),entry=tickets.get(key);tickets.delete(key);
      need(entry && entry.expires>now() && entry.actor===authenticate(req) && entry.sessionHash===digest(sessionKey(req)),'FORBIDDEN');engine.authorize(entry);
      need(clients.size<32 || clients.has(entry.interviewId),'BUSY');
      wss.handleUpgrade(req,socket,head,ws=>{
        clients.get(entry.interviewId)?.close(4001,'reconnected');clients.set(entry.interviewId,ws);req.socket.setTimeout(0);
        let ready=false,alive=true,lastWindow=now(),frames=0;
        const send=(value:unknown)=>{if(ws.readyState!==1)return;const text=JSON.stringify(value);if(ws.bufferedAmount+Buffer.byteLength(text)>4*1024*1024){ws.close(4002,'slow consumer');return;}ws.send(text);};
        const assert=()=>{admit?.();need(authenticate(req)===entry.actor && digest(sessionKey(req))===entry.sessionHash,'FORBIDDEN');engine.authorize(entry);};
        const off=engine.subscribe(entry,event=>{if(!ready)return;send('cursor' in event?{type:event.kind,event}:event);});
        const heartbeat=setInterval(()=>{try{assert();if(!alive){ws.terminate();return;}alive=false;ws.ping();}catch{ws.close(4003,'session ended');}},15000);heartbeat.unref();
        ws.on('pong',()=>{alive=true;});
        ws.on('message',(bytes,binary)=>{
          try{
            assert();if(now()-lastWindow>=1000){lastWindow=now();frames=0;}need(++frames<=64,'BUSY');
            if(binary){need(ready,'NOT_READY');const block=decodeAudioBlock(Uint8Array.from(bytes).buffer);send({type:'audio.persisted',receipts:[engine.append(entry,block)]});return;}
            const message:unknown=JSON.parse(bytes.toString('utf8'));need(streamObject(message)&&typeof message.type==='string');
            if(['hello','resume'].includes(message.type)){
              need(message.schema===INTERVIEW_STREAM_SCHEMA);ready=true;
              send({type:'state',state:engine.state(entry,Number(message.cursor??0),Number(message.afterSequence??0))});
            }else if(message.type==='live'){need(ready&&typeof message.segmentId==='string');engine.live(entry,message.segmentId,Number(message.headSequence));}
            else if(message.type==='seal'){need(ready&&streamObject(message.seal));send({type:'seal.ack',segmentId:message.seal.segmentId,...engine.seal(entry,message.seal as unknown as InterviewStreamSeal)});}
            else if(message.type==='ping')send({type:'pong'});
            else if(message.type!=='event.ack')throw new InterviewError('INVALID');
          }catch(error){const code=error instanceof InterviewError?error.code:'INTERVIEW_STREAM_MESSAGE_INVALID';send({type:'error',code});if(/FORBIDDEN|CORRUPT|CONFLICT|INVALID/.test(code))ws.close(4004,'invalid stream');}
        });
        const cleanup=()=>{clearInterval(heartbeat);off();if(clients.get(entry.interviewId)===ws)clients.delete(entry.interviewId);};ws.on('close',cleanup);ws.on('error',cleanup);
      });
    }catch{socket.destroy();}
  }
  return {ticket,attach(server:Server){server.on('upgrade',upgrade);},close(){closed=true;tickets.clear();for(const socket of clients.values())socket.close(1001,'server stopping');clients.clear();wss.close();}};
}
