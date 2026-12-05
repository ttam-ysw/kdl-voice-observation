import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createConnection } from 'node:net';
const definition=JSON.parse(await readFile(process.argv[2],'utf8'));
const bytes=await readFile(definition.entryPath);
if(createHash('sha256').update(bytes).digest('hex')!==definition.expectedEntrySha256)throw Error('MANAGED_PROGRAM_ENTRY_CHANGED');
const socket=createConnection(definition.pipeName);
await new Promise((resolve,reject)=>{socket.once('connect',resolve);socket.once('error',reject);});
const module=await import(pathToFileURL(definition.entryPath).href);
if(typeof module.startManagedExternalProgram!=='function')throw Error('MANAGED_PROGRAM_ENTRY_INVALID');
const runtime=await module.startManagedExternalProgram(Object.freeze({participantId:definition.participantId,resourcePaths:Object.freeze(definition.resourcePaths),payload:definition.payload}));
if(!runtime||typeof runtime.stop!=='function')throw Error('MANAGED_PROGRAM_STOP_REQUIRED');
socket.write(JSON.stringify({event:'ready',nonce:definition.nonce})+'\n');
let pending='',stopping=false;
socket.on('data',data=>{
  pending+=data.toString();
  for(;;){const split=pending.indexOf('\n');if(split<0)break;const line=pending.slice(0,split);pending=pending.slice(split+1);
    if(line==='drain'&&!stopping){stopping=true;void Promise.resolve().then(()=>runtime.stop()).then(()=>{socket.end();}).catch(()=>{process.exitCode=1;socket.destroy();});}
  }
});
// Losing the supervisor never authorizes another task or a successful stop.
socket.on('error',()=>{process.exitCode=1;});
