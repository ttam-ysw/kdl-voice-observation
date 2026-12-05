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
  'tests/asr-provider-type-compatibility.test.mjs', 'tests/asr-http-type-compatibility.test.mjs',
  'tests/gateway-type-compatibility.test.mjs','tests/persistent-state-type-compatibility.test.mjs',
  'tests/evidence-budget-type-migration.test.mjs','tests/guidance-store-type-migration.test.mjs',
  'tests/deployment-transport-type-compatibility.test.mjs','tests/deployment-entry-type-compatibility.test.mjs',
  'tests/classification-runtime-type-compatibility.test.mjs','tests/classification-provider-type-compatibility.test.mjs'];
const runtimeTests = ['tests/backend.test.mjs',
  ...['android-duration','audio','boundaries','credential-format','http','jobs','mime','mp4-seek','provider','timestamps'].map(x=>'tests/m013/'+x+'.test.mjs'),
  ...['doubao-provider','hotwords','evaluation'].map(x=>'tests/m022/'+x+'.test.mjs'),
  'tests/m021-multi-session-asr.test.mjs', 'tests/m021-asr-progress.test.mjs',
  'tests/m025/scheduler.test.mjs', 'tests/m025/split-scheduler.test.mjs',
  'tests/m028-interview-https.test.mjs', 'tests/m028-interview-document.test.mjs',
  'tests/m028-interview-recorder.test.mjs', 'tests/m028-evidence-schema.test.mjs',
  'tests/m028-evidence-api.test.mjs','tests/m028-evidence-store.test.mjs','tests/m028-existing-budget.test.mjs',
  'tests/m028-classroom-guidance.test.mjs','tests/m028-stage-guidance.test.mjs','tests/m028-guidance-store.test.mjs',
  'tests/m021-unlimited-authorization.test.mjs','tests/m024/authorization.test.mjs','tests/m027-service-authorization.test.mjs',
  'tests/m025/team.test.mjs','tests/m027/fusion-gateway.test.mjs',
  'tests/m014-unused-recovery.test.mjs','tests/m014-remaining-recovery.test.mjs',
  'tests/m023/deployment-config.test.mjs','tests/m023/https-boundary.test.mjs','tests/m024/https-restart.test.mjs',
  'tests/m028-classification-runtime.test.mjs','tests/m028-secret-files.test.mjs','tests/m028-evidence-provider.test.mjs',
  'tests/m028-deepseek-advisor.test.mjs','tests/m028-provider-response.test.mjs','tests/m028-derived-contract.test.mjs'];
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
export async function verifyDeploymentProviderTypes() {
  const directory=process.env.KDL_ASR_SERVICES_PRE_TYPES_DIR;
  if(!directory) fail('PRE_TYPES_SNAPSHOT_BLOBS_REQUIRED');
  for(const [key,expected] of newBaselines) process.env[key]??=join(directory,expected+'.bin');
  const baselines=[...previousBaselines,...newBaselines].map(([key,expected])=>({key,path:process.env[key],sha256:expected}));
  baselines.push(...dependencyBaselines.map(sha256=>({key:'dependency-source',path:join(directory,sha256+'.bin'),sha256})));
  for(const b of baselines) if(!b.path||hash(b.path)!==b.sha256) fail('IMMUTABLE_BASELINE_REQUIRED_'+b.key);
  const gatewayDirectory=process.env.KDL_GATEWAY_PRE_TYPES_DIRECTORY;
  if(!gatewayDirectory) fail('GATEWAY_PRE_TYPES_BLOBS_REQUIRED');
  process.env.KDL_PERSISTENT_PRE_TYPES_DIRECTORY??=gatewayDirectory;
  const currentBaselines=[["KDL_EVIDENCE_PRE_TYPES_SOURCE","f816644acffd94f8f96190beffcd8a15dc7bd78f5f8c3ac994fa019fa493b5a9"],["KDL_EVIDENCE_API_PRE_TYPES_SOURCE","2e4b5bc1471400be6688ef3aadf02af555690681ff8767362a9c7e0bbbd7a6eb"],["KDL_BUDGET_PRE_TYPES_SOURCE","922732b30874022e7600d02028c8dc8ef991038b48a63f708b65a34848ee37d0"],["KDL_GUIDANCE_PRE_TYPES_SOURCE","4e999284fec03c194c87146f8560175fa2b72245c57401544fdda56f46902952"],["gateway-source","361e971fdfe08400a4fbbeef33f30a52963ad1b8edabd60d67074a67158a45b6"],["gateway-source","6f9568933472955bf421dbdb2118c4a36df5b65b6a3600d112de84ab9b978fe8"],["gateway-source","9eb9cfc5cca5b276ded90e4dcdee6ea90873f48aeed8ce440c5b32704a2e2713"],["gateway-source","d9de12fde2283b58b3b22a2f606b5498bb23be68f3b2880e12be372c381643f3"],["persistent-source","af962e513c99e952428776002b69455474accdae4b1f16889bae9745241a295a"],["persistent-source","389fbc320025891663f5a27c10233cb066c06839a73936f891c9bf4a473c2ade"],["persistent-source","6997c43c61de381a609edcd873394eb80cac785484a439217ba08e4d2589a7f5"],["persistent-source","e5a16119434988a84c03ba292d240a1e900d5bd6cf1070e71865606c54dc837a"],["persistent-source","ffd3991f09a7b2c019744c6f8e6c5b0648cc83acec1749c45e854b43d4aee1ab"],["persistent-source","a454b5f4701c2878a4ffb782cb8213798c92888ee8f4bd1da3a9c6afcd0e2814"],["persistent-source","618aa3af87e4902f7ef73ab5ec3b07bdc50ba50102b4b95acbb85cab43620650"],["guidance-source","59af35ac545bf078d74b118bebd29153a1e673a313ff707cd599c67314d16de6"],["guidance-source","f70db2a0ecdf638cef0d09750c8f6b4e852ed424eef72d8416fda3eb596c983d"],["guidance-source","439101d49a994df69619fbcc85e45ebad14fe917e50e974eccd31d2a1558cba9"],["guidance-source","8ee6324a82ee9acf9097d26c418353cc9cfdd371afe0b71955039c8b84df0614"],["guidance-source","1240b9065194a90b5db568e4854fd4b08e3403b071528f7a53d37c01572d9fae"],["guidance-source","0fde9888053b10695424589d84467b3d39d73c26908db4ddf772ffa9bed78070"]];
  for(const [key,sha256] of currentBaselines) {
    if(key.startsWith('KDL_')) process.env[key]??=join(gatewayDirectory,sha256+'.bin');
    baselines.push({key,path:key.startsWith('KDL_')?process.env[key]:join(gatewayDirectory,sha256+'.bin'),sha256});
  }
  for(const b of baselines) if(!b.path||hash(b.path)!==b.sha256) fail('IMMUTABLE_BASELINE_REQUIRED_'+b.key);
  const deploymentDirectory=process.env.KDL_DEPLOYMENT_PRE_TYPES_DIRECTORY;
  if(!deploymentDirectory) fail('DEPLOYMENT_PRE_TYPES_BLOBS_REQUIRED');
  const deploymentBaselines=[
    {
      "path": "backend/deployment-server.mjs",
      "sha256": "a7e652b5bbc0cf48bbdd2baf266b4db4221aa0516adb7fe8640a90d713fcd122"
    },
    {
      "path": "backend/m014-iphone.mjs",
      "sha256": "d7f00394ddf314e96b93b63d513792ffc8b0a99519216299f499dfe881e77ea7"
    },
    {
      "path": "scripts/serve-iphone-lan.mjs",
      "sha256": "b4c0825dbcf78e7b1ae9e50a96deacfd0642e3d6604083de8f7ee3a93c933128"
    },
    {
      "path": "scripts/build-m011-local.mjs",
      "sha256": "ea782e9864157dc67818de7f697f4cb89b3872b396a784fe88859eba4b9f74b4"
    },
    {
      "path": "scripts/serve.mjs",
      "sha256": "8276312ea02d2570608778c2d59919dc586903827f69f0aeb08884b20ac0c894"
    },
    {
      "path": "config/development.mjs",
      "sha256": "2dfa6a1b4c0046f371711a5235e39eba1abda6c10ace87c83af2b1142e56eb05"
    },
    {
      "path": "scripts/files.mjs",
      "sha256": "1107fb3609a3a9fb0daca45d2b57fcda50f315d1c92573cb124dfb9d5180436d"
    },
    {
      "path": "config/deployment.mjs",
      "sha256": "9c0a6606e9ecdb009e459657d49735875e34b4e9ab351e12365a99226334718b"
    },
    {
      "path": "scripts/start-m023-deployment.mjs",
      "sha256": "900a924b80013d7b1db05b30e6e7dfa217ed4d179d5548334897b21eebaf85bd"
    },
    {
      "path": "scripts/start-m024-production.mjs",
      "sha256": "7651ac3361dc1eba1d66c903906b3eb097e5d85c12de0ae4a4163129ddc477b0"
    },
    {
      "path": "backend/m028-classification-runtime.mjs",
      "sha256": "81c701f5cd9a197891a77bcfc056cc12f58dd3edc61af8636ee6a33820e80946"
    },
    {
      "path": "backend/m028-secret-files.mjs",
      "sha256": "79fbe6e3968fe257ad82dab675ccf7376e76dd8730dc7495f5b79994ccae7ebd"
    },
    {
      "path": "backend/m028-deepseek-classifier.mjs",
      "sha256": "0293115a94135aad365db3114bee8497e2de8e693c355441989c44ca5b191659"
    },
    {
      "path": "backend/m028-deepseek-advisor.mjs",
      "sha256": "4dd99a384f0f4aaf92d3ba16c2083ec2aec2f0af3992e63c541c5885e6324618"
    },
    {
      "path": "backend/m028-provider-response.mjs",
      "sha256": "33d5baf2cbd4b10454ef62b70d87c44638341c8970925121f5f81ecd20ab1d1a"
    },
    {
      "path": "fusion/interview-document.mjs",
      "sha256": "9e0f970d03bf6606e49a88c04ef430537980108b30eea8e51a3662e880f13382"
    },
    {
      "path": "data/value.mjs",
      "sha256": "e75e054bff79d51b40d70b2fce8becdf4114c4329ae081211796c9a359d1c795"
    },
    {
      "path": "backend/shared-classification-rules.json",
      "sha256": "5101f45ee1046803a6ec0d24e1c3dd8c619829b33e21525a8a04a766d230abb0"
    }
  ];
  baselines.push(...deploymentBaselines.map(({path,sha256})=>({
    key:'deployment-source:'+path,path:join(deploymentDirectory,sha256+'.bin'),sha256})));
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
  const output=join(app,'evidence','deployment-provider-types-'+startedAt.replace(/[:.]/g,'-'));mkdirSync(output);
  const types=checkBackendTypes();
  // Follow actual backend/test imports. Concurrent, unrelated Vue component
  // edits do not invalidate an already tested backend; its real DTO consumers
  // and the collection verifier's selected dependencies still must stay fixed.
  const inputs=inputGraph([...types.inputs.map(x=>x.path),...compatibilityTests,...runtimeTests,
    'scripts/verify-deployment-provider-types.mjs','scripts/verify-collection-backend.mjs',
    'scripts/m023-certificate.mjs','config/asr-hotwords.kdl.json',
    'docs/collection-backend-contract-v1.md','docs/collection-backend-payloads-v1.md','backend/shared-classification-rules.json']);
  const before=inputs.map(path=>({path,sha256:hash(join(app,path))}));
  writeFileSync(join(output,'backend-types.json'),JSON.stringify(types,null,2)+'\n');
  const run=(args,label)=>{
    const result=spawnSync(process.execPath,args,{cwd:app,env:process.env,encoding:'utf8',windowsHide:true,timeout:240000,maxBuffer:12*1024*1024});
    writeFileSync(join(output,label+'.stdout.txt'),result.stdout??'');writeFileSync(join(output,label+'.stderr.txt'),result.stderr??'');
    const count=n=>Number((result.stdout??'').match(new RegExp('# '+n+' ([0-9]+)'))?.[1]??0);
    const skips=[...(result.stdout??'').matchAll(/^\s*ok \d+ - (.*?) # SKIP(?: (.*))?$/gm)]
      .map(([,test,reason])=>({test,reason:reason??''}));
    return {exitCode:result.status,errorCode:result.error?.code??null,counts:{tests:count('tests'),passed:count('pass'),failed:count('fail'),skipped:count('skipped')},skips};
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
  const typeSourceChanges=types.inputs.filter(x=>hash(join(app,x.path))!==x.sha256).map(x=>x.path);
  const collectionChanges=collection.report.dependencies.filter(x=>hash(join(app,x.path))!==x.sha256).map(x=>x.path);
  const baselineChanges=baselines.filter(b=>hash(b.path)!==b.sha256).map(b=>b.key);
  const good=r=>r.exitCode===0&&r.counts.tests>0&&r.counts.failed===0&&r.counts.skipped===0;
  // Existing Windows symlink cases may explicitly skip when the OS denies link creation.
  // New fixed-source compatibility tests must never skip. Keep all skip counts visible.
  const allowedSkips=new Map([
    ['symbolic database paths are rejected when the platform permits creating them','OS does not permit symlink creation'],
    ['a database under a linked directory is rejected','OS does not permit linked directory creation']]);
  const runtimeGood=asrRuntime.exitCode===0&&asrRuntime.counts.tests>0&&asrRuntime.counts.failed===0
    &&asrRuntime.skips.length===asrRuntime.counts.skipped
    &&new Set(asrRuntime.skips.map(x=>x.test)).size===asrRuntime.skips.length
    &&asrRuntime.skips.every(x=>allowedSkips.get(x.test)===x.reason);
  const backendPassed=good(compatibility)&&runtimeGood&&collection.report.passed&&collection.report.counts.skipped===0
    &&!changedDuringRun.length&&!typeSourceChanges.length&&!collectionChanges.length&&!baselineChanges.length;
  const report={schema:'kdl.collection.deployment-provider-types.verification.v1',startedAt,finishedAt:new Date().toISOString(),nodeVersion:process.versions.node,
    backendPassed,passed:backendPassed&&frontend.exitCode===0&&!frontendChanges.length,
    types:{status:types.status,strict:types.strict,checkJs:types.checkJs,noEmit:types.noEmit,checkedJavaScript:types.checkedJavaScript,checkedTypeScript:types.checkedTypeScript},
    compatibility,asrRuntime,collection:{passed:collection.report.passed,counts:collection.report.counts,evidenceDirectory:collection.evidenceDirectory},
    frontend:{exitCode:frontend.exitCode,errorCode:frontend.errorCode,checks:['strict Vue types','Vite build'],
      startedAt:frontendStartedAt,inputs:frontendInputs,changedDuringRun:frontendChanges},
    baselineHashes:baselines.map(({key,sha256})=>({key,sha256})),decoderTools:tools.map(({key,sha256,version})=>({key,sha256,version})),
    inputs:before,changedDuringRun,typeSourceChanges,collectionChanges,baselineChanges,
    limitations:['Only selected typed modules and static import dependencies are fingerprinted; this is not a full production snapshot.',
      'Persisted JSON retains existing schema/trust boundaries; no real history was read or migrated.',
      'Audio is locally synthesized and decoded; provider HTTP requests use simulated loopback upstreams only.',
      'Current collection/deployment/LAN gateways and provider activation/startup assembly are checked; historical pilot CLIs, unconnected voiceprint/cloud integration and Python remain outside the type scope.',
      'Existing OS-denied symbolic-link test cases may skip; their exact counts remain in the runtime report and TAP.',
      'No real microphone, device, paid provider, service restart, production deployment or user acceptance.']};
  writeFileSync(join(output,'report.json'),JSON.stringify(report,null,2)+'\n');
  return {report,evidenceDirectory:output};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {
    if(process.argv.length!==2) fail('UNKNOWN_ARGUMENT');
    const {report,evidenceDirectory}=await verifyDeploymentProviderTypes();
    console.log(JSON.stringify({passed:report.passed,backendPassed:report.backendPassed,compatibility:report.compatibility,asrRuntime:report.asrRuntime,
      collection:report.collection,frontend:{exitCode:report.frontend.exitCode,changedDuringRun:report.frontend.changedDuringRun},
      changedDuringRun:report.changedDuringRun,typeSourceChanges:report.typeSourceChanges,collectionChanges:report.collectionChanges,evidenceDirectory}));
    if(!report.passed) process.exitCode=1;
  } catch(error) {console.error(JSON.stringify({passed:false,code:error.code??'DEPLOYMENT_PROVIDER_TYPES_ERROR',message:error.message}));process.exitCode=1;}
}
