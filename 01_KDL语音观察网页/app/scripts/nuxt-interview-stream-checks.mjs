import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fetchFixtureRoute} from './fixture-route-fetch.mjs';
import {checkTimelineMenus,checkLiveTimeline} from './nuxt-interview-timeline-checks.mjs';
import {installInterviewProbe,createLocal,openInterview,waitPhase,waitLocalReviewDeck,settled} from './nuxt-interview-checks.mjs';

async function closeVisit(frame){for(let i=0;i<3&&await frame.getByTestId('interview-dialog').count();i++){await frame.getByTestId('interview-close').click();await frame.page().waitForTimeout(550);}await frame.getByTestId('interview-dialog').waitFor({state:'detached'});}
async function openManualEditor(frame){if(await frame.getByTestId('interview-materials').count())await frame.getByTestId('interview-materials').click();if(!await frame.getByTestId('interview-menu-add').isVisible())await frame.getByTestId('interview-dialog').locator('.simple-tools > summary').click();await frame.getByTestId('interview-menu-add').click();}

/** Read-only probe of real canonical stores. No app imports or fabricated writes. */
async function readCanonical({classId,id}){
  if(!(await indexedDB.databases()).some(row=>row.name==='kdl-interview-stream-v1'))return null;
  const db=await new Promise((resolve,reject)=>{const request=indexedDB.open('kdl-interview-stream-v1');request.onupgradeneeded=()=>{request.transaction.abort();reject(Error('unexpected database creation'));};request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
  const get=(name)=>new Promise((resolve,reject)=>{const request=db.transaction(name).objectStore(name).getAll();request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
  try{const session=(await get('sessions')).find(row=>row.id===id&&row.classId===classId);if(!session)return null;
    const belongs=row=>row.scope===session.scope&&row.interviewId===id,segments=(await get('segments')).filter(belongs),turns=(await get('turns')).filter(belongs),rows=(await get('blocks')).filter(belongs).sort((a,b)=>a.sequence-b.sequence);
    const hash=async bytes=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(v=>v.toString(16).padStart(2,'0')).join('');
    const blocks=await Promise.all(rows.map(async({pcm,...row})=>({...row,bytes:pcm.byteLength,actualHash:await hash(pcm)})));
    return {session,segments,turns,blocks,receipts:(await get('receipts')).filter(belongs)};
  }finally{db.close();}
}
export async function runNuxtInterviewChecks({frame,output,check,fixture}){
  const page=frame.page(),context=page.context(),origin=new URL(frame.url()).origin,directory=resolve(output,'nuxt-interview-stream');await mkdir(directory,{recursive:true});
  const report={scope:'BUILT_NUXT_NATIVE_SYNTHETIC_MIC_IDB_HTTPS_WSS_SQLITE_NO_CLOUD',checks:[],requests:[],errors:[]};let localId,localClass,onlineId,loseState;
  const verify=(name,value)=>{report.checks.push({name,passed:!!value});check('Nuxt stream: '+name,value);assert.ok(value,name);};
  const read=(classId,id)=>frame.evaluate(readCanonical,{classId,id});
  const until=async fn=>{for(let n=0;n<500;n++){const value=await fn();if(value)return value;await page.waitForTimeout(40);}throw Error('canonical source did not settle');};
  const onError=error=>report.errors.push(error.message),onRequest=request=>{const url=new URL(request.url());if(!url.pathname.startsWith('/api/'))return;let data;try{data=request.postDataJSON();}catch{}report.requests.push({path:url.pathname,method:request.method(),action:data?.action,command:data?.command,operationId:data?.operationId,state:data?.payload?.state});};
  page.on('pageerror',onError);page.on('request',onRequest);
  try{
    await page.setViewportSize({width:390,height:844});await page.addInitScript(installInterviewProbe);await frame.evaluate(installInterviewProbe);
    await frame.goto(origin+'/app/?compatibility=1');await frame.getByTestId('pilot-class-list').waitFor();await frame.getByTestId('pilot-candidates').click();await frame.getByTestId('pilot-candidate-names').fill('虚构蓝07、虚构红03');await frame.getByTestId('pilot-candidate-save').click();await frame.getByTestId('pilot-candidate-editor').waitFor({state:'detached'});
    localClass=await createLocal(frame,'连续PCM隔离访谈');localId=await openInterview(frame);
    await checkTimelineMenus({frame,verify,directory});
    const before=await frame.evaluate(()=>({gum:window.__nuxtInterviewProbe.gumCalls,native:window.__nuxtInterviewProbe.recorders.length}));
    await frame.getByTestId('interview-start').click();await waitPhase(frame,'recording');
    await frame.getByTestId('interview-stop').waitFor({timeout:1500});
    await frame.evaluate(()=>{window.streamRecorderNode=document.querySelector('[data-testid="interview-recorder"]');window.streamStopNode=document.querySelector('[data-testid="interview-stop"]');});
    await page.waitForTimeout(6200);verify('recording passes six seconds without resetting capture controls',await frame.getByTestId('interview-dialog').getAttribute('data-recording-phase')==='recording');
    await page.waitForTimeout(2200);verify('eight-second capture stays active with stable recorder and button nodes',await frame.evaluate(()=>window.streamRecorderNode===document.querySelector('[data-testid="interview-recorder"]')&&window.streamStopNode===document.querySelector('[data-testid="interview-stop"]')));
    verify('PCM engine opens one mic and no second native encoder',await frame.evaluate(value=>window.__nuxtInterviewProbe.gumCalls===value.gum+1&&window.__nuxtInterviewProbe.recorders.length===value.native,before));
    await frame.getByTestId('interview-pause').click();await waitPhase(frame,'paused');let saved=await read(localClass,localId);
    verify('pause saves continuous canonical blocks and exact sample duration',saved.blocks.length>=35&&saved.blocks.every((row,i)=>row.sequence===i+1&&row.actualHash===row.sha256&&row.bytes===row.sampleCount*2)&&saved.session.durationMs*16===saved.blocks.reduce((sum,row)=>sum+row.sampleCount,0));
    await frame.getByTestId('interview-resume').click();await waitPhase(frame,'recording');await page.waitForTimeout(800);await frame.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide')));await waitPhase(frame,'interrupted');
    saved=await read(localClass,localId);verify('page interruption is retained in the same interview and needs explicit continue',saved.segments.length===2&&saved.session.interruptions.some(row=>row.reason==='INTERVIEW_PAGE_HIDDEN'));
    await frame.getByTestId('interview-resume').click();await waitPhase(frame,'recording');await page.waitForTimeout(700);
    await frame.evaluate(()=>{const original=IDBObjectStore.prototype.add;window.streamQuotaOriginal=original;IDBObjectStore.prototype.add=function(value,...args){if(this.name==='blocks')throw new DOMException('fictional quota fault','QuotaExceededError');return original.call(this,value,...args);};});
    await frame.getByTestId('interview-stop').click();await waitPhase(frame,'save_failed');verify('quota failure keeps an exportable unsaved tail',await frame.getByTestId('interview-export-pending').isVisible());
    for(const width of [320,390,430]){await page.setViewportSize({width,height:720});await page.waitForTimeout(100);const fits=await frame.getByTestId('interview-dialog').evaluate(dialog=>{const inside=node=>{const b=node.getBoundingClientRect();return b.width>0&&b.height>0&&b.left>=-1&&b.right<=innerWidth+1&&b.top>=-1&&b.bottom<=innerHeight+1;};return document.documentElement.scrollHeight<=innerHeight+1&&document.documentElement.scrollWidth<=innerWidth+1&&inside(dialog)&&['interview-retry-save','interview-export-pending','interview-close'].every(id=>inside(dialog.querySelector('[data-testid="'+id+'"]')));});verify('save recovery controls remain reachable at '+width+'px',fits);await page.screenshot({path:resolve(directory,'quota-'+width+'.png')});}await page.setViewportSize({width:390,height:844});
    await frame.evaluate(()=>{IDBObjectStore.prototype.add=window.streamQuotaOriginal;});await frame.getByTestId('interview-retry-save').click();await waitPhase(frame,'stopped');
    saved=await read(localClass,localId);verify('retry saves the original tail without duplicate block identities',new Set(saved.blocks.map(row=>row.id)).size===saved.blocks.length&&saved.blocks.every(row=>row.actualHash===row.sha256)&&saved.segments.length===3);
    await openManualEditor(frame);await frame.getByTestId('interview-turn-text').fill('虚构人工原话');await frame.getByTestId('interview-turn-save').click();await frame.getByTestId('interview-turn-text').waitFor({state:'detached'});
    let turn=(await read(localClass,localId)).turns[0];await frame.getByTestId('interview-close').click();await frame.getByTestId('interview-turn-'+turn.id).click();await frame.getByTestId('interview-revise-text').fill('虚构人工修订');await frame.getByTestId('interview-revise-save').click();await frame.getByTestId('interview-revise-text').waitFor({state:'detached'});turn=(await read(localClass,localId)).turns[0];
    verify('manual text and revision survive without inventing an audio range',turn.manualOriginal.text==='虚构人工原话'&&turn.effectiveText==='虚构人工修订'&&turn.audio===null&&turn.chunkIds.length===0);
    await openManualEditor(frame);await frame.getByTestId('interview-turn-text').fill('虚构第二句');await frame.getByTestId('interview-turn-save').click();await frame.getByTestId('interview-turn-text').waitFor({state:'detached'});
    await frame.getByTestId('interview-close').click();
    const pending=frame.getByTestId('speaker-review-pending'), review=frame.getByTestId('speaker-review');
    await pending.waitFor();await until(async()=>/2\s*句/.test(await pending.textContent()));
    verify('finished local interview counts saved manual speech even with no sound classification',/2\s*句/.test(await pending.textContent()));
    await pending.click();await review.waitFor();const firstQuote=await review.locator('.quote').innerText();
    await review.getByRole('button',{name:'我（访谈老师）'}).click();
    await frame.waitForFunction(text=>{const quote=document.querySelector('[data-testid="speaker-review"] .quote');return quote&&quote.textContent!==text;},firstQuote);
    verify('confirm immediately advances within the open review sheet',(await review.locator('.eyebrow').innerText()).includes('1 句'));
    await frame.getByTestId('speaker-undo').click();await frame.waitForFunction(()=>document.querySelector('[data-testid="speaker-review"] .eyebrow')?.textContent.includes('2 句'));
    await frame.getByTestId('speaker-skip').click();await frame.getByTestId('interview-sheet').waitFor({state:'detached'});await pending.click();
    await frame.getByTestId('speaker-skip').click();verify('skip advances and leaves both pending',await review.locator('.quote').innerText()!==firstQuote&&(await review.locator('.eyebrow').innerText()).includes('2 句'));
    await page.screenshot({path:resolve(directory,'speaker-queue.png')});await review.getByRole('button',{name:'我（访谈老师）'}).click();await frame.getByTestId('interview-sheet').waitFor({state:'detached'});
    await until(async()=>/1\s*句/.test(await pending.textContent()));
    verify('last confirmation closes and preserves the skipped sentence',(await pending.innerText()).includes('1 句')&&(await read(localClass,localId)).turns.filter(t=>t.identity).length===1);
    await pending.click();verify('reopening the queue returns to the skipped sentence',await review.locator('.quote').innerText()===firstQuote);await review.locator('[data-person^="student:"]').first().click();await pending.waitFor({state:'detached'});
    await frame.getByTestId('interview-sheet').waitFor({state:'detached'});await frame.getByTestId('speaker-undo').click();await pending.waitFor();
    verify('undoing a confirmed sentence puts it back in the queue',(await pending.innerText()).includes('1 句'));
    await frame.getByTestId('interview-materials').click();const audio=frame.getByTestId('interview-recordings').locator('audio').first();await audio.waitFor();await frame.waitForFunction(()=>{const node=document.querySelector('[data-testid="interview-recordings"] audio');return node?.readyState>=1&&Number.isFinite(node.duration);});verify('canonical WAV loads exact duration in the native browser player',await audio.evaluate(node=>node.duration>7&&!node.error));
    const prior=await read(localClass,localId);await page.screenshot({path:resolve(directory,'local-source.png')});await page.reload();await waitLocalReviewDeck(frame);verify('page reload does not automatically acquire a microphone',await frame.evaluate(()=>window.__nuxtInterviewProbe.gumCalls===0));
    await frame.locator('.pilot-local-workbench [data-action="continue"]').click();await frame.getByTestId('fusion-workspace').waitFor();await openInterview(frame);await waitPhase(frame,'stopped');const recovered=await read(localClass,localId);
    verify('reopening preserves canonical hashes and original/manual text',JSON.stringify(recovered.blocks)===JSON.stringify(prior.blocks)&&JSON.stringify(recovered.turns)===JSON.stringify(prior.turns));
    const texts=['同一声音第一次说。','另一位学生发言。','同一声音再次说。','重新连接后的声音。'], labels=['fictional-first:role:1','fictional-first:role:2','fictional-first:role:1','fictional-second:role:1'];
    for(const [i,text] of texts.entries()){
      await openManualEditor(frame);await frame.getByRole('textbox',{name:'本次声音标签'}).fill(labels[i]);
      await frame.getByTestId('interview-turn-text').fill(text+'传球时先观察同伴，再决定跑位。'.repeat(3));await frame.getByTestId('interview-turn-save').click();await frame.getByTestId('interview-turn-text').waitFor({state:'detached'});
    }
    await frame.getByTestId('interview-close').click();
    const additions=(await read(localClass,localId)).turns, chosen=texts.map(text=>additions.find(t=>t.effectiveText.startsWith(text)));
    const labelFor=id=>frame.locator('article.conversation-group').filter({has:frame.getByTestId('interview-turn-'+id)}).locator('.speaker-label');
    await labelFor(chosen[0].id).click();await review.waitFor();
    const boxes=review.getByRole('checkbox');
    const selectOrigin=async()=>{
      if(await boxes.count()){
        for(const box of await boxes.all())await box.uncheck();
        await review.locator('label').filter({hasText:texts[0]}).getByRole('checkbox').check();
      }
    };
    await selectOrigin();
    await review.getByRole('button',{name:'我（访谈老师）'}).click();
    if(await frame.getByTestId('speaker-batch-save').count())await frame.getByTestId('speaker-batch-save').click();
    await frame.getByTestId('interview-sheet').waitFor({state:'detached'});
    await labelFor(chosen[0].id).scrollIntoViewIfNeeded();await page.waitForTimeout(300);
    const scroll=frame.getByTestId('interview-live-transcript');
    // Automation can scroll the label into view again as preceding groups settle.
    // Capture the reader's position at the actual opening click, before Vue handles it.
    await labelFor(chosen[0].id).evaluate(button=>button.addEventListener('click',()=>{
      const timeline=button.closest('[data-testid="interview-live-transcript"]');
      timeline.dataset.openScroll=JSON.stringify({top:timeline.scrollTop,available:timeline.scrollHeight-timeline.clientHeight});
    },{capture:true,once:true}));
    await labelFor(chosen[0].id).click();await selectOrigin();await frame.getByTestId('speaker-related').click();
    const relatedBox=review.locator('label').filter({hasText:texts[2]}).getByRole('checkbox');
    verify('related candidates include only the exact original voice and require explicit selection',(await frame.getByTestId('speaker-related').innerText()).includes('（1）')&&await relatedBox.count()===1&&!await relatedBox.isChecked()&&!await review.locator('label').filter({hasText:texts[3]}).count());
    await frame.getByTestId('interview-sheet-close').click();await frame.getByTestId('interview-sheet').waitFor({state:'detached'});
    const beforeScroll=await scroll.evaluate(e=>JSON.parse(e.dataset.openScroll));
    const returnedTop=await scroll.evaluate(e=>e.scrollTop);
    report.speakerReturnScroll={...beforeScroll,returned:returnedTop};
    verify('return from speaker selection preserves a scrollable timeline position',beforeScroll.available>40&&Math.abs(returnedTop-beforeScroll.top)<3);
    await labelFor(chosen[0].id).click();await selectOrigin();await frame.getByTestId('speaker-related').click();await relatedBox.check();await review.locator('[data-person^="student:"]').first().click();await frame.getByTestId('speaker-batch-save').click();await frame.getByTestId('interview-sheet').waitFor({state:'detached'});
    const applied=(await read(localClass,localId)).turns;
    verify('explicit same-voice selection changes just those two turns and excludes the reconnected voice',[0,2].every(i=>applied.find(t=>t.id===chosen[i].id).identity?.kind==='student')&&[1,3].every(i=>!applied.find(t=>t.id===chosen[i].id).identity));
    await frame.getByTestId('speaker-undo').click();
    await until(async()=>{const rows=(await read(localClass,localId)).turns;return rows.find(t=>t.id===chosen[0].id).identity?.kind==='member'&&!rows.find(t=>t.id===chosen[2].id).identity;});
    verify('batch undo restores a mixture of a previously named teacher and an unknown speaker',true);
    await closeVisit(frame);await frame.goto(origin+'/app/?compatibility=1');await frame.getByTestId('online-card-'+fixture.classroom.id).click();await frame.getByTestId('online-own-deck').waitFor();await frame.getByTestId('online-go').click();await frame.getByTestId('fusion-workspace').waitFor();await settled(frame);
    onlineId=await openInterview(frame);await frame.getByTestId('interview-start').click();await waitPhase(frame,'recording');await until(async()=>{const value=await read(fixture.classroom.id,onlineId);return value?.receipts.length>=3;});
    verify('online canonical audio is durably acknowledged through WSS',fixture.interviews.stream.state({actor:fixture.account,classId:fixture.classroom.id,interviewId:onlineId}).receipts.length>=3&&!report.requests.some(row=>row.path==='/api/online/interviews/audio'&&row.method==='PUT'));
    const noiseOnly=await until(async()=>{const value=await read(fixture.classroom.id,onlineId);return value?.turns.some(t=>t.firstFinal?.text==='。')?value:null;});
    verify('punctuation-only final and partial do not create an empty conversation card',await frame.locator('.conversation-group').count()===0&&await frame.getByTestId('interview-partial').count()===0&&(await frame.getByTestId('interview-live-transcript').innerText()).includes('正在聆听'));
    verify('punctuation first text is still saved and acknowledged',noiseOnly.turns.some(t=>t.firstFinal?.text==='。'&&t.effectiveText==='。'));
    await checkLiveTimeline({frame,verify,directory});
    const sourceBeforeNoise=await read(fixture.classroom.id,onlineId);verify('punctuation between different roles stays in canonical source while visible timeline only shows speech',sourceBeforeNoise.turns.filter(t=>['。','？'].includes(t.effectiveText)).length===2&&await frame.locator('.conversation-utterance').count()===2);

    await context.setOffline(true);await page.waitForTimeout(5100);verify('five seconds offline keep capture and local storage active',await frame.getByTestId('interview-dialog').getAttribute('data-recording-phase')==='recording');await context.setOffline(false);
    let dropped=false;loseState=async route=>{let value;try{value=route.request().postDataJSON();}catch{}if(!dropped&&value?.action==='setState'&&value.payload?.interviewId===onlineId&&value.payload.state==='completed'){const response=await fetchFixtureRoute(route,origin,{...await route.request().allHeaders(),origin,'sec-fetch-site':'same-origin'});assert.ok(response.ok());dropped=true;await route.abort('failed');}else await route.continue();};
    await page.route('**/api/online/interviews',loseState);await frame.getByTestId('interview-stop').click();await waitPhase(frame,'stopped');await until(()=>dropped);
    const onlineSaved=await until(async()=>{const value=await read(fixture.classroom.id,onlineId);return value&&value.receipts.length===value.blocks.length?value:null;});
    verify('reconnection uploads every block once while a lost state receipt preserves stopped audio',onlineSaved.blocks.length>20&&fixture.interviews.interview(fixture.account,fixture.classroom.id,onlineId).completeAudio);
    const originalFinish=report.requests.findLast(row=>row.action==='setState'&&row.state==='completed').operationId;
    await closeVisit(frame);await openInterview(frame);await waitPhase(frame,'stopped');
    await until(async()=>Object.values((await read(fixture.classroom.id,onlineId)).session.onlineSync.operations).some(row=>row.operationId===originalFinish&&row.done));
    verify('reopening reconciles the same stop command and never starts a second visit',report.requests.filter(row=>row.action==='setState'&&row.operationId===originalFinish).length>=2&&report.requests.filter(row=>row.action==='create').length===1);
    verify('reopened saved interview keeps punctuation hidden',!(await frame.locator('.conversation-utterance').allTextContents()).some(t=>['。','？'].includes(t.trim())));
    await openManualEditor(frame);await frame.getByTestId('interview-turn-text').fill('虚构在线人工补充');await frame.getByTestId('interview-turn-save').click();await frame.getByTestId('interview-turn-text').waitFor({state:'detached'});
    const manual=await until(()=>fixture.interviews.interview(fixture.account,fixture.classroom.id,onlineId).turns.find(row=>row.manualOriginal?.text==='虚构在线人工补充'));
    verify('online manual supplement saves without pretending to reference the whole recording',manual.audio===null&&manual.chunkIds.length===0);
    verify('unavailable transcription is independent of successful original saving',!(await frame.getByTestId('interview-retry-save').count())&&await frame.getByTestId('interview-dialog').getAttribute('data-recording-phase')==='stopped');
    await page.screenshot({path:resolve(directory,'online-recovered.png')});verify('actual app journey has no script errors or paid cloud jobs',report.errors.length===0&&!report.requests.some(row=>row.path.startsWith('/api/v1/asr/jobs')&&row.method!=='GET'));
    await closeVisit(frame);await frame.getByTestId('back-workbench').click();await frame.getByTestId('online-section-materials').click();await frame.getByTestId('pilot-material-detail').click();await frame.getByTestId('pilot-tools-interviews').click();await frame.getByTestId('online-interview-open-'+onlineId).click();await frame.getByTestId('online-interviews-view').waitFor();await settled(frame);
    verify('shared timeline also filters saved punctuation records',!(await frame.locator('.conversation-utterance').allTextContents()).some(t=>['。','？'].includes(t.trim())));
    await frame.getByTestId('interview-turn-'+manual.id).click();await frame.getByTestId('online-interview-edit-text').fill('共享访谈真实修订');const sheet=frame.getByTestId('interview-sheet');let bounds=await sheet.boundingBox();await page.mouse.click(bounds.x+12,bounds.y-18);await sheet.waitFor({state:'detached'});
    verify('shared outside dismissal preserves original server statement',fixture.interviews.interview(fixture.account,fixture.classroom.id,onlineId).turns.find(t=>t.id===manual.id).effectiveText==='虚构在线人工补充');
    await frame.getByTestId('interview-turn-'+manual.id).click();verify('shared draft survives outside dismissal',await frame.getByTestId('online-interview-edit-text').inputValue()==='共享访谈真实修订');await frame.getByTestId('online-interview-save-text').click();await sheet.waitFor({state:'detached'});
    let shared=fixture.interviews.interview(fixture.account,fixture.classroom.id,onlineId).turns.find(t=>t.id===manual.id);verify('shared editor persists a real revision and preserves first text',shared.effectiveText==='共享访谈真实修订'&&shared.manualOriginal.text==='虚构在线人工补充');
    const soundTurn=fixture.interviews.interview(fixture.account,fixture.classroom.id,onlineId).turns.find(t=>t.audio && /[\p{L}\p{N}]/u.test(t.effectiveText));
    assert.ok(soundTurn?.audio);
    await frame.locator('.conversation-group').filter({has:frame.getByTestId('interview-turn-'+soundTurn.id)}).locator('.speaker-label').click();
    await review.getByRole('button',{name:'回听这句',exact:true}).first().click();
    const sharedPlayer=review.getByTestId('online-interview-audio').first();
    await frame.waitForFunction(()=>{const a=document.querySelector('[data-testid="speaker-review"] audio');return a && a.readyState>=1 && Number.isFinite(a.duration);});
    const duration=(soundTurn.audio.endMs-soundTurn.audio.startMs)/1000;
    verify('shared replay assembles exactly the chosen utterance from verified PCM blocks',Math.abs(await sharedPlayer.evaluate(a=>a.duration)-duration)<0.03);
    await frame.getByTestId('interview-sheet-close').click();await sheet.waitFor({state:'detached'});
    await frame.getByTestId('interview-speaker-'+manual.id).click();await review.getByRole('button',{name:'我（访谈老师）'}).click();await sheet.waitFor({state:'detached'});
    shared=fixture.interviews.interview(fixture.account,fixture.classroom.id,onlineId).turns.find(t=>t.id===manual.id);
    verify('shared quick assignment saves exactly the original sentence under the teacher',shared.identity?.kind==='member'&&shared.effectiveText==='共享访谈真实修订');
    await frame.getByTestId('speaker-undo').click();await until(()=>!fixture.interviews.interview(fixture.account,fixture.classroom.id,onlineId).turns.find(t=>t.id===manual.id).identity);
    verify('shared undo restores the pending speaker without changing the original statement',(await pending.innerText()).includes('待确认'));
    await frame.getByTestId('online-interview-materials').click();await frame.getByTestId('online-interview-export-audio').waitFor();await page.screenshot({path:resolve(directory,'shared-archive.png')});
    const download=page.waitForEvent('download');await frame.getByTestId('online-interview-export-audio').click();const exported=await download;verify('shared original audio archive downloads',exported.suggestedFilename().endsWith('.zip'));await exported.saveAs(resolve(directory,'fictional-shared-export.zip'));
    report.passed=true;report.local={classId:localClass,id:localId,blocks:prior.blocks.length};report.online={classId:fixture.classroom.id,id:onlineId,blocks:onlineSaved.blocks.length};
  }catch(error){report.failure=error.message;report.visible=await frame.locator('body').innerText().catch(()=>null);report.audio=await frame.locator('[data-testid="interview-recordings"] audio').evaluateAll(rows=>rows.map(node=>({readyState:node.readyState,duration:node.duration,error:node.error?.code,source:node.src}))).catch(()=>[]);await page.screenshot({path:resolve(directory,'failure.png')}).catch(()=>{});throw error;}
  finally{await context.setOffline(false).catch(()=>{});if(loseState)await page.unroute('**/api/online/interviews',loseState).catch(()=>{});await frame.evaluate(()=>{if(window.streamQuotaOriginal)IDBObjectStore.prototype.add=window.streamQuotaOriginal;}).catch(()=>{});page.off('pageerror',onError);page.off('request',onRequest);await writeFile(resolve(directory,'report.json'),JSON.stringify(report,null,2));}
}
