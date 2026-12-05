// Focused, fictional invitation-list verification; never changes existing accounts.
// Local runs include lost-response recovery. Public runs require --public-smoke.
import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {homedir} from 'node:os';
import {randomUUID} from 'node:crypto';

const args=process.argv.slice(2),opt=name=>args.find(value=>value.startsWith('--'+name+'='))?.slice(name.length+3);
if(args.some(value=>!/^--(?:origin|accounts|output|browser)=/.test(value)&&!['--public-smoke','--ignore-https-errors'].includes(value)))throw Error('INVITES_ARGUMENT_INVALID');
if(!opt('origin')||!opt('accounts')||!opt('output'))throw Error('INVITES_REQUIRES_ORIGIN_ACCOUNTS_OUTPUT');
const url=new URL(opt('origin')),origin=url.origin,local=['localhost','127.0.0.1'].includes(url.hostname),publicSmoke=args.includes('--public-smoke'),ignoreHTTPSErrors=args.includes('--ignore-https-errors');
if(url.protocol!=='https:'||url.pathname!=='/'||url.search||url.hash||url.username||url.password||!local&&url.hostname!=='preview.kdl-observe.cn')throw Error('INVITES_ISOLATED_ORIGIN_REQUIRED');
if(!local&&!publicSmoke||!local&&ignoreHTTPSErrors)throw Error('INVITES_PUBLIC_REQUIRES_STRICT_CERTIFICATE_SMOKE');
let input;try{input=JSON.parse(await readFile(resolve(opt('accounts')),'utf8'));}catch{throw Error('INVITES_PRIVATE_ACCOUNT_FILE_INVALID');}
if(input.origin&&input.origin!==origin)throw Error('INVITES_ACCOUNT_ORIGIN_MISMATCH');
const roles=['admin','android','iphone'],accounts=input.passwords?Object.fromEntries(roles.map(role=>[role,{username:'preview-'+role,password:input.passwords[role]}])):input.accounts??input;
for(const role of roles)if(typeof accounts[role]?.username!=='string'||typeof accounts[role]?.password!=='string'||accounts[role].password.length<8)throw Error('INVITES_THREE_PRIVATE_ACCOUNTS_REQUIRED');
const redact=value=>roles.reduce((text,role)=>text.split(accounts[role].password).join('[redacted]'),String(value));
const require=createRequire(import.meta.url),app=resolve(dirname(fileURLToPath(import.meta.url)),'../../../app');let chromium;
for(const root of [join(app,'node_modules'),process.env.KDL_TEST_MODULES,join(homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules')].filter(Boolean)){try{chromium=require(join(root,'playwright')).chromium;break;}catch{}}
if(!chromium)throw Error('INVITES_PLAYWRIGHT_NOT_FOUND');
const executablePath=opt('browser')??process.env.KDL_TEST_BROWSER??(process.platform==='win32'?'C:/Program Files/Google/Chrome/Application/chrome.exe':undefined),output=resolve(opt('output'));await mkdir(output,{recursive:true});
const browser=await chromium.launch({headless:true,...(executablePath?{executablePath}:{}),args:['--no-first-run']});
const pages={},sessions={},checks=[],errors=[],externalRequests=[],invitePosts=[],faults=[],motionRecords=[];
const report={schema:'kdl.tgmd.invite-list.verification.v1',origin,startedAt:new Date().toISOString(),publicSmoke,certificateVerified:!ignoreHTTPSErrors,checks,errors,externalRequests,invitePosts,faults,motionRecords,boundary:'Isolated fictional desktop Chromium checks. Phone viewport checks are not physical Android/iPhone or human acceptance. No account/password changes, real providers, SSH or old-site writes.'};
const check=(name,value)=>{assert.ok(value,name);checks.push({name,passed:true});};
const delay=ms=>new Promise(done=>setTimeout(done,ms));
async function until(read,predicate,label,count=100){for(let n=0;n<count;n++){const value=await read();if(predicate(value))return value;await delay(100);}throw Error('INVITES_WAIT_'+label);}
async function api(page,path,data,csrfToken,raw=false){
 const result=await page.evaluate(async({path,data,csrfToken})=>{const r=await fetch(path,{method:data===undefined?'GET':'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'x-kdl-request':'1',...(data===undefined?{}:{'content-type':'application/json'}),...(csrfToken?{'x-csrf-token':csrfToken}:{})},...(data===undefined?{}:{body:JSON.stringify(data)})});let body=null;try{body=JSON.parse(await r.text());}catch{}return{status:r.status,body};},{path,data,csrfToken});
 if(raw)return result;if(result.status!==200)throw Error('INVITES_HTTP_'+result.status+'_'+path);return result.body;
}
const session=page=>api(page,'/api/online/session'),workspace=page=>api(page,'/api/tgmd/collaboration');
async function command(page,command,payload){return api(page,'/api/tgmd/collaboration/commands',{operationId:'invite-check-'+randomUUID(),command,payload},(await session(page)).csrfToken);}
async function outbox(page){return page.evaluate(async memberId=>{const db=await new Promise((yes,no)=>{const request=indexedDB.open('kdl-tgmd-v1');request.onsuccess=()=>yes(request.result);request.onerror=()=>no(request.error);});try{return await new Promise((yes,no)=>{const tx=db.transaction('outbox','readonly'),request=tx.objectStore('outbox').index('accountId').getAll(memberId+':collaboration');request.onsuccess=()=>yes(request.result);request.onerror=()=>no(request.error);});}finally{db.close();}},sessions.admin.member.id);}
async function settled(page){await until(()=>outbox(page),rows=>rows.length===0,'ORIGINAL_OUTBOX_DRAINED');await page.waitForFunction(()=>!document.querySelector('[data-testid="tgmd-page"] [aria-busy="true"]'));}
const view=(page,name)=>page.locator('[data-testid="tgmd-page"][data-page="'+name+'"]').waitFor();
const list=page=>page.getByTestId('tgmd-invite-list'),row=(page,id)=>page.getByTestId('tgmd-invite-row-'+id),send=(page,id)=>page.getByTestId('tgmd-invite-send-'+id);
const dialog=page=>page.locator('[role="dialog"]').filter({has:list(page)});
async function openAssessment(page,id){await page.goto(origin+'/app/tgmd');await view(page,'home');await page.getByTestId('tgmd-collaboration-tab').click();await page.getByTestId('tgmd-collab-open-'+id).click();await view(page,'progress');await page.getByTestId('tgmd-collab-teachers-tab').click();}
async function openInvites(page,label){await page.evaluate(label=>{window.__inviteMotion.label=label;},label);await page.getByTestId('tgmd-invite-teacher').click();await dialog(page).locator('[data-testid="tgmd-invite-list"]').waitFor();await dialog(page).filter({has:page.locator('[data-testid="tgmd-invite-list"]')}).waitFor();await until(()=>dialog(page).getAttribute('data-dialog-phase'),value=>value==='open','INVITE_DIALOG_OPEN');}
async function closeInvites(page,label){await page.evaluate(label=>{window.__inviteMotion.label=label;},label);await page.getByTestId('tgmd-invite-done').click();await dialog(page).waitFor({state:'detached'});await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));}
async function state(page,id,expected){await until(()=>row(page,id).getAttribute('data-invite-state'),value=>value===expected,'INVITE_STATE_'+expected);}
async function createAssessment(page,roster,name){const id='tgmd-assessment-'+randomUUID();await command(page,'createAssessment',{assessmentId:id,rosterId:roster.id,studentIds:roster.students.map(row=>row.id),name,date:'2026-10-21'});return id;}
async function installMotion(page){await page.evaluate(()=>{
 const p={label:'',frames:[],running:true};window.__inviteMotion=p;
 function frame(){if(!p.running)return;const panel=[...document.querySelectorAll('[role="dialog"]')].find(node=>node.querySelector('[data-testid="tgmd-invite-list"]')),body=panel?.querySelector('[data-task-motion-body]'),source=document.querySelector('[data-testid="tgmd-invite-teacher"]'),css=body&&getComputedStyle(body),b=panel?.getBoundingClientRect();
 if(p.label)p.frames.push({label:p.label,at:performance.now(),present:!!panel,phase:panel?.dataset.dialogPhase??'closed',motion:panel?.dataset.motionState??'',variant:panel?.dataset.taskMotion??'',x:b?.x??0,y:b?.y??0,width:b?.width??0,height:b?.height??0,opacity:css?Number(css.opacity):0,sourceConnected:!!source?.isConnected,sourceVisible:!!source&&getComputedStyle(source).visibility!=='hidden'&&getComputedStyle(source).opacity!=='0'});requestAnimationFrame(frame);}requestAnimationFrame(frame);
 });}
async function recordMotion(page,label){const frames=await page.evaluate(label=>window.__inviteMotion.frames.filter(row=>row.label===label),label);motionRecords.push({label,frames});return frames;}

try{
 for(const role of roles){
  const context=await browser.newContext({ignoreHTTPSErrors,reducedMotion:'no-preference',viewport:{width:390,height:844},deviceScaleFactor:1});
  await context.route('**/*',route=>{const target=new URL(route.request().url());if(target.protocol==='https:'&&target.origin===origin||['data:','blob:'].includes(target.protocol))return route.continue();externalRequests.push({role,origin:target.origin});return route.abort();});
  const page=await context.newPage();pages[role]=page;page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push({role,message:redact(error.message).slice(0,300)}));
  page.on('request',request=>{if(new URL(request.url()).pathname!=='/api/tgmd/collaboration/commands'||request.method()!=='POST')return;let body;try{body=request.postDataJSON();}catch{return;}if(body.command==='invite')invitePosts.push({role,assessmentId:body.payload.assessmentId,toMemberId:body.payload.toMemberId,operationId:body.operationId});});
  await page.goto(origin+'/app/');await page.getByTestId('teacher-login-username').fill(accounts[role].username);await page.getByTestId('teacher-login-password').fill(accounts[role].password);await page.getByTestId('teacher-login-submit').click();await page.getByTestId('pilot-tgmd').waitFor();sessions[role]=await session(page);check(role+' prepared account login works',!!sessions[role].member.id);
 }
 const{admin,android,iphone}=pages,adminId=sessions.admin.member.id,firstId=sessions.android.member.id,secondId=sessions.iphone.member.id;
 const initial=(await workspace(admin)),expectedNames=input.expectedNames??(publicSmoke?['杨尚吴','李宏俊','包于','曾灵博','周陈']:undefined);
 if(expectedNames){check('configured default teacher names remain visible in directory',expectedNames.every(name=>initial.directory.some(item=>item.displayName===name)));report.expectedNames=expectedNames;}
 const originalClassrooms=JSON.stringify((await api(admin,'/api/online/workspace')).classes??[]);
 const personal=await api(admin,'/api/tgmd/workspace'),tag=new Date().toISOString().replace(/[^0-9]/g,'').slice(0,14),roster={id:'tgmd-roster-'+randomUUID(),ownerId:adminId,version:0,schoolName:'虚构验证学校',className:'邀请列表验证 '+tag,students:['林小禾','陈子安'].map((name,index)=>({id:'tgmd-student-'+randomUUID(),name,number:String(index+1).padStart(3,'0'),sex:'unknown',birthDate:''})),archived:false};
 const saved=await api(admin,'/api/tgmd/commands',{operationId:'invite-roster-'+randomUUID(),expectedRevision:personal.revision,command:'saveRoster',payload:{roster}},sessions.admin.csrfToken);const savedRoster=saved.workspace.rosters.find(item=>item.id===roster.id);
 const assessmentId=await createAssessment(admin,savedRoster,'邀请列表验证（虚构）'+tag);report.fixture={rosterId:roster.id,assessmentId,actors:{organizer:adminId,first:firstId,second:secondId}};
 await openAssessment(admin,assessmentId);await installMotion(admin);await openInvites(admin,'happy-open');
 check('invitation no longer uses the assignment/handoff select',await dialog(admin).getByTestId('tgmd-collab-teacher-select').count()===0);
 check('directory rows include organizer and both invitees',await row(admin,adminId).count()===1&&await row(admin,firstId).count()===1&&await row(admin,secondId).count()===1);await state(admin,adminId,'joined');
 const marker='same-dialog-'+randomUUID();await dialog(admin).evaluate((node,marker)=>node.dataset.verificationMarker=marker,marker);
 const stableBoxes=await row(admin,firstId).evaluate(node=>{const b=node.getBoundingClientRect();return{x:b.x,y:b.y,width:b.width,height:b.height};});
 for(const target of [firstId,secondId]){await state(admin,target,'available');await send(admin,target).click();await state(admin,target,'pending');await settled(admin);check('successful invitation keeps disabled row '+target,await row(admin,target).isVisible()&&await send(admin,target).isDisabled()&&(await row(admin,target).innerText()).includes('已邀请'));check('same dialog stays open after invite '+target,await dialog(admin).getAttribute('data-verification-marker')===marker&&await dialog(admin).getAttribute('data-dialog-phase')==='open');}
 const happyPosts=invitePosts.filter(item=>item.assessmentId===assessmentId);check('two list clicks produce exactly two distinct invitation commands',happyPosts.length===2&&new Set(happyPosts.map(row=>row.operationId)).size===2);
 const after=(await workspace(admin)).invitations.filter(item=>item.assessmentId===assessmentId&&item.status==='pending');check('server keeps exactly one pending invitation per target',after.length===2&&new Set(after.map(item=>item.toMemberId)).size===2);
 const boxAfter=await row(admin,firstId).evaluate(node=>{const b=node.getBoundingClientRect();return{x:b.x,y:b.y,width:b.width,height:b.height};});check('first row position and size stay stable after status text changes',Object.keys(stableBoxes).every(key=>Math.abs(stableBoxes[key]-boxAfter[key])<2));
 await closeInvites(admin,'happy-close');await admin.reload();await openAssessment(admin,assessmentId);await installMotion(admin);await openInvites(admin,'after-refresh-open');for(const target of [firstId,secondId]){await state(admin,target,'pending');check('refresh retains pending row without new invite '+target,await send(admin,target).isDisabled());}
 const recipientWorkspace=await workspace(android),invite=recipientWorkspace.invitations.find(item=>item.assessmentId===assessmentId&&item.status==='pending');await command(android,'respondInvitation',{invitationId:invite.id,action:'accept'});await state(admin,firstId,'joined');check('accepted invite becomes joined in the same list',await send(admin,firstId).isDisabled()&&(await row(admin,firstId).innerText()).includes('已加入'));
 await closeInvites(admin,'after-refresh-close');
 for(const width of [320,390,430]){
  await admin.setViewportSize({width,height:844});await admin.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));await openInvites(admin,'open-'+width);
  const geometry=await dialog(admin).evaluate(node=>{const b=node.getBoundingClientRect(),list=node.querySelector('[data-testid="tgmd-invite-list"]'),done=node.querySelector('[data-testid="tgmd-invite-done"]').getBoundingClientRect(),rows=[...node.querySelectorAll('[data-testid^="tgmd-invite-row-"]')].map(row=>{const b=row.getBoundingClientRect(),button=row.querySelector('[data-testid^="tgmd-invite-send-"]')?.getBoundingClientRect();return{height:b.height,width:b.width,buttonHeight:button?.height??0,buttonWidth:button?.width??0};});return{width:innerWidth,height:innerHeight,pageWidth:document.documentElement.scrollWidth,pageHeight:document.documentElement.scrollHeight,left:b.left,right:b.right,top:b.top,bottom:b.bottom,listWidth:list.clientWidth,listScrollWidth:list.scrollWidth,doneTop:done.top,doneBottom:done.bottom,rows};});
  check('invitation list has phone gutters, local scrolling and reachable footer '+width,geometry.left>=-1&&geometry.right<=width+1&&geometry.top>=-1&&geometry.bottom<=844+1&&geometry.pageWidth<=width+1&&geometry.pageHeight<=844+1&&geometry.listScrollWidth<=geometry.listWidth+1&&geometry.doneTop>=0&&geometry.doneBottom<=844+1&&geometry.rows.length>=3&&geometry.rows.every(row=>row.height>=60&&row.buttonHeight>=44&&row.buttonWidth>=44));
  if(expectedNames){
   const visibleNames=[];for(const name of expectedNames){const teacher=initial.directory.find(item=>item.displayName===name),item=row(admin,teacher.id),box=await item.boundingBox();if(await item.isVisible()&&(await item.innerText()).includes(name)&&box&&box.y>=geometry.top&&box.y+box.height<=geometry.doneTop)visibleNames.push(name);}
   check('all five configured teacher names are visible in the screenshot '+width,visibleNames.length===expectedNames.length);(report.visibleTeacherNames??=[]).push({width,names:visibleNames});
  }
  await writeFile(resolve(output,'layout-'+width+'.json'),JSON.stringify(geometry,null,2));await admin.screenshot({path:resolve(output,'invite-list-'+width+'.png')});
  await closeInvites(admin,'close-'+width);const opening=await recordMotion(admin,'open-'+width),closing=await recordMotion(admin,'close-'+width);const sizes=frames=>new Set(frames.filter(row=>row.present).map(row=>[Math.round(row.width),Math.round(row.height)].join(':'))).size;
  check('original anchored opening and closing have intermediate frames '+width,opening.some(row=>row.phase==='opening')&&opening.some(row=>row.phase==='open')&&closing.some(row=>row.phase==='closing')&&closing.some(row=>!row.present)&&sizes(opening)>=3&&sizes(closing)>=3&&opening.some(row=>row.variant==='anchored-baseline'));
  check('invite trigger returns without residual list dialog '+width,await admin.getByTestId('tgmd-invite-teacher').isVisible()&&await dialog(admin).count()===0);
 }
 if(!publicSmoke){
  // The first request commits, but its response is lost. Gate reconciliation so
  // the durable uncertain state can be inspected before the original receipt is read.
  await admin.setViewportSize({width:390,height:844});const faultId=await createAssessment(admin,savedRoster,'丢回执原号恢复（虚构）'+tag);await openAssessment(admin,faultId);await installMotion(admin);await openInvites(admin,'uncertain-open');
  let operationId='',committed=false,commitStatus=0,release;const gate=new Promise(done=>release=done),context=admin.context();
  const postHandler=async route=>{let body;try{body=route.request().postDataJSON();}catch{return route.fallback();}if(body.command!=='invite'||body.payload.assessmentId!==faultId)return route.fallback();if(!operationId){operationId=body.operationId;const current=await session(admin);const response=await context.request.fetch(origin+'/api/tgmd/collaboration/commands',{method:'POST',data:body,maxRedirects:0,headers:{origin,'sec-fetch-site':'same-origin','x-kdl-request':'1','content-type':'application/json','x-csrf-token':current.csrfToken}});commitStatus=response.status();committed=commitStatus===200;await route.abort('connectionfailed');}else await route.fallback();};
  const reconcileHandler=async route=>{let body;try{body=route.request().postDataJSON();}catch{return route.fallback();}if(body.operationId===operationId){await gate;await route.continue().catch(()=>{});}else await route.fallback();};
  await context.route('**/api/tgmd/collaboration/commands',postHandler);await context.route('**/api/tgmd/collaboration/commands/reconcile',reconcileHandler);
  try{
   await send(admin,firstId).click();await until(()=>outbox(admin),rows=>rows.some(item=>item.body.operationId===operationId&&item.status==='uncertain'),'DURABLE_UNCERTAIN');await state(admin,firstId,'uncertain');
   const uncertainEvidence={phase:'uncertain-observed',assessmentId:faultId,operationId,committed,commitStatus,rowText:await row(admin,firstId).innerText(),firstDisabled:await send(admin,firstId).isDisabled(),secondDisabled:await send(admin,secondId).isDisabled(),serverInvitations:(await workspace(admin)).invitations.filter(row=>row.assessmentId===faultId&&row.toMemberId===firstId).length};faults.push(uncertainEvidence);
   check('committed lost response remains explicitly uncertain',committed&&uncertainEvidence.rowText.includes('待核对')&&uncertainEvidence.firstDisabled&&uncertainEvidence.secondDisabled);await send(admin,firstId).evaluate(node=>node.click());await delay(300);
   check('disabled list cannot issue another operation during uncertainty',invitePosts.filter(row=>row.assessmentId===faultId).length===1);
   await admin.reload();const pending=await until(()=>outbox(admin),rows=>rows.some(item=>item.body.operationId===operationId),'RELOAD_ORIGINAL_ID');check('refresh keeps exactly the original uncertain operation',pending.length===1&&pending[0].body.operationId===operationId&&pending[0].status==='uncertain');
   release();await settled(admin);await openAssessment(admin,faultId);await installMotion(admin);await openInvites(admin,'uncertain-confirmed-open');await state(admin,firstId,'pending');
   const finalInvitations=(await workspace(admin)).invitations.filter(row=>row.assessmentId===faultId&&row.toMemberId===firstId);check('original receipt recovery produces one invitation and no repost',finalInvitations.length===1&&invitePosts.filter(row=>row.assessmentId===faultId).length===1);faults.push({type:'committed_response_lost',assessmentId:faultId,operationId,committed,postCount:invitePosts.filter(row=>row.assessmentId===faultId).length,recovered:true});await closeInvites(admin,'uncertain-confirmed-close');
  }finally{release();await context.unroute('**/api/tgmd/collaboration/commands',postHandler);await context.unroute('**/api/tgmd/collaboration/commands/reconcile',reconcileHandler);}
 }
 check('original classroom list preserved',JSON.stringify((await api(admin,'/api/online/workspace')).classes??[])===originalClassrooms);
 check('no unexpected browser errors',errors.length===0);check('no external requests',externalRequests.length===0);report.ok=true;
}catch(error){report.ok=false;report.failure=redact(error?.message??'INVITES_FAILED').slice(0,1000);for(const[role,page]of Object.entries(pages)){if(await page.getByTestId('teacher-login-password').count().catch(()=>0))await page.getByTestId('teacher-login-password').fill('').catch(()=>{});await page.screenshot({path:resolve(output,'failure-'+role+'.png')}).catch(()=>{});}process.exitCode=1;
}finally{report.finishedAt=new Date().toISOString();await writeFile(resolve(output,'report.json'),JSON.stringify(report,null,2)+'\n');await browser.close();console.log(JSON.stringify({ok:report.ok,checks:checks.length,output,publicSmoke,certificateVerified:report.certificateVerified,...(report.failure?{failure:report.failure}:{})}));}
