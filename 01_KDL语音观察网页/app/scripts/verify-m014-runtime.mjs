import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot, frontendRoot, hash, validateManifest } from './files.mjs';
import { localAssets } from './m014-local.mjs';

const origin='http://127.0.0.1:4192',out=resolve(appRoot,'evidence/m014-local');
const report={checkedAt:new Date().toISOString(),checks:[],errors:[]};
const check=(name,passed)=>{report.checks.push({name,passed:!!passed});if(!passed)throw new Error(name);};
try{
  const {manifest,assets}=await localAssets();report.build=manifest.sha256;report.assetCount=assets.size;
  for(const [path,asset]of assets){
    const name=path.slice(1),sourceName=name==='index.html'?'local-transcription.html':name;
    const source=resolve(/^(?:data|recording|transcription)\//.test(sourceName)?appRoot:frontendRoot,sourceName);
    if(hash(await readFile(source))!==hash(asset.bytes))throw new Error('REAL_SOURCE_BUILD_MISMATCH');
    if(/KDL_ASR_API_KEY|KDL_ASR_CLIENT_TOKEN|https:\/\/dashscope|Bearer\s+sk-/.test(asset.bytes.toString('utf8')))throw new Error('PRIVATE_CONFIGURATION_IN_STATIC_ASSET');
    const response=await fetch(origin+path,{redirect:'error',signal:AbortSignal.timeout(5000)});
    if(response.status!==200||hash(Buffer.from(await response.arrayBuffer()))!==hash(asset.bytes)||response.headers.get('x-kdl-build-sha256')!==manifest.sha256)throw new Error('RUNTIME_BUILD_MISMATCH');
  }
  check('every served real asset matches its source, manifest and runtime bytes',true);
  check('static assets contain no service credential configuration or direct provider endpoint',true);
  const root=await fetch(origin+'/');
  check('root serves the actual real entry with no-store and microphone policy',hash(Buffer.from(await root.arrayBuffer()))===hash(assets.get('/local-transcription.html').bytes)&&root.headers.get('cache-control')==='no-store'&&root.headers.get('permissions-policy').includes('microphone=(self)'));
  const status=await fetch(origin+'/api/m014/connect',{method:'POST',headers:{origin,'sec-fetch-site':'same-origin','x-kdl-request':'1','content-type':'application/json'},body:JSON.stringify({sessionId:'runtime-readiness-only',createdAt:new Date().toISOString()})});
  const connected=await status.json();check('review runtime has paid recognition disabled',connected.ready===false&&connected.code==='ASR_DISABLED');
  report.acceptedArtifacts=[];
  for(const [folder,expected]of [
    ['dist-m014','09c63a56dee3800d64ac9ef11a5fc81d2bc8c04ac793e62ecf28fc940e2b7a86'],
    ['dist-local','711b2857c4b2c969bf7967fe807dafb453202336bd13a1ad9aa3651a2907ca56'],
    ['revisions/m012-ui-accepted/dist','4df80122c5b89723e9af54f4437ab6c8ecd7f50f00aa5051ea06338f888b50f4']]){
    const dir=resolve(appRoot,folder),saved=validateManifest(JSON.parse(await readFile(resolve(dir,'build-manifest.json'),'utf8')));
    if(saved.sha256!==expected)throw new Error('ACCEPTED_ARTIFACT_MANIFEST_CHANGED');
    for(const [name,sha]of Object.entries(saved.files))if(hash(await readFile(resolve(dir,name)))!==sha)throw new Error('ACCEPTED_ARTIFACT_BYTES_CHANGED');
    report.acceptedArtifacts.push({folder,sha256:expected,count:Object.keys(saved.files).length});
  }
  check('accepted M014 Demo and M012 artifacts retain all original bytes',true);
}catch(error){report.errors.push(error.message);}
report.passed=!report.errors.length&&report.checks.every(c=>c.passed);await mkdir(out,{recursive:true});await writeFile(resolve(out,'runtime-results.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));if(!report.passed)process.exitCode=1;
