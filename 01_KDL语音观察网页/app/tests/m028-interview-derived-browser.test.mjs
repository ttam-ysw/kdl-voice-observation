import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

test('saved interview derivations stay silent during recording, preserve originals, page on short screens and retry only on click', { timeout: 75000 }, async t => {
  const root = fileURLToPath(new URL('../', import.meta.url)), output = resolve(root, 'evidence', 'm028-interview-derived-' + new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(output, { recursive: true });
  const report = { environment: 'Desktop Chromium; fictional derived receipts, real local recording; all external requests blocked', checks: [], errors: [], screenshots: [] };
  const check = (name, pass) => { report.checks.push({ name, pass: !!pass }); assert.ok(pass, name); };
  const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/frontend/tokens.css"><link rel="stylesheet" href="/frontend/interview.css">
  <style>body{margin:0;font:16px system-ui}main{padding:12px}</style><main id="shell"></main><script type="module">
  import {createInterviewPanel} from '/frontend/interview-panel.js'; import {makeSourceRef} from '/fusion/online-evidence.mjs';
  const shell=document.querySelector('#shell'); window.retries={followup:0,classification:0}; window.remote=null;
  const context={scope:'fictional-derived-ui',classId:'fictional-class',observerId:'fictional-observer',members:[{id:'fictional-observer',name:'虚构观察员'}],students:[{id:'student-a',name:'虚构甲'}],ownedStudentIds:['student-a'],indicatorIds:['U001'],canRecord:()=>true,
    afterEdit:async(session,store)=>{window.localStore=store;window.localId=session.id;const turns=session.document.turns.map(turn=>({...structuredClone(turn),classificationStatus:'completed',evidence:{revision:1,current:{revision:1,origin:'model',source:structuredClone(turn.source),identity:turn.identity,identityVersion:turn.identityVersion,stale:false,units:[{id:'candidate-'+turn.id,subjectIds:['student-a'],indicatorIds:['U001'],sourceType:'student_self_report',source_refs:[makeSourceRef(turn.source,0,[...turn.source.text].length)],audio:null,status:'candidate'}]},history:[]}}));
      window.remote={id:session.id,classId:'fictional-class',turns,followup:{status:'completed',current:{question:'当时你具体做了什么，能说说当时的情况吗？',source_refs:[makeSourceRef(turns.at(-1).source,0,[...turns.at(-1).source.text].length)]}}};return{interview:window.remote};},
    getDerived:async()=>window.remote?{interview:structuredClone(window.remote)}:null,
    retryFollowup:async()=>{retries.followup++;remote.followup.status='completed';remote.followup.current.question='你做了这件事之后，接下来发生了什么？';return{interview:structuredClone(remote)};},
    retryClassification:async()=>{retries.classification++;remote.turns[0].classificationStatus='completed';return{interview:structuredClone(remote)};}};
  window.panel=createInterviewPanel({shell,context});shell.append(panel.element);panel.setPhase('P4');window.ready=true;</script>`;
  const server = createServer(async (req,res) => { if (req.url === '/') {res.writeHead(200,{'content-type':'text/html'});res.end(html);return;}
    const pathname=req.url?.split('?')[0]||'',path=resolve(root,'.'+pathname);if(!path.startsWith(resolve(root)+sep)||!/^\/(frontend|fusion|data|storage)\/.+\.(?:mjs|js|css)$/.test(pathname)){res.writeHead(404);res.end();return;}
    try {res.writeHead(200,{'content-type':path.endsWith('.css')?'text/css':'text/javascript','cache-control':'no-store'});res.end(await readFile(path));}catch{res.writeHead(404);res.end();}});
  await new Promise(done=>server.listen(0,'127.0.0.1',done));t.after(()=>new Promise(done=>server.close(done)));
  const require=createRequire(import.meta.url),{chromium}=require(resolve(process.env.KDL_TEST_MODULES||'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules','playwright'));
  const browser=await chromium.launch({executablePath:process.env.KDL_TEST_BROWSER||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});t.after(()=>browser.close());
  const context=await browser.newContext({viewport:{width:320,height:568},permissions:['microphone']}),page=await context.newPage(),origin=`http://127.0.0.1:${server.address().port}`;
  page.on('pageerror',error=>report.errors.push(error.message));await page.route('**/*',route=>route.request().url().startsWith(origin+'/')||route.request().url().startsWith('blob:')?route.continue():route.abort());
  const by=id=>page.getByTestId(id),settle=()=>by('interview-dialog').evaluate(async d=>{await Promise.allSettled(d.getAnimations({subtree:true}).filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished));});
  const oneScreen=()=>by('interview-dialog').evaluate(d=>{const content=d.querySelector('.interview-content'),surface=content.querySelector(':scope > .interview-editor')||content.querySelector('.interview-task-page:not([hidden])');return[d,content,surface].every(n=>n.scrollHeight<=n.clientHeight+1&&n.scrollWidth<=n.clientWidth+1)&&[...surface.querySelectorAll('button,input,textarea,select')].filter(n=>n.getClientRects().length).every(n=>{const r=n.getBoundingClientRect(),c=content.getBoundingClientRect();return r.top>=c.top-1&&r.bottom<=c.bottom+1;});});
  try {
    await page.goto(origin);await page.waitForFunction(()=>window.ready);await by('interview-open').click();await by('interview-start').click();
    await page.waitForFunction(()=>Number(document.querySelector('[data-testid="interview-status"]')?.dataset.savedChunks)>0,null,{timeout:12000});
    await by('interview-task-words').click();await settle();await by('interview-add-turn').click();await by('interview-turn-text').fill('😀我提醒了虚构甲回去补位。');await by('interview-turn-save').click();
    await page.waitForFunction(()=>window.remote?.turns.length===1);const turnId=await page.evaluate(()=>remote.turns[0].id);
    check('new manual originals derive while recording continues',await by('interview-pause').isVisible()&&await page.evaluate(async()=>{const s=await localStore.get(localId);return s.document.turns[0].firstFinal===null&&s.document.turns[0].evidence===null;}));
    await by('interview-more-turn-'+turnId).click();await settle();check('short screen action menu remains one screen',await oneScreen());
    await by('interview-derived-'+turnId).click();await settle();check('candidate view is paged without vertical overflow',await oneScreen());
    check('candidate is distinct from a saved human judgment',(await by('interview-derived-text').textContent()).includes('模型候选'));
    await page.screenshot({path:resolve(output,'320-derived-candidate.png')});report.screenshots.push('320-derived-candidate.png');
    await by('interview-derived-source').click();await settle();check('derived candidate points to exact original Unicode quote',await by('interview-source-text').locator('mark').count()>0);
    await by('interview-source-close').click();await settle();await by('interview-task-questions').click();await settle();
    check('one followup is silent and does not pause recording',await by('interview-followup').count()===1&&await by('interview-followup').getAttribute('aria-live')==='off'&&await by('interview-pause').isVisible());
    await page.evaluate(()=>{remote.followup.status='failed';remote.followup.current.question='请描述刚才那一次具体的过程。'.repeat(12);});
    await by('interview-followup-retry').waitFor();await page.waitForTimeout(2000);
    check('failed derived updates do not retry automatically',await page.evaluate(()=>retries.followup===0&&retries.classification===0));
    const pages=await by('interview-followup-question-pages').textContent();check('long followup is paged and short screen has no scroll',!pages.includes('1 / 1')&&await oneScreen());
    await page.screenshot({path:resolve(output,'320-silent-followup-failed.png')});report.screenshots.push('320-silent-followup-failed.png');
    await by('interview-followup-retry').click();await page.waitForFunction(()=>retries.followup===1);check('one explicit retry updates the prompt without interrupting audio',await by('interview-pause').isVisible()&&(await by('interview-followup-question').textContent()).includes('接下来'));
    await page.evaluate(()=>{remote.followup.status='unknown';remote.turns[0].classificationStatus='failed';});await page.waitForFunction(()=>document.querySelector('[data-testid="interview-followup-status"]')?.textContent.includes('待核对'));
    check('unknown paid outcome offers no new followup retry',await by('interview-followup-retry').count()===0);
    await by('interview-task-words').click();await settle();await by('interview-more-turn-'+turnId).click();await by('interview-derived-'+turnId).click();await by('interview-derived-retry').click();
    check('indicator retry is an explicit single action',await page.evaluate(()=>retries.classification===1)&&await by('interview-pause').isVisible());
    await by('interview-derived-close').click();await settle();await by('interview-task-questions').click();await settle();
    await page.setViewportSize({width:390,height:844});check('larger mobile view stays one screen',await oneScreen());await page.screenshot({path:resolve(output,'390-silent-followup.png')});report.screenshots.push('390-silent-followup.png');
    await by('interview-stop').click();await page.waitForFunction(()=>document.querySelector('[data-testid="interview-dialog"]')?.dataset.recordingPhase==='stopped');
    check('audio and first manual original remain saved after derivation activity',await page.evaluate(async()=>{const s=await localStore.get(localId);return s.chunkCount>0&&s.document.turns[0].manualOriginal.text==='😀我提醒了虚构甲回去补位。'&&s.document.turns[0].firstFinal===null;}));
    check('browser has no script errors',report.errors.length===0);report.passed=true;
  } finally {await writeFile(resolve(output,'report.json'),JSON.stringify(report,null,2));console.log(output);}
});
