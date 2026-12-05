import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve, join } from 'node:path';
import { mkdir, writeFile, readFile, readdir, mkdtemp } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'vite';
import vue from '@vitejs/plugin-vue';
import { createM014Server } from '../backend/m014-server.mjs';
import { openAsrJournal } from '../backend/core/asr-journal.mjs';
import { openAsrFirstTextAck } from '../backend/core/asr-first-text-ack.mjs';
import { openOnlineClassroomStore } from '../backend/m028-online-store.mjs';
import { openInterviewStore } from '../backend/m028-interview-store.mjs';
import { dispatchInterviewRequest } from '../backend/m028-interview-api.mjs';
import { openMembers, changeMember } from '../backend/m025-members.mjs';
import { config } from './m013/helpers.mjs';

test('real AudioWorklet and MediaRecorder save original audio, send independently decodable WAV through original HTTP/SQLite ASR, sync first text and ACK once', {timeout:90000},async t=>{
  const evidence=resolve('evidence/ui-components-20261018/interview-live-'+new Date().toISOString().replace(/[:.]/g,'-'));await mkdir(evidence,{recursive:true});
  const output=join(evidence,'built'),report={scope:'FICTIONAL_MICROPHONE_AND_FAKE_PROVIDER_ONLY',checks:[],external:[],errors:[],providerCalls:0,allowances:0};
  await build({configFile:false,plugins:[vue()],logLevel:'warn',build:{outDir:output,emptyOutDir:false,minify:false,cssCodeSplit:false,rollupOptions:{input:resolve('tests/fixtures/interview-live-browser.ts'),output:{entryFileNames:'entry.js',assetFileNames:'[name][extname]'}}}});
  const directory=await mkdtemp(join(evidence,'state-'));for(const id of ['admin','alice','bob'])changeMember(directory,'create',id);
  const online=openOnlineClassroomStore({directory,members:openMembers(directory)});online.initializeAdmin('admin');
  const command=(actor,command,payload)=>online.execute(actor,{operationId:randomUUID(),expectedRevision:online.workspace(actor).revision,command,payload}).result;
  const roster=command('admin','saveRoster',{schoolName:'虚构学校',className:'虚构班',students:[{name:'虚构甲',number:1}]});
  const classroom=command('admin','createClass',{title:'虚构分段访谈',rosterId:roster.id,studentIds:roster.students.map(row=>row.id),indicatorIds:['U001'],visibility:'public',plannedStartAt:new Date().toISOString(),plannedEndAt:new Date(Date.now()+3600000).toISOString()});
  command('alice','joinClass',{classId:classroom.id});command('alice','claimStudents',{classId:classroom.id,studentIds:classroom.students.map(row=>row.id)});command('alice','observationAction',{classId:classroom.id,action:'start',localSessionId:'local-live'});command('alice','beginCapture',{classId:classroom.id,captureId:'capture-live',deviceId:'phone-live',studentIds:classroom.students.map(row=>row.id)});
  const journal=await openAsrJournal({directory}),interviews=openInterviewStore({directory,onlineClassrooms:online,asrJournal:journal});
  const ack=await openAsrFirstTextAck({directory,journal,materials:interviews.asrSources});
  const assets=new Map();
  async function files(path,prefix=''){for(const entry of await readdir(path,{withFileTypes:true})){if(entry.isDirectory())await files(join(path,entry.name),prefix+entry.name+'/');else assets.set('/'+prefix+entry.name,{bytes:await readFile(join(path,entry.name)),type:entry.name.endsWith('.css')?'text/css; charset=utf-8':'text/javascript; charset=utf-8'});}}await files(output);
  assets.set('/local-transcription.html',{bytes:Buffer.from('<!doctype html><html><meta charset="UTF-8"><title>Fictional interview test</title><link rel="stylesheet" href="/style.css"><body><div id="app"></div><script type="module" src="/entry.js"></script></body></html>'),type:'text/html; charset=utf-8'});
  assets.set('/fixture-config.json',{bytes:Buffer.from(JSON.stringify({classId:classroom.id})),type:'application/json'});
  const configuration=config({KDL_ASR_FFMPEG:process.env.KDL_ASR_FFMPEG||'D:/ffmpeg-8.1-essentials_build/ffmpeg-8.1-essentials_build/bin/ffmpeg.exe',KDL_ASR_FFPROBE:process.env.KDL_ASR_FFPROBE||'D:/ffmpeg-8.1-essentials_build/ffmpeg-8.1-essentials_build/bin/ffprobe.exe'});assert.equal(configuration.ready,true);
  const runtime=createM014Server({port:0,assets,manifest:{sha256:'f'.repeat(64)},configuration,identifyMember:()=> 'alice',firstTextAck:ack,
    authorization:{enabled:true,sessionCreatedAfter:0,remaining:()=>100,allow(){report.allowances++;}},
    dependencies:{journal,team:true,transcribe:async(audio)=>{report.providerCalls++;assert.ok(audio.bytes.length>1000);return {text:'虚构测试返回：我先传球给队友，再跑到空位。',providerRequestId:'fictional-live-'+report.providerCalls,usageDurationSeconds:8,upstreamLatencyMs:1};}}});
  const original=runtime.server.listeners('request')[0];runtime.server.removeAllListeners('request');
  runtime.server.on('request',async(req,res)=>{if(!req.url.startsWith('/api/online/interviews'))return original(req,res);try{const chunks=[];for await(const part of req)chunks.push(part);const bytes=Buffer.concat(chunks);const value=dispatchInterviewRequest(interviews,{target:req.url,method:req.method,actor:'alice',...(req.method==='POST'?{input:JSON.parse(bytes.toString())}:{}),bytes,contentType:req.headers['content-type']});res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(value));}catch(error){res.writeHead(error.status||500,{'Content-Type':'application/json'});res.end(JSON.stringify({error:{code:error.code,message:error.message}}));}});
  await new Promise(done=>runtime.server.listen(0,'127.0.0.1',done));t.after(async()=>{await new Promise(done=>runtime.server.close(done));ack.close();interviews.close();online.close();});
  const origin='http://127.0.0.1:'+runtime.server.address().port;
  const require=createRequire(import.meta.url),{chromium}=require(resolve(process.env.KDL_TEST_MODULES||'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules','playwright'));
  const browser=await chromium.launch({executablePath:process.env.KDL_TEST_BROWSER||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--no-proxy-server','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});t.after(()=>browser.close());
  const context=await browser.newContext({permissions:['microphone'],serviceWorkers:'block',viewport:{width:390,height:844}});const page=await context.newPage();page.on('pageerror',error=>report.errors.push(error.message));
  await context.route('**/*',route=>{if(new URL(route.request().url()).origin===origin)return route.continue();report.external.push(route.request().url());return route.abort();});
  const check=(name,actual,expected)=>{assert.deepEqual(actual,expected,name);report.checks.push(name);};
  try{
    await page.goto(origin);await page.waitForFunction(()=>!!window.interviewLiveFixture);await page.evaluate(()=>window.interviewLiveFixture.start());
    check('real listening figure follows recorder state',await page.locator('.kdl-assistant-figure').getAttribute('data-action'),'listen');
    for(let i=0;i<120;i++){const state=await page.evaluate(()=>window.interviewLiveFixture.snapshot());if(state.turns.length>0)break;await new Promise(done=>setTimeout(done,200));}
    const liveState=await page.evaluate(()=>window.interviewLiveFixture.snapshot());assert.ok(liveState.turns.length>0,JSON.stringify(liveState));
    const during=await page.evaluate(()=>window.interviewLiveFixture.snapshot());check('first real result arrives while original microphone is still recording',during.status.phase,'recording');check('one shared microphone source',during.micRequests,1);
    await page.getByTestId('interview-live-transcript').locator('article').first().waitFor();
    check('actual transcript component renders saved first text from the provider result',await page.getByTestId('interview-live-transcript').locator('article p').first().textContent(),during.turns[0].firstFinal.text);
    const stopped=await page.evaluate(()=>window.interviewLiveFixture.stop());check('tap released at stop',stopped.released,true);check('original state stopped',stopped.status.phase,'stopped');assert.ok(stopped.tasks.some(row=>row.durationMs===8000));
    const backup=await page.evaluate(()=>window.interviewLiveFixture.backup());check('nested PCM blobs survive actual private backup serialization',backup.hashes,backup.original);check('original browser DB version remains one',backup.databaseVersion,1);check('shared first text receipts recorded',backup.receipts,true);
    const human=await page.evaluate(()=>window.interviewLiveFixture.presentHumanAssociation());
    await page.getByRole('button',{name:'查看分类与来源：'+human.quote}).click();
    const sourceDialog=page.getByRole('dialog').filter({hasText:'分类与原句'});await sourceDialog.waitFor();
    await page.waitForFunction(()=>document.querySelector('[data-kdl-ui="dialog"]')?.getAttribute('data-dialog-phase')==='open');
    check('highlight click opens the exact source and labels the presentation fixture as human',await sourceDialog.textContent().then(text=>text.includes(human.turnId)&&text.includes(human.quote)&&text.includes('人工核对关联')),true);
    await page.screenshot({path:join(evidence,'actual-transcript-source.png')});
    await sourceDialog.getByRole('button',{name:'查看完整来源与记录'}).click();
    await page.waitForFunction(text=>document.querySelector('[data-testid="inspected-source"]')?.textContent===text,human.text);
    check('source inspection emits the unchanged complete original text',await page.getByTestId('inspected-source').textContent(),human.text);
    for(const kind of ['identity','reject','replace','remote-reject']){
      await page.evaluate(derived=>window.interviewLiveFixture.presentHumanAssociation(derived),kind==='remote-reject');
      await page.getByRole('button',{name:'查看分类与来源：'+human.quote}).click();
      await page.waitForFunction(()=>document.querySelector('[data-kdl-ui="dialog"]')?.getAttribute('data-dialog-phase')==='open');
      const before=await page.evaluate(()=>window.interviewLiveFixture.presentationState());
      const invalidating=await page.evaluate(async kind=>{window.interviewLiveFixture.invalidateAssociation(kind);await new Promise(resolve=>requestAnimationFrame(resolve));const panel=document.querySelector('[data-kdl-ui="dialog"]');return {retained:!!panel,notice:panel?.textContent.includes('关联已更新，请重新点选。'),oldAction:panel?.textContent.includes('查看完整来源与记录'),phase:panel?.getAttribute('data-dialog-phase')};},kind);
      check('invalidated '+kind+' retains the closing shell and removes stale actions immediately',invalidating,{retained:true,notice:true,oldAction:false,phase:'closing'});
      await page.getByRole('dialog').waitFor({state:'detached'});
      check('changed '+kind+' closes obsolete classification even though source text is unchanged',await page.evaluate(()=>window.interviewLiveFixture.presentationState()),before);
    }
    await page.evaluate(()=>window.interviewLiveFixture.presentHumanAssociation());
    await page.getByRole('button',{name:'查看分类与来源：'+human.quote}).click();
    await page.waitForFunction(()=>document.querySelector('[data-kdl-ui="dialog"]')?.getAttribute('data-dialog-phase')==='open');
    const beforeClosing=await page.evaluate(()=>window.interviewLiveFixture.presentationState());
    await page.evaluate(()=>{const action=[...document.querySelectorAll('[role="dialog"] button')].find(button=>button.textContent==='查看完整来源与记录');action.click();window.interviewLiveFixture.invalidateAssociation('identity');});
    await page.getByRole('dialog').waitFor({state:'detached'});
    await page.waitForTimeout(500);
    check('identity invalidation during closing never emits a stale source inspection',await page.evaluate(()=>window.interviewLiveFixture.presentationState()),beforeClosing);
    check('server independent first text verification has no missing successes',ack.pending().pendingTickets,[]);
    const savedCalls=report.providerCalls,savedAllowances=report.allowances;assert.ok(savedCalls>=1);check('each original provider dispatch consumes one allowance',savedCalls,savedAllowances);
    const remote=interviews.interview('alice',classroom.id,'interview-browser-live'),turn=remote.turns[0];assert.ok(turn.firstFinal);check('server uses trusted original result',turn.firstFinal.text,'虚构测试返回：我先传球给队友，再跑到空位。');
    const receiptsDb=new DatabaseSync(interviews.path,{readOnly:true}), firstReceipt=receiptsDb.prepare("SELECT * FROM interview_receipts WHERE json_extract(signature,'$.action')='addAsrTurn' LIMIT 1").get();receiptsDb.close();
    const originalCommand={schema:'kdl.interview.v1',operationId:firstReceipt.operation_id,...JSON.parse(firstReceipt.signature)};
    check('lost addAsrTurn receipt replays the identical original response',interviews.execute('alice',originalCommand),JSON.parse(firstReceipt.response));
    assert.throws(()=>interviews.execute('alice',{...originalCommand,payload:{...originalCommand.payload,speakerLabel:'different'}}));
    check('replay never creates a duplicate turn',interviews.interview('alice',classroom.id,remote.id).turns.length,remote.turns.length);
    interviews.execute('alice',{schema:'kdl.interview.v1',operationId:randomUUID(),action:'reviseTurn',payload:{classId:classroom.id,interviewId:remote.id,turnId:turn.id,expectedVersion:2,text:'教师后续修订'}});
    check('manual revision preserves immutable ASR first text',interviews.interview('alice',classroom.id,remote.id).turns[0].firstFinal.text,turn.firstFinal.text);
    await page.evaluate(()=>window.interviewLiveFixture.close());await page.reload();await page.waitForFunction(()=>!!window.interviewLiveFixture);const recovered=await page.evaluate(()=>window.interviewLiveFixture.recover());
    check('refresh recovery never opens a microphone',recovered.micRequests,0);check('refresh recovery never creates another provider attempt',report.providerCalls,savedCalls);check('refresh recovery never consumes a new allowance',report.allowances,savedAllowances);
    const originalRequest={schema:'kdl.interview.v1',operationId:randomUUID(),action:'addAsrTurn',payload:{classId:classroom.id,interviewId:remote.id,turnId:'turn-live-forged',speakerLabel:'声音',chunkIds:[remote.chunks[0].id],ticket:stopped.tasks[0].ticket,metadata:journal.readJob(stopped.tasks[0].ticket).metadata,audioBase64:'Zm9yZ2Vk'}};
    assert.throws(()=>interviews.execute('bob',originalRequest));assert.throws(()=>interviews.execute('alice',originalRequest));report.checks.push('foreign owner and forged audio rejected');
    check('all browser and worklet requests remain same origin',report.external,[]);check('browser runtime errors',report.errors,[]);await page.evaluate(()=>window.interviewLiveFixture.close());
    report.status='PASSED';
  }finally{if(report.status!=='PASSED')report.lastSnapshot=await page.evaluate(()=>window.interviewLiveFixture?.snapshot()).catch(error=>String(error));await writeFile(join(evidence,'report.json'),JSON.stringify(report,null,2));}
});

