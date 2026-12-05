import { readFileSync, readdirSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkBackendTypes } from './check-backend-types.mjs';
import { verifyCollectionBackend } from './verify-collection-backend.mjs';
import { rehearsalCertificate } from './m023-certificate.mjs';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const compatibilityTests = ['tests/online-store-type-migration.test.mjs',
  'tests/shared-store-type-migration.test.mjs', 'tests/asr-contract-type-compatibility.test.mjs',
  'tests/interview-store-type-migration.test.mjs', 'tests/asr-jobs-type-compatibility.test.mjs',
  'tests/asr-provider-type-compatibility.test.mjs', 'tests/asr-http-type-compatibility.test.mjs'];
const runtimeTests = ['tests/backend.test.mjs',
  ...['android-duration','audio','boundaries','credential-format','http','jobs','mime','mp4-seek','provider','timestamps'].map(x=>'tests/m013/'+x+'.test.mjs'),
  ...['doubao-provider','hotwords','evaluation'].map(x=>'tests/m022/'+x+'.test.mjs'),
  'tests/m021-multi-session-asr.test.mjs', 'tests/m021-asr-progress.test.mjs',
  'tests/m025/scheduler.test.mjs', 'tests/m025/split-scheduler.test.mjs',
  'tests/m028-interview-https.test.mjs', 'tests/m028-interview-document.test.mjs',
  'tests/m028-interview-recorder.test.mjs', 'tests/m028-evidence-schema.test.mjs'];
const previousBaselines = [
  ['KDL_SHARED_PRE_TYPES_SOURCE','dfc4089b5751eb69cec173e4cb1d5328b6faba74556e154416e827c9ade35fad'],
  ['KDL_ASR_PRE_TYPES_SOURCE','34f64a4c73fcdbf37ffdf98594b950dd0373248f126611f56778ab55e3acfb5a'],
  ['KDL_ONLINE_PRE_TYPES_SOURCE','94177679fa46734b0a22211cb0cb9d59244dae5fd847914320a581cf292daadb']];
const newBaselines = [
  ['KDL_INTERVIEW_PRE_TYPES_SOURCE','bf14f0945310042c9ca56030667180008b852d4b52cbe95b9529aa4871295409'],
  ['KDL_ASR_HTTP_PRE_TYPES_SOURCE','aad19277577c83b4acc7cfa558c3c5dda5215431fbe984db8b7fe188a10cdbd5'],
  ['KDL_ASR_JOBS_PRE_TYPES_SOURCE','fd5616e6fe49c2b51b7b7c3217fd0d82d56e7601edde385269ded555569575a7'],
  ['KDL_ASR_GATE_PRE_TYPES_SOURCE','7ceb415dc5e4dcebd12f6c1e0222e84ddaadf4cba54e07f76a67894615b1fbd9'],
  ['KDL_ASR_PROGRESS_PRE_TYPES_SOURCE','85849f20793b07768bfbc3d651c054c9585c0f1dd2934de1bdd2cdb9302f0728']];
const dependencyBaselines = [
  'c804f542e0c69e21cda82d6ad52a1c4c45748705fb301c1b31902da9848fbcb1',
  'd636d87115620de2e988c666dcc805b16b7355f2850228aba089c4983a128b5b',
  '0de4e9cae3bd2e7f8063e4a9b8e7050cfd1c9ecd8b07b1253b7ba1ad983cf777',
  'b55b7a347504c8c3893d4866be4f3db46147b769c890cbfd9e0caebb56481300',
  '3e85d67effe9b97e981ca12db9d942950bce5df5b3e30908b53bc02b1a25e567'];
