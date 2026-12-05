// Run manually only after authorizing the specific M014 pilot described in docs.
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appRoot } from './files.mjs';
import { localAssets } from './m014-local.mjs';
import { asrConfiguration } from '../config/asr.mjs';
import { openM014Authorization } from '../backend/m014-authorization.mjs';
import { createM014Server } from '../backend/m014-server.mjs';

export function preparePilot({ confirmed, configuration, directory, now = Date.now() }) {
  if (confirmed !== true) throw new Error('M014_PILOT_EXPLICIT_CONFIRMATION_REQUIRED');
  if (!configuration.ready) throw new Error(configuration.code ?? 'LOCAL_CONFIGURATION_REQUIRED');
  const path = resolve(directory,'authorization.json');
  if (existsSync(path) || existsSync(resolve(directory,'started.json'))) throw new Error('M014_PILOT_ALREADY_PREPARED_OR_USED');
  mkdirSync(directory,{recursive:true});
  const manifest = { version:'kdl.m014.authorization.v1', authorized:true, scope:'new-fictional-session-only',
    maxCalls:3, maxDurationMs:25000, maxCostCny:.1, totalBudgetCny:20,
    expiresAt:new Date(now+60*60*1000).toISOString(),
    testPhrases:['黄三第一次没有接到球。','不是黄三失误，是蓝三没有接稳。','黄三没有传球，不对，是蓝三没有传球。'],
    provider:'Aliyun Beijing qwen-audio-3.0-asr-flash', unitPriceCnyPerSecond:.00022,
    expectedMaxCny:.0165, account:'user previously configured M013 account' };
  writeFileSync(path,JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});return path;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    const configuration=asrConfiguration(process.env);
    delete process.env.KDL_ASR_API_KEY;
    delete process.env.KDL_ASR_CLIENT_TOKEN;
    const assets=await localAssets();
    const path=preparePilot({confirmed:process.argv.includes('--confirm-three-fictional-clips'),configuration,
      directory:resolve(appRoot,'.m014-private/pilot-20260909')});
    const runtime=createM014Server({port:4191,...assets,configuration,authorization:openM014Authorization(path)});
    await new Promise((resolve,reject)=>{runtime.server.once('error',reject);runtime.server.listen(4191,'127.0.0.1',resolve);});
    console.log(JSON.stringify({status:'M014_PILOT_READY',url:'http://127.0.0.1:4191/',maxCalls:3,maxDurationMs:25000}));
  }catch(error){console.error(['M014_PILOT_EXPLICIT_CONFIRMATION_REQUIRED','M014_PILOT_ALREADY_PREPARED_OR_USED','ASR_DISABLED','CREDENTIALS_NOT_READY','DECODER_NOT_READY','CONFIGURATION_INVALID'].includes(error.message)?error.message:'M014_PILOT_NOT_STARTED');process.exitCode=1;}
}
