// Authorized fictional smoke test. One durable source; reruns only read it.
import {readFile,writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
const phase=process.env.KDL_M027_SMOKE_PHASE||'initial';
if(!['initial','contract2','contract3','repair20261003'].includes(phase))throw Error('INVALID_SMOKE_PHASE');
const out=`evidence/m027-grammar-all35-20261002/live-report${phase==='initial'?'':'-'+phase}.json`;
const runtime=JSON.parse(await readFile(process.env.KDL_M027_LIVE_RUNTIME,'utf8'));
if(phase!=='initial'&&(!process.env.KDL_M027_EXPECTED_PID||runtime.pid!==Number(process.env.KDL_M027_EXPECTED_PID)||runtime.pid===14884))throw Error('NEW_PROCESS_NOT_CONFIRMED');
const {chromium}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--no-proxy-server']});
const context=await browser.newContext({ignoreHTTPSErrors:true,serviceWorkers:'block'});
const page=await context.newPage();
let report={scope:'Actual LAN server, one explicitly fictional manual source; no ASR/audio/real classroom data',checkedAt:new Date().toISOString(),pid:runtime.pid};
try {
 await page.goto(runtime.pairedUrl,{waitUntil:'domcontentloaded'});
 await page.waitForURL('**/fusion-live.html',{timeout:30000});
 const config=await page.evaluate(async()=>{const r=await fetch('/api/fusion/config',{headers:{'x-kdl-request':'1'}});if(!r.ok)throw Error('CONFIG_'+r.status);return r.json();});
 report.config=config;
 if(config.supportedIndicators.length!==35||!config.features?.recordSplit||config.modelRoute!=='enabled')throw Error('NEW_ROUTE_NOT_READY');
 const manifest=JSON.parse(await readFile('dist-m014-local/build-manifest.json','utf8'));
 report.assets=[];report.buildSha256=manifest.sha256;
 for(const [name,hash]of Object.entries(manifest.files)){const r=await context.request.get(runtime.origin+'/'+name);report.assets.push({name,pass:r.ok()&&createHash('sha256').update(await r.body()).digest('hex')===hash});}
 if(!report.assets.every(a=>a.pass))throw Error('LIVE_ASSET_MISMATCH');
 const ready=await context.request.get(runtime.origin+'/readyz');report.asrReadyStatus=ready.status();
 let prior;try{prior=JSON.parse(await readFile(out,'utf8'));}catch{}
 if(prior?.binding){report.binding=prior.binding;report.recordId=prior.recordId;report.reusedSource=true;}
 else {
  if(config.remainingCalls<2)throw Error('NEED_TWO_REMAINING_CALLS');
  report.binding=await page.evaluate(async ({ruleHash,phase})=>{
   const {createFusionApi}=await import('/fusion/api-client.mjs');let token='';const api=createFusionApi({csrfToken:()=>token});token=(await api.session()).csrfToken;
   return api.createClass({localSessionId:'fictional-all35-smoke-20261003'+(phase==='initial'?'':'-'+phase),context:{subject_ids:phase==='repair20261003'?['fictional-seven','fictional-twelve']:['fictional-blue07'],boundary_status:phase==='repair20261003'?'unclear':'clear'},ruleHash});
  },{ruleHash:config.ruleHash,phase});
  report.recordId='fictional-all35-record-20261003'+(phase==='initial'?'':'-'+phase);
  // Save before submitting: no automatic repeat after an ambiguous outcome.
  report.submissionIntent=true;await writeFile(out,JSON.stringify(report,null,2));
  await page.evaluate(async({binding,recordId,phase})=>{
   const {createFusionApi}=await import('/fusion/api-client.mjs');const {sourceEvents}=await import('/fusion/source-event.mjs');let token='';const api=createFusionApi({csrfToken:()=>token});token=(await api.session()).csrfToken;
   const rawText=phase==='repair20261003'?'7号和12号都在传球练习中主动提醒同伴接球。':'虚构测试：fictional-blue07在小组传球练习中主动与同伴沟通，传球后跑向空位接应，失误后继续参与练习。';
   const events=await sourceEvents({session:{sessionId:binding.localSessionId},records:[{recordId,captureOrder:1,capturedAt:new Date().toISOString(),textSource:'manual',rawText,editedText:null,revoked:false,recordStorageStatus:'saved',revisionHistory:[]}]},binding);
   await api.postRecordEvents({classId:binding.classId,events});
  },{...report,phase});
  report.submitted=true;
 }
 const deadline=Date.now()+150000;
 while(Date.now()<deadline){
  const record=await page.evaluate(async ({binding,recordId})=>{const r=await fetch(`/api/fusion/classes/${binding.classId}/records/${recordId}`,{headers:{'x-kdl-request':'1'}});if(!r.ok)throw Error('RECORD_'+r.status);return r.json();},report);
  report.analysisState=record.analysis_state;report.judgmentCount=record.judgments?.length??0;
  report.indicators=(record.judgments??[]).map(j=>j.indicator_id);
  if(report.judgmentCount===35){report.pass=true;report.sampleAnswers=(record.judgments??[]).filter(j=>['U009','U028','U030'].includes(j.indicator_id)).map(j=>({indicator:j.indicator_id,answers:j.answers,comparison:j.metadata?.comparison?.answers,executionPolicy:j.metadata?.execution_policy_version}));break;}
  if(/failed|unknown|budget_exhausted/.test(report.analysisState??''))throw Error('ANALYSIS_'+report.analysisState);
  await page.waitForTimeout(2000);
 }
 if(!report.pass)throw Error('ANALYSIS_PENDING_AT_DEADLINE');
 report.after=await page.evaluate(async()=>(await fetch('/api/fusion/config',{headers:{'x-kdl-request':'1'}})).json());
}catch(e){report.pass=false;report.failure=String(e.message).replace(/https?:\/\/[^\s"<>]+/g,'[private-url]').split('\n')[0];process.exitCode=1;}
finally{await writeFile(out,JSON.stringify(report,null,2));await browser.close();console.log(JSON.stringify({pass:report.pass,failure:report.failure,pid:report.pid,indicators:report.config?.supportedIndicators?.length,split:report.config?.features?.recordSplit,modelRoute:report.config?.modelRoute,remainingBefore:report.config?.remainingCalls,remainingAfter:report.after?.remainingCalls,assetCount:report.assets?.length,asrReadyStatus:report.asrReadyStatus,judgmentCount:report.judgmentCount,analysisState:report.analysisState}));}
