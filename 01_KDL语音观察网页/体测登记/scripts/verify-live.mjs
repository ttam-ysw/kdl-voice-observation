import {createRequire} from 'node:module';
import {readFile,writeFile,mkdir,mkdtemp,stat} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {spawnSync} from 'node:child_process';
const root=resolve(import.meta.dirname,'..'),out=join(root,'evidence/live');await mkdir(out,{recursive:true});
const cfg=JSON.parse(await readFile(join(root,'.private/access-live.json'),'utf8'));const origin=cfg.origin;
const {chromium}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const report={checkedAt:new Date().toISOString(),environment:'SHANGHAI_HTTPS_DESKTOP_CHROME_REAL_DOUBAO_SYNTHETIC_SPEECH',checks:[],cloudTranscriptions:[],limitations:['桌面Chrome和虚拟麦克风，不是微信真机测试。','本轮不向真实名单写入虚构成绩。']};
const check=(name,pass)=>{report.checks.push({name,pass:!!pass});if(!pass)throw Error('LIVE_CHECK:'+name);};
const sshArgs=['-i','D:/KDL.pem','-o','BatchMode=yes','-o','IdentitiesOnly=yes','-o','StrictHostKeyChecking=yes','-o','UserKnownHostsFile='+resolve(root,'../deployment/shanghai/known_hosts'),'root@YOUR_SHANGHAI_SERVER_IP'];
function remote(command){const r=spawnSync('ssh.exe',[...sshArgs,command],{encoding:'utf8',timeout:20000,windowsHide:true});if(r.status!==0)throw Error('REMOTE_CHECK');return JSON.parse(r.stdout);}
report.before=remote('python3 /opt/kdl-observe/bin/status.py');
let context;
try{
 for(const [project,wav,expected]of [['run1000','run.wav','4:20'],['jump','jump.wav','235']]){
  check(project+' synthetic audio present',(await stat(join(root,'.private/speech',wav))).size>1000);
  context=await chromium.launchPersistentContext(await mkdtemp(join(out,'chrome-'+project+'-')),{headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',viewport:{width:390,height:844},permissions:['microphone'],acceptDownloads:true,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--use-file-for-fake-audio-capture='+join(root,'.private/speech',wav),'--host-resolver-rules=MAP kdl-observe.cn YOUR_SHANGHAI_SERVER_IP','--disable-background-networking']});
  const page=await context.newPage();page.setDefaultTimeout(90000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin+'/fitness/#key='+cfg.token);await page.locator('#workspace').waitFor({state:'visible'});check(project+' actual roster',await page.locator('#person option').count()===31);
  check(project+' duplicate identities',await page.locator('#person').textContent().then(t=>t.includes('张智轩1')&&t.includes('张智轩2')));
  check(project+' credential removed',!page.url().includes(cfg.token));
  const state=await page.evaluate(async()=>{const r=await fetch('/fitness/api/state',{headers:{'x-fitness-request':'1'}});const s=await r.json();return{events:s.events.length,captures:s.captures.length};});check(project+' no fabricated production scores',state.events===0&&state.captures===0);
  const response=await page.request.get(origin+'/local-transcription.html');check(project+' original voice page',response.ok()&&await response.text().then(t=>t.includes('m021-local-main.js')));
  if(project==='jump')await page.locator('#jump-tab').click();
  await page.locator('#prepare').click();await page.waitForFunction(()=>!document.querySelector('#record').disabled);const rect=await page.locator('#record').boundingBox();await page.mouse.move(rect.x+rect.width/2,rect.y+rect.height/2);await page.mouse.down();await page.waitForFunction(()=>document.querySelector('#record').classList.contains('recording'));await page.waitForTimeout(4500);await page.mouse.up();
  try{await page.locator('#review[open]').waitFor();}catch{report.failureNotice=await page.locator('#notice').textContent();throw Error('LIVE_TRANSCRIPTION_NOT_COMPLETED');}
  const raw=await page.locator('#raw-text').textContent(),parsed=await page.locator('#review-value').inputValue();check(project+' real ASR transcript',!!raw&&raw.length>1);check(project+' numeric confirmation',parsed===expected);
  report.cloudTranscriptions.push({project,rawText:raw,parsed,syntheticAudio:true,savedProductionScore:false});
  await page.screenshot({path:join(out,project+'-review.png')});await page.locator('#review .close').click();
  check(project+' no browser errors',errors.length===0);
  const forbidden=await page.request.get(origin+'/fitness/.private/roster.json');check(project+' private source denied',forbidden.status()===404);
  if(project==='run1000'){
    await page.locator('#search').fill('张智轩');check('two separate duplicate rows',await page.locator('#roster .person-row').count()===2);
    for(const [w,h]of [[320,640],[390,844],[430,932]]){await page.setViewportSize({width:w,height:h});check('live layout '+w,await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));}
    const download=page.waitForEvent('download');await page.locator('#export').click();await(await download).saveAs(join(out,'blank-roster-results.xlsx'));check('live Excel export',true);
  }
  await context.close();context=null;
 }
 report.after=remote('python3 /opt/kdl-observe/bin/status.py');check('same ASR expiration',report.before.expiresAt===report.after.expiresAt);check('two synthetic dispatches',report.after.usedCalls-report.before.usedCalls===2);
 const verification=remote("python3 -c 'import json,pathlib; s=pathlib.Path(\"/var/lib/kdl-fitness\"); d=json.loads((s/\"results.json\").read_text()); print(json.dumps({\"events\":len(d[\"events\"]),\"captures\":len(d[\"captures\"])}))'");check('production results still blank',verification.events===0&&verification.captures===0);
 report.passed=report.checks.length;await writeFile(join(out,'verification.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({passed:report.passed,realCloudTranscriptions:report.cloudTranscriptions.length,productionScoresWritten:0,output:out}));
}catch(e){report.failure=e.message;await writeFile(join(out,'verification.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({failed:e.message,notice:report.failureNotice,completedCloudTranscriptions:report.cloudTranscriptions.length}));process.exitCode=1;}finally{await context?.close();}
