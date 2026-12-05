import {resolve} from 'node:path';
async function outside(frame){const sheet=frame.getByTestId('interview-sheet');const b=await sheet.boundingBox();if(!b||b.y<25)throw Error('No visible outside dismissal area');await frame.page().mouse.click(b.x+12,b.y-18);await sheet.waitFor({state:'detached'});}
export async function checkTimelineMenus({frame,verify,directory}){
 await frame.getByTestId('interview-followup').click();verify('question opens in common dismissible sheet',await frame.getByTestId('interview-followup-status').isVisible());
 await outside(frame);verify('outside tap closes the sheet while keeping visit open',await frame.getByTestId('interview-dialog').isVisible());
 await frame.getByTestId('interview-materials').click();await frame.getByTestId('interview-dialog').locator('.simple-tools > summary').click();await frame.getByTestId('interview-outline-section').click();await frame.getByTestId('interview-outline').fill('你们当时是怎样配合的？');await frame.getByTestId('interview-outline-save').click();await frame.getByTestId('interview-outline').waitFor({state:'detached'});
 verify('archive retains real outline and export actions',await frame.getByTestId('interview-export').isVisible());
 await frame.getByTestId('interview-close').click();await frame.getByTestId('interview-recorder').waitFor();await frame.page().waitForTimeout(550);
 await frame.page().screenshot({path:resolve(directory,'simple-empty.png')});
}
export async function checkLiveTimeline({frame,verify,directory}){
 const page=frame.page();await frame.waitForFunction(()=>document.querySelectorAll('.conversation-utterance').length>=2&&document.querySelector('[data-testid="interview-partial"] p')?.textContent);
 const ids=await frame.locator('.conversation-utterance').evaluateAll(nodes=>nodes.slice(0,2).map(n=>n.dataset.turn));
 await frame.getByTestId('interview-turn-'+ids[0]).click();
 const original=await frame.getByTestId('interview-revise-text').inputValue();
 await frame.getByTestId('interview-revise-text').fill(original+'（未提交草稿）');
 await outside(frame);verify('outside dismissal does not save draft text',!(await frame.getByTestId('interview-turn-'+ids[0]).innerText()).includes('未提交草稿'));
 await frame.getByTestId('interview-turn-'+ids[0]).click();verify('reopening restores the unsubmitted draft',await frame.getByTestId('interview-revise-text').inputValue()===original+'（未提交草稿）');
 await frame.getByTestId('interview-revise-text').fill(original);
 await frame.getByTestId('interview-revise-save').click();
 const sheet=frame.getByTestId('interview-sheet'), review=frame.getByTestId('speaker-review');
 const label=id=>frame.locator('article.conversation-group').filter({has:frame.getByTestId('interview-turn-'+id)}).locator('.speaker-label');
 const teacher=review.getByRole('button',{name:'我（访谈老师）',exact:true}), student=review.locator('[data-person^="student:"]').first();
 await sheet.waitFor({state:'detached'});
 for(const id of ids){
   await label(id).click();
   if(id===ids[0]){
     await frame.getByTestId('speaker-more').click();
     verify('secondary roster contains the unrelated person and never auto-selects a voice',await review.locator('[data-person="unrelated"]').isVisible()&&!await frame.getByTestId('speaker-batch-save').count());
     await page.screenshot({path:resolve(directory,'speaker-single.png')});
   }
   await teacher.click();await sheet.waitFor({state:'detached'});
 }
 verify('consecutive confirmed same speaker uses one bubble',await frame.locator('.conversation-group').count()===1&&await frame.locator('.conversation-group .conversation-utterance').count()===2);
 verify('choosing speakers during capture leaves the microphone running',await frame.getByTestId('interview-dialog').getAttribute('data-recording-phase')==='recording'&&await frame.evaluate(()=>window.__nuxtInterviewProbe.streams.some(s=>s.getAudioTracks().some(t=>t.readyState==='live'))));
 await label(ids[0]).click();
 verify('a merged bubble selects just one sentence by default',await review.locator('input:checked').count()===1);
 await review.getByRole('button',{name:'选中本组'}).click();await student.click();
 const batch=frame.getByTestId('speaker-batch-save');
 verify('batch names the target and exact number before any modification',(await batch.innerText()).includes('2 句')&&await frame.locator('.conversation-group[data-kind="member"]').count()===1);
 await page.screenshot({path:resolve(directory,'speaker-batch.png')});
 for(const viewport of [{width:320,height:568},{width:430,height:720}]){
   await page.setViewportSize(viewport);await page.waitForTimeout(250);
   const fits=await batch.evaluate(button=>{const r=button.getBoundingClientRect(),s=button.closest('[data-testid="interview-sheet"]')?.querySelector('.sheet-content');return r.height>=44&&r.left>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1&&document.documentElement.scrollWidth<=innerWidth+1&&s.clientHeight>60&&s.scrollHeight>=s.clientHeight;});
   verify('speaker picker stays scrollable with the confirm button reachable '+viewport.width+'px',fits);await page.screenshot({path:resolve(directory,'speaker-batch-'+viewport.width+'.png')});
 }
 await page.setViewportSize({width:390,height:844});await batch.click();await sheet.waitFor({state:'detached'});
 verify('batch assigns exactly the two displayed sentences',await frame.locator('.conversation-group[data-kind="student"] .conversation-utterance').count()===2);
 await frame.getByTestId('speaker-undo').click();await frame.locator('.conversation-group[data-kind="member"] .conversation-utterance').first().waitFor();
 verify('one undo restores both previous speakers',await frame.locator('.conversation-group[data-kind="member"] .conversation-utterance').count()===2);
 await label(ids[1]).click();const boxes=review.getByRole('checkbox');await boxes.first().uncheck();await boxes.nth(1).check();
 await student.click();await batch.click();await sheet.waitFor({state:'detached'});
 verify('different speakers create distinct bubbles without altering statements',await frame.locator('.conversation-group[data-kind="member"]').count()===1&&await frame.locator('.conversation-group[data-kind="student"]').count()===1);
 verify('partial remains separate from saved source statements',await frame.locator('.conversation-utterance').count()===2&&(await frame.getByTestId('interview-partial').innerText()).includes('待确定'));
 await frame.evaluate(()=>{window.timelineNodes=[...document.querySelectorAll('.conversation-group,.conversation-utterance,[data-testid="interview-pause"],[data-testid="interview-stop"]')];});await page.waitForTimeout(1200);
 verify('clock and partial keep existing statement and control nodes',await frame.evaluate(()=>window.timelineNodes.every(n=>n.isConnected)));
 for(const viewport of [{width:320,height:568},{width:390,height:844},{width:430,height:720}]){
  await page.setViewportSize(viewport);await page.waitForTimeout(500);
  const fits=await frame.getByTestId('interview-dialog').evaluate(dialog=>{const inside=n=>{const b=n?.getBoundingClientRect();return b&&b.height>=40&&b.left>=-1&&b.top>=-1&&b.right<=innerWidth+1&&b.bottom<=innerHeight+1&&document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)?.closest('button')===n;};return document.documentElement.scrollWidth<=innerWidth+1&&document.documentElement.scrollHeight<=innerHeight+1&&['interview-pause','interview-stop','interview-materials','interview-followup'].every(id=>inside(dialog.querySelector('[data-testid="'+id+'"]')))&&dialog.querySelector('.conversation-scroll').clientHeight>=70;});verify('compact controls reachable '+viewport.width+'x'+viewport.height,fits);await page.screenshot({path:resolve(directory,'simple-recording-'+viewport.width+'.png')});
 }
 await page.setViewportSize({width:390,height:844});await label(ids[0]).click();await frame.getByTestId('speaker-listen').click();await frame.waitForFunction(()=>document.querySelector('[data-testid="interview-dialog"]')?.dataset.recordingPhase==='paused');await frame.waitForFunction(()=>window.__nuxtInterviewProbe.playEvents>0);
 verify('speaker sheet plays the selected original sentence only after pausing the microphone',await frame.getByTestId('interview-sheet').isVisible()&&await frame.evaluate(()=>window.__nuxtInterviewProbe.streams.every(s=>s.getAudioTracks().every(t=>t.readyState==='ended'))));
 await frame.waitForFunction(()=>[...document.querySelectorAll('[data-local-interview-audio]')].every(n=>n.paused));await outside(frame);
 verify('closing playback never resumes microphone',await frame.getByTestId('interview-dialog').getAttribute('data-recording-phase')==='paused');
 await page.screenshot({path:resolve(directory,'simple-paused.png')});await frame.getByTestId('interview-resume').click();await frame.waitForFunction(()=>document.querySelector('[data-testid="interview-dialog"]')?.dataset.recordingPhase==='recording');
}
