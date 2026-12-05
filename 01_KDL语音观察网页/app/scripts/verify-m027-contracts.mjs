import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createRequire} from 'node:module';
import {spawnSync} from 'node:child_process';
import {appRoot,hash} from './files.mjs';
import {canonical} from '../data/value.mjs';

// Reuse the repository's installed validator without changing dependencies.
const require=createRequire(resolve(appRoot,'../../02_AI共创开发工具/co-creation-mcp/package.json'));
const Ajv=require('ajv/dist/2020.js').default,addFormats=require('ajv-formats');
const ajv=new Ajv({allErrors:true,strict:true});addFormats(ajv);
const out=resolve(appRoot,'evidence/m027-protocol-step4');
const readJson=async path=>JSON.parse((await readFile(path,'utf8')).replace(/^\uFEFF/,''));
const eventSchema=await readJson(resolve(appRoot,'../schemas/fusion/v1/source-event.schema.json'));
const resultSchema=await readJson(resolve(appRoot,'../schemas/fusion/v1/candidate-result.schema.json'));
const eventValid=ajv.compile(eventSchema),resultValid=ajv.compile(resultSchema);
const report={checks:[],providerCalls:0,classificationQualityTest:false};
const check=(name,passed,detail)=>{report.checks.push({name,passed,detail});if(!passed)throw Error(name+': '+JSON.stringify(detail));};
try {
  const batch=await readJson(resolve(out,'prepared-requests/manifest.json'));
  const {batch_hash,...body}=batch;
  check('batch fingerprint',hash(canonical(body))===batch_hash);
  for(const row of batch.entries){
    const bytes=await readFile(resolve(out,'prepared-requests',row.file)),artifact=JSON.parse(bytes.toString());
    check(row.file+' request and source contract',hash(bytes)===row.artifact_sha256&&hash(canonical(artifact.request))===row.request_hash&&eventValid(artifact.event),eventValid.errors);
  }
  const python=`import json\nfrom pathlib import Path\nfrom tests.test_fusion_protocol import FusionProtocolTests\nfrom app.fusion.providers import Adapter\nf=FusionProtocolTests();f.setUp()\nroot=Path(${JSON.stringify(out.replaceAll('\\','/'))})\nmanifest=json.loads((root/'prepared-requests/manifest.json').read_text(encoding='utf-8'))\nresults=[]\nfor row in manifest['entries']:\n a=json.loads((root/'prepared-requests'/row['file']).read_text(encoding='utf-8'))\n r=Adapter(row['provider'],f.questions).accept(a['event'],a['context'],f.response(row['provider']))\n results.append(r)\nprint(json.dumps(results,ensure_ascii=False))\n`;
  const child=spawnSync('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe',['-c',python],{cwd:'D:/codexproject/KDL_Postclass_Analysis',env:{...process.env,PYTHONDONTWRITEBYTECODE:'1',PYTHONIOENCODING:'utf-8'},encoding:'utf8',maxBuffer:4_000_000});
  check('installed analysis module generates fixture responses',child.status===0,child.stderr);
  const results=JSON.parse(child.stdout);
  check('all prepared requests have a fixture result',results.length===48);
  for(const result of results)check(result.record_id+' '+result.metadata.provider+' result contract',resultValid(result),resultValid.errors);
  const source=(await readJson(resolve(out,'prepared-requests',batch.entries[0].file))).event;
  check('source schema rejects audio and fabricated identity',!eventValid({...source,audio:'forbidden'})&&!eventValid({...source,actor_id:'untrusted'}));
  check('result schema rejects old uncertain direction',!resultValid({...results[0],direction:'uncertain'}));
  report.batchHash=batch_hash;
}catch(error){report.error=error.message;}
report.passed=!report.error&&report.checks.every(c=>c.passed);
await writeFile(resolve(out,'contracts-verification.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify({passed:report.passed,checks:report.checks.length,error:report.error}));
if(!report.passed)process.exitCode=1;
