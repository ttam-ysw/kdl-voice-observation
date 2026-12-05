import {mkdirSync,writeFileSync,readFileSync,readdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {fail,ticketPattern} from './asr/contract.mjs';
import {assertUnmanagedLegacyWriteDirectory} from './legacy-write-admission.mjs';
// Fixed shared batch: both phone gateways compete for exclusive numbered slots.
// Reserve 0.10 CNY per attempt, including local failure/unknown outcomes; no refunds.
/** @param {string} directory @param {{now?: () => number}} options */
export function openM020Authorization(directory,{now=()=>Date.now()}={}){
 assertUnmanagedLegacyWriteDirectory(directory);
 mkdirSync(directory,{recursive:true});
 const path=resolve(directory,'authorization.json');
 const expected={version:'m020-200-20-v1',maxCalls:200,maxCostCny:20,reservePerCallCny:0.1,maxDurationMs:25000,scope:'new-fictional-session-only',userAuthorization:'继续测试，我现在批准可以进行200条语音转录测试，测试金额上限为20元。'};
 try{writeFileSync(path,JSON.stringify(expected),{flag:'wx'});}catch(e){if(/** @type {NodeJS.ErrnoException} */(e).code!=='EEXIST')throw e;}
 if(JSON.stringify(JSON.parse(readFileSync(path,'utf8')))!==JSON.stringify(expected))throw Error('AUTHORIZATION_INVALID');
 const folder=resolve(directory,'dispatch');mkdirSync(folder,{recursive:true});
 /** @type {Map<string, string>} */
 const live=new Map();
 function marks(){const names=readdirSync(folder).sort((a,b)=>parseInt(a)-parseInt(b));if(names.length>200||names.some((n,i)=>n!==String(i+1)+'.json'))throw Error('AUTHORIZATION_INVALID');return names.map(n=>{const m=/** @type {import('./types/persistent-state.ts').DispatchMark} */(JSON.parse(readFileSync(resolve(folder,n),'utf8')));if(!ticketPattern.test(m.ticket)||!/^[a-f0-9]{64}$/.test(m.sourceSha256)||!Number.isFinite(m.durationMs)||m.durationMs<800||m.durationMs>25000)throw Error('AUTHORIZATION_INVALID');return m;});}
 marks();
 return {enabled:true,remaining:()=>200-marks().length,
 /** @param {string} ticket @param {import('./types/asr-contract.ts').AsrMetadata} metadata */
 allow(ticket,metadata){
 assertUnmanagedLegacyWriteDirectory(directory);
 if(!ticketPattern.test(ticket)||!/^[a-f0-9]{64}$/.test(metadata.sourceSha256)||!Number.isFinite(metadata.durationMs)||metadata.durationMs<800||metadata.durationMs>25000)fail('INVALID_REQUEST');
 const identity=JSON.stringify(metadata);if(live.has(ticket)){if(live.get(ticket)!==identity)fail('IDENTITY_CONFLICT');return;}
 for(;;){const used=marks();if(used.some(m=>m.ticket===ticket))fail('IDENTITY_CONFLICT');if(used.length>=200)fail('ASR_DISABLED');
 try{writeFileSync(resolve(folder,String(used.length+1)+'.json'),JSON.stringify({ticket,sourceSha256:metadata.sourceSha256,durationMs:metadata.durationMs,reservedAt:new Date(now()).toISOString(),reservedCny:0.1}),{flag:'wx'});live.set(ticket,identity);return;}catch(e){if(/** @type {NodeJS.ErrnoException} */(e).code!=='EEXIST')throw e;}}
 }};
}
