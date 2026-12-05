import { createRequire } from 'node:module';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot, hash } from './files.mjs';
import { buildM021, createM021Server } from './m021-demo.mjs';
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const out = resolve(appRoot, 'evidence/m021-r3'); await mkdir(out, { recursive: true });
const manifest = await buildM021(), {server} = await createM021Server(); await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin = `http://127.0.0.1:${server.address().port}`;
const report = {sha256:manifest.sha256,checks:[],errors:[],external:[],boundaries:['Browser emulation only. No real microphone, files, ASR, storage or phone evidence.']};
const check=(name,pass,details)=>{report.checks.push({name,pass,details});if(!pass)console.log('FAIL '+name+' '+JSON.stringify(details));};
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
const context=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'});
await context.addInitScript(()=>{ window.effectCalls=[]; for(const [host,key] of [[window,'fetch'],[window,'WebSocket'],[window,'Audio'],[window,'MediaRecorder'],[indexedDB,'open']]){try{Object.defineProperty(host,key,{value:()=>{window.effectCalls.push(key);throw new Error('Forbidden demo effect: '+key);}});}catch{}} if(navigator.mediaDevices)navigator.mediaDevices.getUserMedia=()=>{window.effectCalls.push('microphone');return Promise.reject(new Error('Forbidden'));}; });
const page=await context.newPage();page.setDefaultTimeout(5000);page.on('pageerror',e=>report.errors.push(e.stack));page.on('request',r=>{if(!r.url().startsWith(origin))report.external.push(r.url());});
const goto=async scene=>{await page.goto(origin+'/?scenario='+scene);await page.waitForTimeout(70);};
const shot=async name=>page.screenshot({path:resolve(out,name+'.png')});
try{
  await goto('normal'); check('launch',await page.getByTestId('observation-page').isVisible());
  check('compact card entry',await page.getByTestId('details-r1').getAttribute('aria-label')==='第 1 条原文与历史' && !(await page.locator('body').innerText()).includes('查看处理历史'));
  await shot('observation');
  await page.getByTestId('edit-r2').click();check('edit immediate focus',await page.getByTestId('record-text-input').evaluate(e=>document.activeElement===e));
  const before=await page.locator('[data-record-id="r2"]').textContent();
  await page.getByTestId('record-text-input').fill('虚构修改：学生主动传球。');
  await page.evaluate(()=>{document.querySelector('[data-testid="observation-records"]').scrollTop=10000;});
  await page.getByTestId('save-record-text').click();await page.getByTestId('m021-dialog').waitFor({state:'detached'});
  const v=await page.locator('[data-record-id="r2"]').evaluate(e=>{const r=e.getBoundingClientRect(),list=e.parentElement.getBoundingClientRect();return {highlight:e.classList.contains('m021-just-edited'),visible:r.top>=list.top-1&&r.top<list.bottom,focus:document.activeElement===e,text:e.textContent};});
  check('saved edit reveals exact card',v.highlight&&v.visible&&v.focus&&v.text.includes('虚构修改'),v);await shot('edit-revealed');
  await page.getByTestId('details-r2').click();check('raw and history retained',(await page.getByTestId('m021-dialog').textContent()).includes('学生练习接球后')&&(await page.getByTestId('m021-dialog').textContent()).includes('虚构修改'));await page.getByTestId('dialog-close').click();
  await page.getByTestId('undo-record').click();await page.getByTestId('choose-undo-r2').click();await page.getByTestId('m021-dialog').waitFor({state:'detached'});
  check('undo chooses and directly executes',await page.locator('[data-record-id="r2"]').getAttribute('data-revoked')==='true');
  await page.getByTestId('restore-record').click();await page.getByTestId('choose-restore-r2').click();await page.getByTestId('m021-dialog').waitFor({state:'detached'});check('restore directly executes',await page.locator('[data-record-id="r2"]').getAttribute('data-revoked')==='false');
  for(const scene of ['edit-fail','edit-conflict']){await goto(scene);await page.getByTestId('edit-r1').click();await page.getByTestId('record-text-input').fill('失败时保留这份输入');await page.getByTestId('save-record-text').click();await page.waitForTimeout(450);check(scene+' retains editor and avoids highlight',await page.getByTestId('m021-dialog').isVisible()&&await page.getByTestId('record-text-input').inputValue()==='失败时保留这份输入'&&await page.locator('.m021-just-edited').count()===0);}
  await goto('undo-conflict');await page.getByTestId('undo-record').click();await page.getByTestId('choose-undo-r1').click();await page.waitForTimeout(450);check('stale undo does not falsely succeed',await page.getByTestId('m021-dialog').isVisible()&&await page.locator('[data-record-id="r1"]').getAttribute('data-revoked')==='false');
  await goto('manual');await page.getByTestId('end-observation').click();check('pending blocks same end dialog',await page.getByTestId('confirm-end').isDisabled()&&await page.getByTestId('end-pending-p4').isVisible());await shot('end-pending');await page.getByTestId('end-pending-p4').click();await page.getByTestId('manual-p4').click();await page.getByTestId('record-text-input').fill('虚构手动原文');await page.getByTestId('save-record-text').click();await page.getByTestId('m021-dialog').waitFor({state:'detached'});check('manual creates visible formal card',await page.getByTestId('edit-p4').isVisible());
  await goto('missing');await page.getByTestId('manual-p4').click();await page.getByTestId('record-text-input').fill('无原音手动输入');check('missing audio requires acknowledgement',await page.getByTestId('save-record-text').isDisabled());await page.getByTestId('missing-audio-confirm').check();check('missing audio explicit choice enables save',await page.getByTestId('save-record-text').isEnabled());
  await goto('end-fail');await page.getByTestId('end-observation').click();await page.getByTestId('cancel-end').click();check('cancel end keeps observing',await page.getByTestId('observation-page').isVisible());
  await page.getByTestId('end-observation').click();await page.getByTestId('confirm-end').click();await page.waitForTimeout(450);check('failed end stays recoverable',await page.getByTestId('m021-dialog').isVisible()&&await page.getByTestId('observation-page').isVisible());await page.getByTestId('confirm-end').click();await page.getByTestId('export-page').waitFor();check('confirmed end goes directly to export',await page.getByTestId('export-page').isVisible());
  await page.getByTestId('export-close').click();check('close export reaches ended landing',await page.getByTestId('ended-title').isVisible()&&await page.getByTestId('new-class').isVisible());await page.getByTestId('continue-export').click();
  check('export one visible button per card',await page.locator('.m021-export-card').evaluateAll(cards=>cards.every(c=>[...c.querySelectorAll('button')].filter(b=>b.getBoundingClientRect().height).length===1)));
  check('export audio and confirmation initially gated',await page.getByTestId('export-audio').isDisabled()&&await page.getByTestId('export-confirm').isDisabled());
  await page.getByTestId('export-ledger').click();await page.waitForTimeout(700);await page.getByTestId('export-audio').click();await page.waitForTimeout(700);check('dual handoff enables user confirmation',await page.getByTestId('export-confirm').isEnabled());await shot('export');
  await page.getByTestId('export-confirm').click();await page.waitForTimeout(700);await page.getByTestId('export-cleanup').click();await page.getByTestId('cleanup-cancel').click();check('cleanup cancellation retains data',await page.locator('[data-testid="export-card-cleanup"]').getAttribute('data-phase')==='ready');
  await page.getByTestId('export-cleanup').click();await page.getByTestId('cleanup-confirm').click();await page.getByTestId('m021-dialog').waitFor({state:'detached'});check('explicit cleanup completes',await page.getByTestId('export-card-cleanup').getAttribute('data-phase')==='done');
  check('cleanup disables original audio redownload',await page.getByTestId('export-audio').isDisabled());
  await page.getByTestId('export-close').click();await page.getByTestId('new-class').click();check('new class reaches home',await page.getByTestId('home-shell').isVisible());
  for(const scene of ['export-fail','export-unknown','export-conflict']){await goto(scene);await page.getByTestId('export-ledger').click();await page.waitForTimeout(700);check(scene+' remains actionable',await page.getByTestId('export-ledger').isEnabled());}
  await goto('empty');await page.getByTestId('record-button').click();await page.waitForTimeout(800);const initial=await page.getByTestId('record-button').boundingBox();
  await page.getByTestId('record-button').press('Space',{delay:1150});await page.waitForTimeout(550);check('normal hold creates one card',await page.locator('.m021-card').count()===1);const after=await page.getByTestId('record-button').boundingBox();check('record button stable across new card',initial.y===after.y&&initial.height===after.height,{initial,after});
  const total=await page.locator('.m021-card').count();await page.getByTestId('record-button').press('Space',{delay:250});await page.waitForTimeout(500);check('short hold does not create pending or record',await page.locator('.m021-card').count()===total);
  const box=await page.getByTestId('record-button').boundingBox();await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.waitForTimeout(1000);await page.mouse.move(box.x+box.width/2,box.y-30);await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.up();await page.waitForTimeout(450);check('slide out and reenter cannot resume',await page.locator('.m021-card').count()===total);
  await goto('slow-start');await page.getByTestId('record-button').click();await page.waitForTimeout(800);await page.getByTestId('record-button').press('Space',{delay:200});await page.waitForTimeout(1600);check('release before begin ignores late startup',await page.locator('.m021-card').count()===0&&await page.getByTestId('recorder').getAttribute('data-phase')==='ready');
  await goto('cancel-fail');await page.getByTestId('record-button').click();await page.waitForTimeout(800);await page.getByTestId('record-button').press('Space',{delay:210});await page.waitForTimeout(200);check('cancel cleanup failure is actionable',await page.getByTestId('recorder').getAttribute('data-phase')==='cancel-error');await page.getByTestId('record-button').click();await page.waitForTimeout(200);check('retry cancellation recovers',await page.getByTestId('recorder').getAttribute('data-phase')==='ready');
  check('demo never calls effects',await page.evaluate(()=>effectCalls.length===0));
  await goto('permission');await page.getByTestId('record-button').click();await page.waitForTimeout(800);check('preparation failure visibly explained',await page.getByTestId('observation-feedback').isVisible()&&(await page.getByTestId('observation-feedback').textContent()).includes('权限'));await page.getByTestId('record-button').click();await page.waitForTimeout(800);check('preparation retry',await page.getByTestId('recorder').getAttribute('data-phase')==='ready');
  await goto('manual');await page.getByTestId('retry-p4').click();await page.getByTestId('retry-confirm').click();await page.getByTestId('m021-dialog').waitFor({state:'detached'});check('pending retry retained',await page.getByTestId('edit-p4').isVisible());
  await goto('manual');await page.getByTestId('rerecord-p4').click();await page.getByTestId('record-button').click();await page.waitForTimeout(800);await page.getByTestId('record-button').press('Space',{delay:1200});await page.waitForTimeout(450);check('rerecord retains record identity',await page.getByTestId('edit-p4').isVisible()&&await page.locator('.m021-card').count()===4);

  // Real shared gesture component with a controlled adapter/clock, including late callbacks.
  await goto('empty');
  const boundaryResults=await page.evaluate(async()=>{
    const {createM021Recorder}=await import('./m021-recorder.js');const results=[];
    for(const [ms,reason] of [[799,'release'],[800,'release'],[801,'release'],[25000,'release'],[1000,'interrupt']]){
      let clock=100, calls=[];const adapter={prepare:async()=>{},begin:async()=>({startedAt:clock}),cancel:async id=>calls.push(['cancel',id]),finish:async(id,d,outcome,r)=>calls.push(['finish',d,outcome,r]),interrupt:async()=>{}};
      const rec=createM021Recorder({adapter,now:()=>clock});document.body.append(rec.element);await rec.prepare();rec.button.dispatchEvent(new KeyboardEvent('keydown',{key:' ',bubbles:true}));await Promise.resolve();clock+=ms;
      if(reason==='interrupt')await rec.interrupt();else rec.button.dispatchEvent(new KeyboardEvent('keyup',{key:' ',bubbles:true}));await Promise.resolve();await Promise.resolve();results.push({ms,reason,calls});rec.destroy();rec.element.remove();
    }return results;
  });
  for(const r of boundaryResults)check(`shared gesture ${r.ms} ${r.reason}`,r.calls.length===1&&(r.ms<800?r.calls[0][0]==='cancel':r.calls[0][0]==='finish'&&r.calls[0][2]===(r.ms>=25000||r.reason==='interrupt'?'review':'save')),r.calls);
  const races=await page.evaluate(async()=>{
    const {createM021Recorder}=await import('./m021-recorder.js');let start,clean,clock=100,calls=[];
    const rec=createM021Recorder({now:()=>clock,adapter:{prepare:async()=>{},begin:()=>new Promise(r=>{start=r;}),cancel:()=>{calls.push('cancel');return new Promise(r=>{clean=r;});},finish:async()=>calls.push('finish'),interrupt:async()=>{}}});document.body.append(rec.element);await rec.prepare();
    const key=type=>rec.button.dispatchEvent(new KeyboardEvent(type,{key:' ',bubbles:true}));key('keydown');key('keyup');key('keydown');const whileCleanup=rec.getState().phase;start({startedAt:100});await Promise.resolve();const afterLate=rec.getState().phase;clean();await Promise.resolve();await Promise.resolve();const final=rec.getState().phase;rec.destroy();rec.element.remove();return{calls,whileCleanup,afterLate,final};
  });check('cleanup lock blocks early reentry and late begin',races.calls.length===1&&races.whileCleanup==='cancelled'&&races.afterLate==='cancelled'&&races.final==='ready',races);

  // All view sizes use real rendered layout; small viewport is not evidence of a real keyboard.
  for(const [width,height,font] of [[320,568,100],[390,844,100],[430,932,100],[768,1024,100],[844,390,100],[390,450,100],[390,844,200],[844,390,200]]){
    await page.setViewportSize({width,height});
    for(const scene of ['normal','manual','export','long']){
      await goto(scene);if(font===200)await page.evaluate(()=>document.documentElement.style.fontSize='200%');
      let ids=['record-button','end-observation'];
      if(scene==='normal'){await page.getByTestId('edit-r1').click();ids=['record-text-input','save-record-text','dialog-close'];}
      if(scene==='manual'){await page.getByTestId('manual-p4').click();ids=['record-text-input','save-record-text'];}
      if(scene==='export')ids=['export-cleanup','export-close'];
      if(scene==='long'){await page.getByTestId('undo-record').click();ids=['choose-undo-r24','dialog-close'];}
      const bounds=[];
      for(const id of ids){await page.getByTestId(id).scrollIntoViewIfNeeded();bounds.push(await page.getByTestId(id).evaluate(e=>{const r=e.getBoundingClientRect(),h=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return{id:e.dataset.testid,x:r.x,y:r.y,right:r.right,bottom:r.bottom,reachable:!!h&&(e===h||e.contains(h))};}));}
      check(`layout ${scene} ${width}x${height} font${font}`,await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)&&bounds.every(r=>r.x>=0&&r.right<=width+1&&r.y>=0&&r.bottom<=height+1&&r.reachable),bounds);
      if([320,390].includes(width)&&font===100)await shot(`layout-${scene}-${width}-${height}-${font}`);
    }
  }
  await page.setViewportSize({width:390,height:844});await page.emulateMedia({reducedMotion:'no-preference'});
  for(const [scene,id] of [['manual','manual-p4'],['normal','edit-r1'],['normal','undo-record']]){
    await goto(scene);await page.getByTestId(id).click();await page.waitForTimeout(50);
    check(`single trigger owner ${id}`,await page.getByTestId(id).evaluate(e=>getComputedStyle(e).opacity==='0')&&await page.locator('.press-copy').count()===0);
    await page.waitForTimeout(500);await shot('motion-'+id);await page.getByTestId('dialog-close').click();await page.waitForTimeout(550);check(`close restores trigger ${id}`,await page.getByTestId(id).evaluate(e=>getComputedStyle(e).opacity==='1')&&await page.locator('dialog').count()===0);
  }
  await goto('normal');await page.getByTestId('edit-r1').click();await page.waitForTimeout(500);await page.getByTestId('save-record-text').focus();await page.keyboard.press('Tab');check('modal focus stays inside',await page.evaluate(()=>document.querySelector('dialog').contains(document.activeElement)));await page.keyboard.press('Escape');await page.waitForTimeout(550);
  await goto('normal');await page.getByTestId('edit-r1').click();await page.waitForTimeout(35);await page.getByTestId('dialog-close').evaluate(b=>b.click());await page.waitForTimeout(550);check('reverse opening cleans all layers',await page.locator('dialog,.obs-history-morph-icons,.press-copy').count()===0);
  await goto('normal');await page.getByTestId('edit-r1').click();await page.waitForTimeout(500);await page.mouse.click(3,800);await page.waitForTimeout(550);check('outside closes without triggering recording',await page.locator('dialog').count()===0&&await page.getByTestId('recorder').getAttribute('data-phase')==='unprepared');
  await goto('home');await page.getByTestId('intro-skip').click();await page.getByTestId('observer-input').fill('虚构观察员');await page.getByTestId('target-input').fill('虚构蓝3');await page.getByTestId('start-button').click();await page.waitForTimeout(2900);check('home transition preserved',await page.getByTestId('observation-page').isVisible()&&await page.locator('.flight-layer,.incoming-page').count()===0);
  const response=await fetch(origin);check('headers prohibit microphone and connections',response.headers.get('permissions-policy').includes('microphone=()')&&response.headers.get('content-security-policy').includes("connect-src 'none'"));
  check('no external request',report.external.length===0,report.external);
  for(const dir of ['dist-m020','dist-m020-local','dist-m019-local']){const old=JSON.parse(await readFile(resolve(appRoot,dir,'build-manifest.json'),'utf8'));let valid=true;for(const [file,sha]of Object.entries(old.files))if(hash(await readFile(resolve(appRoot,dir,file)))!==sha)valid=false;check('accepted snapshot '+dir,valid,old.sha256);}
}catch(e){report.errors.push(e.stack);}
finally{await browser.close();await new Promise(r=>server.close(r));report.passed=report.checks.every(c=>c.pass)&&!report.errors.length;await writeFile(resolve(out,'browser-results.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({passed:report.passed,checks:report.checks.length,failures:report.checks.filter(c=>!c.pass),errors:report.errors}));if(!report.passed)process.exitCode=1;}

