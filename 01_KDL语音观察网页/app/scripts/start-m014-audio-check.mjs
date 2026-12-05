import { readFile, mkdir, writeFile, stat } from 'node:fs/promises';
import { resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appRoot, ensureNoLinks } from './files.mjs';
import { localAssets } from './m014-local.mjs';
import { loadM014LanCertificate, createM014IphoneServer } from '../backend/m014-iphone.mjs';
import { asrConfiguration } from '../config/asr.mjs';
import { createAudioDiagnostics } from '../backend/asr/audio-diagnostics.mjs';

export async function diagnosticAssets(){
  const product=await localAssets(),assets=new Map(product.assets);
  for(const [extension,type] of [['html','text/html'],['js','text/javascript'],['css','text/css']]){
    const path=resolve(appRoot,`diagnostics/m014-audio-check.${extension}`);await ensureNoLinks(appRoot,path);
    assets.set(`/m014-audio-check.${extension}`,{bytes:await readFile(path),type:type+'; charset=utf-8'});
  }
  return {...product,assets};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  let runtime;
  try{
    if(process.argv.slice(2).join(' ')!=='--offline-only')throw Error('OFFLINE_MODE_REQUIRED');
    const ffmpeg=process.env.KDL_ASR_FFMPEG,ffprobe=process.env.KDL_ASR_FFPROBE;
    delete process.env.KDL_ASR_API_KEY;delete process.env.KDL_ASR_CLIENT_TOKEN;
    for(const file of [ffmpeg,ffprobe])if(typeof file!=='string'||!isAbsolute(file)||!(await stat(file)).isFile())throw Error('DECODER_NOT_READY');
    const info=JSON.parse(await readFile(resolve(appRoot,'evidence/m012-iphone-lan/certificate-info.json'),'utf8'));
    const certificate=await loadM014LanCertificate(info.configPath),directory=resolve(appRoot,'evidence/m014-iphone-decode');
    await ensureNoLinks(appRoot,directory,{allowMissing:true});await mkdir(directory,{recursive:true});
    const reports=[];
    const diagnostics=createAudioDiagnostics({ffmpeg,ffprobe,onReport:async report=>{reports.push(report);await writeFile(resolve(directory,`local-check-${Date.now()}.json`),JSON.stringify(report,null,2)+'\n',{flag:'wx'});}});
    runtime=await createM014IphoneServer({certificate,...await diagnosticAssets(),configuration:asrConfiguration({}),diagnostics,port:4194});
    const url=runtime.pairingUrl.replace('/#pair=','/m014-audio-check.html#pair=');
    console.log(JSON.stringify({status:'M014_OFFLINE_AUDIO_CHECK_READY',url,pid:process.pid,cloudCalls:0,expiresAt:runtime.expiresAt}));
  }catch(error){if(runtime)await runtime.stop();console.error(JSON.stringify({status:'M014_OFFLINE_AUDIO_CHECK_NOT_STARTED',code:['OFFLINE_MODE_REQUIRED','DECODER_NOT_READY'].includes(error.message)?error.message:['EADDRINUSE','EPERM','EACCES','ENOENT'].includes(error.code)?error.code:'CHECK_FAILED'}));process.exitCode=1;}
}
