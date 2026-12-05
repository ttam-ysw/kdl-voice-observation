import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createPortProbe } from 'node:net';
import { appRoot } from './files.mjs';
import { localAssets } from './m014-local.mjs';
import { asrConfiguration } from '../config/asr.mjs';
import { preparePilot } from './start-m014-pilot.mjs';
import { openM014Authorization } from '../backend/m014-authorization.mjs';
import { loadM014LanCertificate,createM014IphoneServer } from '../backend/m014-iphone.mjs';

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  let stage='arguments';
  let runtime;
  try{
    const args=process.argv.slice(2),preview=args.length===1&&args[0]==='--preview',confirmed=args.length===1&&args[0]==='--confirm-three-fictional-clips',check=args.length===1&&args[0]==='--check',resume=args.length===1&&args[0]==='--resume-unused-after-format-fix',resumeRemaining=args.length===1&&args[0]==='--resume-remaining-after-decode-fix',continueLastSlot=args.length===1&&args[0]==='--continue-last-slot-after-offline-check';
    if(!preview&&!confirmed&&!check&&!resume&&!resumeRemaining&&!continueLastSlot)throw new Error('M014_IPHONE_EXPLICIT_MODE_REQUIRED');
    stage='configuration';
    const configuration=asrConfiguration(preview?{}:process.env);
    delete process.env.KDL_ASR_API_KEY;delete process.env.KDL_ASR_CLIENT_TOKEN;
    if(!preview&&!configuration.ready)throw new Error(configuration.code);
    stage='certificate-info';
    const certificateInfo=JSON.parse(await readFile(resolve(appRoot,'evidence/m012-iphone-lan/certificate-info.json'),'utf8'));
    stage='certificate-load';
    const certificate=await loadM014LanCertificate(certificateInfo.configPath);
    stage='assets';const assets=await localAssets();
    if(check){
      stage='port';const probe=createPortProbe(socket=>socket.destroy());
      await new Promise((done,reject)=>{probe.once('error',reject);probe.listen(4194,certificate.boundary.address,done);});
      await new Promise(done=>probe.close(done));
      console.log(JSON.stringify({status:'M014_IPHONE_CHECK_OK',paidCalls:0}));
    }else{
    // Bind the exact public port before activating the authorization. An old
    // process or a failed bind cannot consume a recovery marker or reset quota.
    let activeAuthorization=openM014Authorization();
    const authorization={get enabled(){return activeAuthorization.enabled;},get sessionCreatedAfter(){return activeAuthorization.sessionCreatedAfter;},
      remaining:()=>activeAuthorization.remaining(),allow:(...args)=>activeAuthorization.allow(...args)};
    stage='listen';runtime=await createM014IphoneServer({certificate,...assets,configuration,authorization,port:preview?4193:4194});
    stage='authorization';
    const directory=resolve(appRoot,'.m014-private/iphone-pilot-20260909');
    if(confirmed)activeAuthorization=openM014Authorization(preparePilot({confirmed:true,configuration,directory}));
    else if(resume)activeAuthorization=openM014Authorization(resolve(directory,'authorization.json'),{resumeUnused:true});
    else if(resumeRemaining)activeAuthorization=openM014Authorization(resolve(directory,'authorization.json'),{resumeRemaining:true});
    else if(continueLastSlot)activeAuthorization=openM014Authorization(resolve(directory,'authorization.json'),{continueLastSlot:true});
    // The fragment is a short-lived phone capability, not the provider key. It is for this terminal only.
    const effectiveExpiry=new Date(Math.min(Date.parse(runtime.expiresAt),Date.parse(activeAuthorization.expiresAt??runtime.expiresAt))).toISOString();
    console.log(JSON.stringify({status:'M014_IPHONE_READY',url:runtime.pairingUrl,expiresAt:effectiveExpiry,maxCalls:preview?0:3,remainingCalls:activeAuthorization.remaining(),maxDurationMs:25000,paidChannel:confirmed||resume||resumeRemaining||continueLastSlot,unusedBatchRecovery:resume,remainingBatchRecovery:resumeRemaining,lastSlotContinuation:continueLastSlot,audioMode:configuration.transport}));
    }
  }catch(error){if(runtime)await runtime.stop();const codes=['M014_IPHONE_EXPLICIT_MODE_REQUIRED','ASR_DISABLED','CREDENTIALS_NOT_READY','DECODER_NOT_READY','CONFIGURATION_INVALID','M014_PILOT_ALREADY_PREPARED_OR_USED','CERTIFICATE_INVALID','CERTIFICATE_CONFIG_INVALID','AUTHORIZATION_INVALID','AUTHORIZATION_HAS_DISPATCHES'];const systemCodes=['ENOENT','EACCES','EPERM','EADDRINUSE','EADDRNOTAVAIL','EEXIST'];console.error(JSON.stringify({status:'M014_IPHONE_NOT_STARTED',stage,code:codes.includes(error.message)?error.message:systemCodes.includes(error.code)?error.code:'CHECK_FAILED'}));process.exitCode=1;}
}
