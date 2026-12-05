import {createRequire} from 'node:module';
import {readFile,writeFile,mkdir,mkdtemp,stat} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createFitnessServer} from '../server/server.mjs';
const root=resolve(import.meta.dirname,'..'),out=join(root,'evidence/live-four-projects');await mkdir(out,{recursive:true});
const cfg=JSON.parse(await readFile(join(root,'.private/access-live.json'),'utf8')),origin=cfg.origin;
const {chromium}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const report={checkedAt:new Date().toISOString(),checks:[],cloudTranscriptions:[],isolatedWrites:0,limitations:['真实上海发布页面和豆包，桌面Chrome虚拟麦克风；不是微信真机。','成绩、原音及同步API由测试路由发送到本机实际Node服务，仅虚构人员；真实生产数据没有测试写入。']};
const check=(name,pass)=>{report.checks.push({name,pass:!!pass});if(!pass)throw Error('LIVE_CHECK:'+name);};
const sshArgs=['-i','D:/KDL.pem','-o','BatchMode=yes','-o','IdentitiesOnly=yes','-o','StrictHostKeyChecking=yes','-o','UserKnownHostsFile='+resolve(root,'../deployment/shanghai/known_hosts'),'root@YOUR_SHANGHAI_SERVER_IP'];
function remote(command){const r=spawnSync('ssh.exe',[...sshArgs,command],{encoding:'utf8',timeout:20000,windowsHide:true});if(r.status!==0)throw Error('REMOTE_CHECK');return JSON.parse(r.stdout);}
const statusCommand="python3 -c 'import json,pathlib,hashlib; p=pathlib.Path(\"/var/lib/kdl-fitness/results.json\"); b=p.read_bytes(); d=json.loads(b); print(json.dumps({\"sha256\":hashlib.sha256(b).hexdigest(),\"events\":len(d[\"events\"]),\"captures\":len(d[\"captures\"])}))'";
report.before=remote('python3 /opt/kdl-observe/bin/status.py');report.productionBefore=remote(statusCommand);const generation=remote("python3 -c 'import json,pathlib; print(json.dumps(json.loads(pathlib.Path(\"/var/lib/kdl-fitness/results.json\").read_text())[\"generation\"]))'");
const localState=await mkdtemp(join(out,'state-')),localToken='v'.repeat(43);await writeFile(join(localState,'roster.json'),JSON.stringify({people:[{id:'VIRTUAL001',number:'1',name:'虚构验收人员',gender:'男',grade:'七年级',school:'虚构学校'}]}));await writeFile(join(localState,'results.json'),JSON.stringify({schema:'kdl-fitness-results/v1',generation,events:[],captures:[]}));const local=await createFitnessServer({root,stateDir:localState,token:localToken});let context;
try{
 for(const [project,wav,expected]of [['sprint50','sprint-padded.wav','8.25 秒'],['shuttle50x4','shuttle-padded.wav','52.36 秒']]){
  check(project+' synthetic audio valid',(await stat(join(root,'.private/speech',wav))).size>1000);
  context=await chromium.launchPersistentContext(await mkdtemp(join(out,'chrome-'+project+'-')),{headless:true,serviceWorkers:'block',executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',viewport:{width:390,height:844},permissions:['microphone'],args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--use-file-for-fake-audio-capture='+join(root,'.private/speech',wav),'--host-resolver-rules=MAP kdl-observe.cn YOUR_SHANGHAI_SERVER_IP','--disable-background-networking']});
  await context.route('**/fitness/api/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;if(path==='/fitness/api/login'){await route.continue();return;}
    const method=req.method();if(method!=='GET')report.isolatedWrites++;
    const response=await fetch('http://127.0.0.1:'+local.port+path,{method,headers:{'x-fitness-request':'1','x-fitness-generation':req.headers()['x-fitness-generation']||'',cookie:'kdl_fitness='+localToken,...(method==='GET'?{}:{origin:'http://127.0.0.1:'+local.port,'content-type':req.headers()['content-type']||'application/json'})},body:['GET','HEAD'].includes(method)?undefined:req.postDataBuffer()});
    await route.fulfill({status:response.status,contentType:response.headers.get('content-type'),body:Buffer.from(await response.arrayBuffer())});
  });
  const page=await context.newPage();page.setDefaultTimeout(45000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin+'/fitness/#key='+cfg.token);await page.locator('#workspace').waitFor({state:'visible'});check(project+' fixed version served',await page.locator('#page-nav').count()===1);check(project+' wheel mode deployed',await page.locator('#mode-wheel').count()===1);check(project+' fixture isolated',await page.locator('#person').textContent().then(t=>t.includes('虚构验收人员')));
  const realState=await (await page.request.get(origin+'/fitness/api/state',{headers:{'x-fitness-request':'1'}})).json();check(project+' production roster remains 31',realState.roster.people.length===31);check(project+' numbers remain 1 to 31',realState.roster.people.every((p,i)=>Number(p.number)===i+1));check(project+' duplicate identities preserved',realState.roster.people.filter(p=>p.sourceName==='张智轩').map(p=>p.name).join(',')==='张智轩1,张智轩2');
  await page.locator(project==='sprint50'?'#sprint-tab':'#shuttle-tab').click();await page.waitForFunction(()=>document.querySelector('#mic-status').textContent.includes('已就绪')&&!document.querySelector('#record').disabled);
  const rect=await page.locator('#record').boundingBox();await page.mouse.move(rect.x+rect.width/2,rect.y+rect.height/2);await page.mouse.down();await page.waitForFunction(()=>document.querySelector('#record').classList.contains('recording'));await page.waitForTimeout(10000);await page.mouse.up();
  await page.waitForFunction(()=>document.querySelector('#record').getAttribute('aria-busy')==='true');check(project+' recognition blocks another recording',await page.locator('#record').isDisabled());
  try{await page.waitForFunction(()=>document.querySelector('#notice').textContent.includes('成绩已自动保存')&&document.querySelector('#record').getAttribute('aria-busy')==='false');}catch{report.notice=await page.locator('#notice').textContent();throw Error('REAL_ASR_AUTO_SAVE_FAILED');}
  check(project+' no confirmation modal',!await page.locator('#review').isVisible());check(project+' recognized score fills immediately',await page.locator('#recognized-score').inputValue()===expected);
  const result=JSON.parse(await readFile(join(localState,'results.json'),'utf8'));const event=result.events.find(e=>e.project===project),capture=result.captures.find(c=>c.id===event.captureId);check(project+' single saved voice event',result.events.filter(e=>e.project===project).length===1);check(project+' original transcript and audio linked',!!capture.rawText&&capture.studentId==='VIRTUAL001');
  report.cloudTranscriptions.push({project,rawText:capture.rawText,value:event.value,confirmationClicks:0});await page.waitForTimeout(300);await page.screenshot({path:join(out,project+'.png')});
  check(project+' input samples removed',await page.locator('input').evaluateAll(nodes=>nodes.every(e=>!e.placeholder)));check(project+' page cannot scroll',await page.evaluate(()=>document.documentElement.scrollHeight===innerHeight));check(project+' filing icon and two links',await page.locator('.site-registration a').count()===2&&await page.locator('.site-registration img').evaluate(e=>e.complete&&e.naturalWidth>0));check(project+' no script errors',errors.length===0);
  await context.close();context=null;
 }
 report.after=remote('python3 /opt/kdl-observe/bin/status.py');report.productionAfter=remote(statusCommand);check('same original ASR expiration',report.before.expiresAt===report.after.expiresAt);check('exactly two real ASR calls',report.after.usedCalls-report.before.usedCalls===2);check('production records and audio references untouched',report.productionBefore.sha256===report.productionAfter.sha256);check('writes exercised only in local isolated server',report.isolatedWrites>=6);
 report.passed=report.checks.length;console.log(JSON.stringify({passed:report.passed,realCloudTranscriptions:2,productionWrites:0}));
}catch(e){report.failure=e.message;console.log(JSON.stringify({failed:e.message,notice:report.notice}));process.exitCode=1;}finally{await context?.close();await local.close();await writeFile(join(out,'verification.json'),JSON.stringify(report,null,2));}
