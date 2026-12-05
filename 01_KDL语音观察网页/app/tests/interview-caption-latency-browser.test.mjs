import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {basename,join,resolve} from 'node:path';
import {build} from 'vite';
import vue from '@vitejs/plugin-vue';
import {appRoot} from '../scripts/files.mjs';

const runtime=process.env.KDL_TEST_MODULES || 'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
const {chromium,webkit}=createRequire(import.meta.url)(resolve(runtime,'playwright'));
const prior={
  'InterviewConversation.vue':'905b329fc68361a6fc23c50951b9cb5b7b3d236c40016f99579ea36455ee4428',
  'interview-stream-client.ts':'75525ab35d1e15cbd6dfac68fc1a70a064bed99e8d33d0a2c8162af006d8f740',
  'interview-stream-local.ts':'eecb0bc5a2dc7493d6f33ff8ab0d383e6eff43d10e9b60a0cb5dfa7b51e4b764',
  'interview-stream-repository.ts':'41484c31dc5161321e254e778c7c2dc5c94b350804b59a43741cfcf684992de8',
  'interview-transcription.ts':'d715f59cd1a807a3717eaeb49aba644521e6efa4d245e1c32a7497a9dee6af5f',
};
async function assets(baseline) {
  const old=new Map();
  if(baseline)for(const [file,hash] of Object.entries(prior)){
    const data=await readFile(join(baseline,file.replace(/\.(ts|vue)$/,'.before.$1')));
    assert.equal(createHash('sha256').update(data).digest('hex'),hash);
    old.set(file,data.toString());
  }
  const bundle=await build({root:appRoot,configFile:false,plugins:[{name:'verified-old-caption-inputs',enforce:'pre',load(id){return old.get(basename(id))??null;}},vue()],
    logLevel:'error',build:{write:false,target:'esnext',rollupOptions:{input:join(appRoot,'tests/fixtures/interview-caption-latency.mjs')}}});
  const files=new Map(bundle.output.map(item=>['/'+item.fileName,item]));
  const entry=bundle.output.find(item=>item.type==='chunk'&&item.isEntry).fileName;
  const css=bundle.output.filter(item=>item.fileName.endsWith('.css')).map(item=>'<link rel="stylesheet" href="/'+item.fileName+'">').join('');
  files.set('/',{fileName:'index.html',type:'asset',source:'<!doctype html><meta charset="utf-8">'+css+'<style>#app{height:320px;width:370px}</style><div id="app"></div><script type="module" src="/'+entry+'"></script>'});
  return files;
}
test('speech endpoint to painted draft and editable turn, with a controlled provider and real Vue/IndexedDB',{timeout:200000},async t=>{
  const baseline=process.env.KDL_CAPTION_BASELINE;
  const dir=resolve(appRoot,'evidence/interview-captions-'+Date.now());await mkdir(dir,{recursive:true});
  const report={scope:'fictional PCM, controlled provider, real browser DOM and IndexedDB; milliseconds relative to utterance end',runs:[]};
  const onWebkit=process.env.KDL_CAPTION_WEBKIT==='1';
  const profile=resolve(appRoot,'../../.tmp','kcap-'+Date.now().toString(36));
  if(onWebkit)await mkdir(profile,{recursive:true});
  const browser=onWebkit ? await webkit.launchPersistentContext(profile,{executablePath:process.env.KDL_TEST_WEBKIT||'C:/Users/30878/AppData/Local/ms-playwright/webkit-2336/Playwright.exe',
    env:{...process.env,TEMP:profile,TMP:profile},headless:true}) : await chromium.launch({executablePath:process.env.KDL_TEST_BROWSER||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--no-proxy-server']});
  t.after(()=>browser.close()); report.browser=onWebkit?'desktop WebKit':'Chrome';
  let served;
  const server=http.createServer((req,res)=>{
    const item=served?.get(req.url);
    if(!item){res.writeHead(404).end();return;}
    const mime=item.fileName.endsWith('.css')?'text/css':item.fileName.endsWith('.html')?'text/html':'text/javascript';
    res.writeHead(200,{'Content-Type':mime+'; charset=utf-8','Cache-Control':'no-store'}).end(item.type==='asset'?item.source:item.code);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>server.close());
  const origin='http://127.0.0.1:'+server.address().port;
  try{
    for(const mode of baseline?['before','current']:['current']){
      served=await assets(mode==='before'?baseline:null);
      const page=await browser.newPage(),errors=[];await page.setViewportSize({width:390,height:844});
      page.on('pageerror',error=>errors.push(error.message));
      await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
      const run={mode,errors};report.runs.push(run);
      try{
        await page.goto(origin);await page.waitForFunction(()=>!!window.captions);
        run.normal=await page.evaluate(()=>window.captions.online(0));
        run.busy=await page.evaluate(()=>window.captions.online(600));
        run.local=await page.evaluate(()=>window.captions.local());
        for(const sample of [run.normal,run.busy]){
          assert.equal(sample.cleared,true);assert.equal(sample.cursor,1);
          assert.ok(sample.endToConfirmableMs>=sample.endToVisibleMs);
        }
        const local=run.local;
        assert.equal(local.uploads,mode==='current'?2:1);assert.equal(local.readback,true);assert.equal(local.clock,8200);
        assert.deepEqual(local.ranges,[[0,local.firstRangeMs*16],[local.firstRangeMs*16,local.clock*16]]);
        assert.equal(local.shortTail,mode==='before');
        if(mode==='current'){
          assert.equal(local.firstRangeMs,1000);
          assert.ok(run.busy.receiptToVisibleMs<300);
          run.race=await page.evaluate(()=>window.captions.online(600,true));
          assert.deepEqual(run.race,{immediate:'下一位正在回答',immediateUpdates:2,afterFinal:true,afterReplay:true,disconnected:true,cursor:1,turns:1});
          run.recovery=await page.evaluate(()=>window.captions.recovery());
          assert.deepEqual(run.recovery,{beforeResume:1,submissions:3,distinct:3,words:['回答1','回答2','回答3'],
            ranges:[[0,8000,'saved'],[8000,9000,'saved'],[9000,10000,'saved'],[10000,10200,'short']]});
          run.scrolling=await page.evaluate(()=>window.captions.scrolling());
          assert.deepEqual(run.scrolling,{follows:true,holds:true,overflow:true});
        }else assert.equal(local.firstRangeMs,8000);
        assert.deepEqual(errors,[]);
      } finally {await page.close();}
    }
    if(baseline){
      const [old,now]=report.runs;
      assert.ok(old.busy.endToVisibleMs-now.busy.endToVisibleMs>250);
      assert.ok(old.local.endToVisibleMs-now.local.endToVisibleMs>5000);
    }
    report.passed=true;
  } catch(error){report.failure=error.message;throw error;}
  finally {await writeFile(join(dir,'report.json'),JSON.stringify(report,null,2));t.diagnostic(dir);}
});
