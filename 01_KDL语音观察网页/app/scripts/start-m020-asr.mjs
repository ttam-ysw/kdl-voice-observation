import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {appRoot} from './files.mjs';
import {m020LocalAssets} from './m020-local.mjs';
import {asrConfiguration} from '../config/asr.mjs';
import {openM020Authorization} from '../backend/m020-authorization.mjs';
import {loadM014LanCertificate,createM014IphoneServer} from '../backend/m014-iphone.mjs';
const runtimes=[];
try{
 if(process.argv.slice(2).some(a=>a!=='--check'))throw Error('INVALID_ARGUMENT');
 const configuration=asrConfiguration(process.env);delete process.env.KDL_ASR_API_KEY;delete process.env.KDL_ASR_CLIENT_TOKEN;
 if(!configuration.ready)throw Error(configuration.code);
 const info=JSON.parse(await readFile(resolve(appRoot,'evidence/m012-iphone-lan/certificate-info.json'),'utf8'));
 const certificate=await loadM014LanCertificate(info.configPath),assets=await m020LocalAssets();
 if(process.argv.includes('--check'))console.log(JSON.stringify({status:'M020_ASR_CONFIG_READY',sha256:assets.manifest.sha256,paidCalls:0}));
 else{
 let active=null;const authorization={get enabled(){return !!active;},remaining:()=>active?.remaining()??0,allow:(...args)=>{if(!active)throw Error('ASR_DISABLED');return active.allow(...args);}};
 for(const port of [4207,4208])runtimes.push(await createM014IphoneServer({certificate,...assets,configuration,authorization,port}));
 active=openM020Authorization(resolve(appRoot,'.m014-private/m020-200-20-20260911'));
 console.log(JSON.stringify({status:'M020_ASR_READY',android:runtimes[0].pairingUrl,iphone:runtimes[1].pairingUrl,expiresAt:runtimes[0].expiresAt,remainingCalls:active.remaining(),maxCalls:200,maxCostCny:20,sha256:assets.manifest.sha256}));
 }
}catch(e){for(const r of runtimes)await r.stop();console.error(JSON.stringify({status:'M020_ASR_NOT_STARTED',code:['ASR_DISABLED','CREDENTIALS_NOT_READY','DECODER_NOT_READY','AUTHORIZATION_INVALID','CERTIFICATE_INVALID'].includes(e.message)?e.message:e.code==='EADDRINUSE'?'EADDRINUSE':'CHECK_FAILED'}));process.exitCode=1;}
