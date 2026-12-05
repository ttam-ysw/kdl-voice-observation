import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
/** Isolated preview only. Call from the existing loopback server/browser fixture. */
export async function runLocalWorkspaceMigrationChecks({frame,output,seedLocalPreview,owner,sampleAudioBytes,ruleHash}){
 const checks=[],check=(name,passed)=>{checks.push({name,passed:!!passed});assert.ok(passed,name);};
 const origin=new URL(frame.url()).origin;
 await frame.goto(origin+'/fusion-live.html');await frame.getByTestId('pilot-class-list').waitFor();
 const id=await frame.evaluate(seedLocalPreview,{owner,title:'Vue本地主界面独立检查',sampleAudioBytes,ruleHash});
 const draft=await frame.evaluate(async owner=>{const repository=await(await import('/fusion-portal-store.js')).openFusionPortalStore(owner);try{const value=await repository.read(),draft=value.classes.at(-2);value.candidates=['蓝01','红02','绿03','蓝04','红05','绿06','蓝07','红08','绿09','蓝10'];await repository.save(value);return draft.id;}finally{repository.close();}},owner);
 await frame.getByTestId('online-refresh-home').click();await frame.getByTestId('pilot-local-'+draft).click();await frame.locator('.class-heading h2').waitFor();
 await frame.waitForFunction(()=>document.querySelector('[data-testid="pilot-local-candidates"] .online-student-deck')?.dataset.motionState==='idle');
 check('Vue owns local preparation without mounting the original portal',await frame.locator('[data-testid="pilot-local-workspace"] .pilot-vue-local-portal').count()===1&&await frame.locator('.pilot-local-workbench').count()===1);
 check('original local fan exposes five front faces and ten candidates',await frame.locator('.candidate-card:not([hidden])').count()===5&&await frame.locator('.candidate-range').textContent().then(text=>text.includes('/ 10')));
 const firstId=await frame.locator('.candidate-card').first().getAttribute('data-subject');
 await frame.locator('.flip-candidates').click();await frame.waitForFunction(()=>document.querySelector('[data-testid="pilot-local-candidates"] .online-student-deck')?.dataset.page==='1'&&document.querySelector('[data-testid="pilot-local-candidates"] .online-student-deck')?.dataset.motionState==='idle');
 check('original card wave flips to the real second group',await frame.locator('.candidate-card').first().getAttribute('data-subject')!==firstId);
 await frame.locator('.candidate-card').last().click();await frame.waitForFunction(()=>document.querySelector('[data-action="go"]')?.disabled===false);
 check('Vue selection persists while original fan retains the 32px pull',await frame.locator('.candidate-card').last().evaluate(card=>card.classList.contains('selected')&&card.style.getPropertyValue('--pull')==='-32px'));
 await frame.goto(origin+'/fusion-live.html');await frame.getByTestId('pilot-local-'+draft).click();await frame.locator('.class-heading h2').waitFor();
 check('reopening preparation retains the selected object from the original metadata',await frame.locator('.selection-label').textContent().then(text=>text.includes('1 位')));
 for(const width of [320,390,430]){await frame.evaluate(w=>{window.frameElement.style.width=w+'px';},width);check('Vue local preparation is single screen and GO stays inside at '+width,await frame.locator('[data-action="go"]').evaluate(go=>{const b=go.getBoundingClientRect();return document.documentElement.scrollHeight<=innerHeight+1&&b.top>=0&&b.bottom<=innerHeight+1;}));}
 await frame.evaluate(()=>{window.frameElement.style.width='390px';});
 await frame.locator('[data-action="go"]').click();await frame.getByTestId('fusion-workspace').waitFor();await frame.waitForFunction(()=>document.querySelector('.m027-card-portal')?.dataset.playerTransition==='settled');
 check('Vue observation owns the header and only retains the original recording and paint-card surface',await frame.locator('.pilot-local-observation').count()===1&&await frame.locator('[data-pilot-retained="recording-paint-card-renderer"]').count()===1&&await frame.locator('.pilot-local-recording-surface .obs-header,.pilot-local-recording-surface [data-testid="export-page"],.pilot-local-recording-surface [data-testid="ended-page"]').count()===0);
 check('original recorder and selected object flight finish without stale copies',await frame.locator('.m021-recorder').count()===1&&await frame.locator('.observation-player').count()===1&&await frame.locator('.observation-player-flight').count()===0);
 await frame.getByTestId('back-workbench').click();await frame.locator('.review-deck').waitFor();await frame.getByTestId('pilot-local-back').click();await frame.getByTestId('pilot-local-'+id).click();await frame.locator('.review-deck').waitFor();
 const card=frame.locator('.review-deck .subject-card').last();await card.evaluate(node=>{window.__localMigrationCard=node;});await card.click();await frame.getByTestId('pilot-local-subject').waitFor();
 check('local subject review keeps the actual clicked card through the complete original flip',await frame.getByTestId('pilot-local-subject').evaluate(dialog=>dialog.dataset.motionState==='opening'&&dialog.querySelector('.online-card-detail-front>.subject-card')===window.__localMigrationCard));
 await frame.waitForFunction(()=>document.querySelector('[data-testid="pilot-local-subject"]')?.dataset.motionState==='open');
 check('Vue local subject review exposes empty or attributed records and return actions',await frame.locator('.records-panel .record-list').isVisible()&&await frame.locator('[data-action="view-all"]').isVisible());
 await frame.locator('[data-action="close-subject"]').click();await frame.getByTestId('pilot-local-subject').waitFor({state:'detached'});
 check('subject close restores the same actual card to its original slot',await frame.locator('.review-deck .subject-card').last().evaluate(node=>node===window.__localMigrationCard));
 await frame.locator('[data-action="continue"]').click();await frame.getByTestId('fusion-workspace').waitFor();
 for(const width of [320,390,430]){await frame.evaluate(w=>{window.frameElement.style.width=w+'px';},width);check('Vue local observation retains one screen and accessible recorder at '+width,await frame.locator('.pilot-local-observation').evaluate(root=>{const recorder=root.querySelector('.m021-recorder');const b=recorder?.getBoundingClientRect();return document.documentElement.scrollHeight<=innerHeight+1&&b&&b.height>20&&b.bottom<=innerHeight+1&&root.querySelector('[data-testid="demo-settings"]').getBoundingClientRect().right<=innerWidth+1;}));}
 await frame.evaluate(()=>{window.frameElement.style.width='390px';});await frame.getByTestId('back-workbench').click();await frame.locator('.review-deck').waitFor();
 const directory=resolve(output,'local-workspace-migration');await mkdir(directory,{recursive:true});await frame.page().screenshot({path:resolve(directory,'local-vue-review.png')});await writeFile(resolve(directory,'report.json'),JSON.stringify({checks,scope:'Vue local preparation, observation layout, candidate selection and original card animation; fictional local data only; original recording engine unchanged',cloud:'disabled'},null,2));
 return checks;
}
