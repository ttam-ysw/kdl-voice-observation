// Verify saved real provider outputs; this script makes no provider requests.
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {resultMatches} from '../fusion/source-event.mjs';
import {canonical} from '../data/value.mjs';

const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
const out=resolve(root,'evidence/m027-u031-live-20260927');
const prepared=resolve(root,'evidence/m027-protocol-step4/prepared-requests');
const require=createRequire(resolve(root,'../../02_AI共创开发工具/co-creation-mcp/package.json'));
const Ajv=require('ajv/dist/2020.js').default,addFormats=require('ajv-formats');
const ajv=new Ajv({allErrors:true,strict:true});addFormats(ajv);
const readJson=async path=>JSON.parse((await readFile(path,'utf8')).replace(/^\uFEFF/,''));
const sha=value=>createHash('sha256').update(value).digest('hex');
const valid=ajv.compile(await readJson(resolve(root,'../schemas/fusion/v1/candidate-result.schema.json')));
const report={checks:[],realResponseValidation:true,providerCallsByThisVerifier:0};
const check=(name,passed,details)=>{report.checks.push({name,passed,details});if(!passed)throw Error(name);};
try{
  const comparison=await readJson(resolve(out,'comparison.json'));
  const batch=await readJson(resolve(prepared,'manifest.json'));
  const {batch_hash,...body}=batch;
  check('frozen request batch',batch_hash===comparison.batch_hash&&batch_hash===sha(canonical(body)));
  check('explicit 48-call USD1 no-retry authorization',comparison.authorization.batch_hash===batch_hash&&comparison.authorization.max_calls===48&&comparison.authorization.max_cost_usd===1&&comparison.authorization.automatic_retries===0);
  let success=0,attempted=0;
  for(const provider of ['jev','deepseek']){
    const summary=comparison.providers[provider];
    if(!summary.attempted)continue;
    const status=await readJson(resolve(out,`results-${provider}/status.json`));
    check(`${provider} bounded calls`,status.attempted<=24&&status.automatic_retries===0&&status.records.length===status.attempted);
    attempted+=status.attempted;
    for(const call of status.records){
      const entry=batch.entries.find(r=>r.id===call.id&&r.provider===provider);
      const bytes=await readFile(resolve(prepared,entry.file));
      const artifact=JSON.parse(bytes.toString());
      const item=await readJson(resolve(out,`results-${provider}`,call.file));
      let passed=sha(bytes)===entry.artifact_sha256&&sha(canonical(artifact.request))===call.request_hash&&entry.request_hash===call.request_hash;
      if(item.result){
        const raw=await readJson(resolve(out,`results-${provider}`,item.raw_file));
        passed&&=valid(item.result)&&resultMatches(artifact.event,item.result)&&canonical(raw)===canonical(item.result.metadata.raw_response);
        passed&&=item.result.metadata.provider===provider&&item.result.metadata.requested_model===batch.models[provider]&&item.result.review===null;
        success++;
      }
      check(`${provider} ${call.id} exact source, raw response and result contract`,passed,valid.errors);
    }
  }
  check('summary reconciles and remains within approved total',success===comparison.succeeded_calls&&attempted===comparison.attempted_calls&&attempted<=48&&comparison.usage_cost_estimate_usd<1);
  const receipt=await readJson(resolve(out,'execution-files.json'));
  for(const file of [...receipt.files,...receipt.installed_analysis_files])check('current dependency '+file.path,sha(await readFile(file.path))===file.sha256);
  report.observedCalls=attempted;report.successfulResponses=success;report.providerComparisonComplete=comparison.provider_comparison_complete;
  report.limitations=['Contracts and saved supplier responses only; not product backend integration, persistence or device evidence','Draft labels have not been teacher validated'];
}catch(error){report.error=error.message;}
report.passed=!report.error&&report.checks.every(c=>c.passed);
await writeFile(resolve(out,'verification.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({passed:report.passed,checks:report.checks.length,observedCalls:report.observedCalls,error:report.error}));
if(!report.passed)process.exitCode=1;