const fail = code => { throw Object.assign(Error(code),{code}); };
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const name = path => relative(app,path).replaceAll('\\','/');
const sources = path => readdirSync(path,{withFileTypes:true}).flatMap(e=>e.isDirectory()?sources(join(path,e.name)):[join(path,e.name)]);
function inputGraph(entries) {
  const seen=new Set();
  function visit(path) {
    path=resolve(app,path);if(seen.has(path)||!existsSync(path)||relative(app,path).startsWith('..')) return;
    seen.add(path);if(!/\.[cm]?[jt]s$/.test(path)) return;
    for(const m of readFileSync(path,'utf8').matchAll(/(?:from\s*|import\s*\(\s*|import\s*)['"]([.][^'"]+)['"]/g)) {
      const target=resolve(dirname(path),m[1]);
      const found=[target,target+'.ts',target+'.js',join(target,'index.ts')].find(existsSync);
      if(found) visit(found);
    }
  }
  entries.forEach(visit);return [...seen].map(name).sort();
}
export async function verifyInterviewAsrTypes() {
  const directory=process.env.KDL_ASR_SERVICES_PRE_TYPES_DIR;
  if(!directory) fail('PRE_TYPES_SNAPSHOT_BLOBS_REQUIRED');
  for(const [key,expected] of newBaselines) process.env[key]??=join(directory,expected+'.bin');
  const baselines=[...previousBaselines,...newBaselines].map(([key,expected])=>({key,path:process.env[key],sha256:expected}));
  baselines.push(...dependencyBaselines.map(sha256=>({key:'dependency-source',path:join(directory,sha256+'.bin'),sha256})));
  for(const b of baselines) if(!b.path||hash(b.path)!==b.sha256) fail('IMMUTABLE_BASELINE_REQUIRED_'+b.key);
  const tools=['KDL_ASR_FFMPEG','KDL_ASR_FFPROBE'].map(key=>({key,path:process.env[key]}));
  for(const tool of tools) {
    if(!tool.path) fail('DECODER_EXECUTABLE_REQUIRED_'+tool.key);
    const run=spawnSync(tool.path,['-version'],{windowsHide:true,encoding:'utf8',timeout:10000});
    if(run.status!==0) fail('DECODER_EXECUTABLE_NOT_READY_'+tool.key);
    tool.sha256=hash(tool.path);tool.version=run.stdout.split(/\r?\n/)[0];
  }
  await rehearsalCertificate();
  const startedAt=new Date().toISOString();
  const output=join(app,'evidence','interview-asr-types-'+startedAt.replace(/[:.]/g,'-'));mkdirSync(output);
  const types=checkBackendTypes();
  // Follow actual backend/test imports. Concurrent, unrelated Vue component
  // edits do not invalidate an already tested backend; its real DTO consumers
  // and the collection verifier's selected dependencies still must stay fixed.
  const inputs=inputGraph([...types.inputs.map(x=>x.path),...compatibilityTests,...runtimeTests,
    'scripts/verify-interview-asr-types.mjs','scripts/verify-collection-backend.mjs',
    'scripts/m023-certificate.mjs','config/asr-hotwords.kdl.json',
    'docs/collection-backend-contract-v1.md','docs/collection-backend-payloads-v1.md']);
  const before=inputs.map(path=>({path,sha256:hash(join(app,path))}));
  writeFileSync(join(output,'backend-types.json'),JSON.stringify(types,null,2)+'\n');
  const run=(args,label)=>{
    const result=spawnSync(process.execPath,args,{cwd:app,env:process.env,encoding:'utf8',windowsHide:true,timeout:240000,maxBuffer:12*1024*1024});
    writeFileSync(join(output,label+'.stdout.txt'),result.stdout??'');writeFileSync(join(output,label+'.stderr.txt'),result.stderr??'');
    const count=n=>Number((result.stdout??'').match(new RegExp('# '+n+' ([0-9]+)'))?.[1]??0);
    return {exitCode:result.status,errorCode:result.error?.code??null,counts:{tests:count('tests'),passed:count('pass'),failed:count('fail'),skipped:count('skipped')}};
  };
  const compatibility=run(['--test','--test-concurrency=1','--test-reporter=tap',...compatibilityTests],'compatibility');
  const asrRuntime=run(['--test','--test-concurrency=1','--test-reporter=tap',...runtimeTests],'asr-runtime');
  const collection=verifyCollectionBackend();
  // Frontend evidence gets its own shorter interval and inventory. Include
  // added/deleted files, not only changes to files that existed at the start.
  const frontendPaths=()=>inputGraph(['scripts/check-frontend-stack.mjs','tsconfig.pilot.json','vite.pilot.config.mjs',
    'package.json','package-lock.json',...sources(join(app,'frontend-pilot/src'))]);
  const frontendInputs=frontendPaths().map(path=>({path,sha256:hash(join(app,path))}));
  const frontendStartedAt=new Date().toISOString();
  const frontend=run(['scripts/check-frontend-stack.mjs','--require-pilot'],'frontend');
  const frontendAfter=frontendPaths();
  const frontendChanges=[...new Set([...frontendInputs.filter(x=>!existsSync(join(app,x.path))||hash(join(app,x.path))!==x.sha256).map(x=>x.path),
    ...frontendAfter.filter(path=>!frontendInputs.some(x=>x.path===path))])];
  const changedDuringRun=before.filter(x=>hash(join(app,x.path))!==x.sha256).map(x=>x.path);
  const collectionChanges=collection.report.dependencies.filter(x=>hash(join(app,x.path))!==x.sha256).map(x=>x.path);
  const baselineChanges=baselines.filter(b=>hash(b.path)!==b.sha256).map(b=>b.key);
  const good=r=>r.exitCode===0&&r.counts.tests>0&&r.counts.failed===0&&r.counts.skipped===0;
  const backendPassed=good(compatibility)&&good(asrRuntime)&&collection.report.passed&&collection.report.counts.skipped===0
    &&!changedDuringRun.length&&!collectionChanges.length&&!baselineChanges.length;
  const report={schema:'kdl.collection.interview-asr-types.verification.v1',startedAt,finishedAt:new Date().toISOString(),nodeVersion:process.versions.node,
    backendPassed,passed:backendPassed&&frontend.exitCode===0&&!frontendChanges.length,
    types:{status:types.status,strict:types.strict,checkJs:types.checkJs,noEmit:types.noEmit,checkedJavaScript:types.checkedJavaScript,checkedTypeScript:types.checkedTypeScript},
    compatibility,asrRuntime,collection:{passed:collection.report.passed,counts:collection.report.counts,evidenceDirectory:collection.evidenceDirectory},
    frontend:{exitCode:frontend.exitCode,errorCode:frontend.errorCode,checks:['strict Vue types','Vite build'],
      startedAt:frontendStartedAt,inputs:frontendInputs,changedDuringRun:frontendChanges},
    baselineHashes:baselines.map(({key,sha256})=>({key,sha256})),decoderTools:tools.map(({key,sha256,version})=>({key,sha256,version})),
    inputs:before,changedDuringRun,collectionChanges,baselineChanges,
    limitations:['Only selected typed modules and static import dependencies are fingerprinted; this is not a full production snapshot.',
      'Persisted JSON retains existing schema/trust boundaries; no real history was read or migrated.',
      'Audio is locally synthesized and decoded; provider HTTP requests use simulated loopback upstreams only.',
      'Main collection HTTPS gateway, voiceprint/cloud integration, other stores and Python analysis are not fully type-checked.',
      'No real microphone, device, paid provider, service restart, production deployment or user acceptance.']};
  writeFileSync(join(output,'report.json'),JSON.stringify(report,null,2)+'\n');
  return {report,evidenceDirectory:output};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {
    if(process.argv.length!==2) fail('UNKNOWN_ARGUMENT');
    const {report,evidenceDirectory}=await verifyInterviewAsrTypes();
    console.log(JSON.stringify({passed:report.passed,backendPassed:report.backendPassed,compatibility:report.compatibility,asrRuntime:report.asrRuntime,
      collection:report.collection,frontend:{exitCode:report.frontend.exitCode,changedDuringRun:report.frontend.changedDuringRun},
      changedDuringRun:report.changedDuringRun,collectionChanges:report.collectionChanges,evidenceDirectory}));
    if(!report.passed) process.exitCode=1;
  } catch(error) {console.error(JSON.stringify({passed:false,code:error.code??'INTERVIEW_ASR_TYPES_ERROR',message:error.message}));process.exitCode=1;}
}
