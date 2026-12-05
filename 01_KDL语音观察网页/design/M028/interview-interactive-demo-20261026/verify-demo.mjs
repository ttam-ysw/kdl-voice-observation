import {createRequire} from 'node:module';
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
const root=dirname(fileURLToPath(import.meta.url));
const {chromium,webkit}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const publicUrl=process.env.KDL_DEMO_VERIFY_URL;
const allowed=['index.html','base.css','demo.css','icons.js','motion.js','demo.js','kdl-logo.png','sample.wav'];
let server;
if(!publicUrl){
  server=createServer((req,res)=>{
    const name=decodeURIComponent(new URL(req.url,'http://localhost').pathname.slice(1))||'index.html';
    if(!allowed.includes(name)){res.writeHead(404);res.end();return;}
    const type={html:'text/html; charset=utf-8',css:'text/css',js:'text/javascript',png:'image/png',wav:'audio/wav'}[name.split('.').pop()];
    const data=readFileSync(join(root,name)),headers={'Content-Type':type,'Permissions-Policy':'microphone=(), camera=(), geolocation=()','Accept-Ranges':'bytes'};
    const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||'');
    if(range){const start=Number(range[1]),end=range[2]?Math.min(Number(range[2]),data.length-1):data.length-1;
      if(start>end||start>=data.length){res.writeHead(416,{'Content-Range':'bytes */'+data.length});res.end();return;}
      res.writeHead(206,{...headers,'Content-Length':end-start+1,'Content-Range':`bytes ${start}-${end}/${data.length}`});res.end(data.subarray(start,end+1));
    }else{res.writeHead(200,{...headers,'Content-Length':data.length});res.end(data);}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
}
const base=publicUrl||'http://127.0.0.1:'+server.address().port+'/';
const results=[],errors=[],requests=[],forbidden=[],layouts=[];
function check(name,pass,detail){results.push({name,pass,detail});if(!pass)console.error('FAIL',name,detail||'');}
const browsers=[];
try{
  for(const engine of ['chromium','webkit']){
    let browser;
    try{browser=engine==='chromium'?await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--disable-background-networking','--disable-component-update']}):await webkit.launch({headless:true});}
    catch(error){if(engine==='webkit'){results.push({name:'WebKit availability',pass:null,detail:error.message.split('\n')[0]});continue;}throw error;}
    browsers.push(browser);
    const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1,acceptDownloads:true});
    const page=await context.newPage();
    page.on('pageerror',e=>errors.push(engine+': '+e.message));
    await page.addInitScript(()=>{
      window.__demoForbidden=[];
      const reject=name=>(...args)=>{window.__demoForbidden.push(name);throw new Error('Forbidden in fictional demo: '+name);};
      if(navigator.mediaDevices)navigator.mediaDevices.getUserMedia=reject('getUserMedia');
      window.WebSocket=reject('WebSocket');window.EventSource=reject('EventSource');
      const oldOpen=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(...args){window.__demoForbidden.push('XHR');return oldOpen.apply(this,args);};
      const oldSet=Storage.prototype.setItem;Storage.prototype.setItem=function(...args){window.__demoForbidden.push('storage write');return oldSet.apply(this,args);};
      indexedDB.open=reject('IndexedDB.open');
    });
    await page.route('**/*',route=>{
      const url=route.request().url();requests.push(url);
      if(url.startsWith(base)&&allowed.some(x=>url===base+x)||url===base||url===base+'?role=admin')return route.continue();
      if(url.startsWith('blob:'))return route.continue();
      forbidden.push(url);return route.abort();
    });
    const act=a=>page.locator('[data-action="'+a+'"]');
    const state=()=>page.evaluate(()=>KdlInterviewDemo.state());
    const menu=async()=>{await act('demo-menu').first().click();};
    const scenario=async kind=>{await menu();await page.locator('[data-scenario="'+kind+'"]').click();};
    await page.goto(base,{waitUntil:'load'});
    check(engine+': Demo banner visible on phone',await page.locator('.demo-ribbon').isVisible());
    await act('start').click();
    await page.waitForFunction(()=>KdlInterviewDemo.state().turns.length>=2,null,{timeout:14000});
    await act('pause').click();
    const a=await state();
    check(engine+': live text and timer advance without mic',a.seconds>1&&a.turns.length>=2);
    check(engine+': first two same-speaker statements share a bubble',a.groups[0].count>=2);
    const frozen=a.seconds;
    await page.waitForTimeout(350);
    check(engine+': pause freezes clock',Math.abs((await state()).seconds-frozen)<.1);
    await menu();await act('append-same').click();
    const same=await state(),beforeCount=same.groups.length;
    await menu();await act('append-same').click();
    check(engine+': another same speaker preserves group count',(await state()).groups.length===beforeCount);
    await menu();await act('append-other').click();
    check(engine+': speaker change opens one group',(await state()).groups.length===beforeCount+1);
    await act('pause').click();
    const turns=(await state()).turns,selected=turns[0],other=turns[1].text;
    await page.locator('[data-turn="'+selected.id+'"]').click();
    await page.locator('#sentence').fill('修改后的虚构文字 <b>保持文本</b>');
    await page.locator('#speaker').selectOption('zhang');
    await act('save-edit').click();
    const edited=await state();
    check(engine+': edit affects only selected utterance',edited.turns[0].text.includes('<b>')&&edited.turns[0].speaker==='zhang'&&edited.turns[1].text===other&&edited.turns[0].first===selected.text);
    check(engine+': user text is escaped',await page.locator('.utterance b').count()===0);
    await act('resume').click();
    await page.locator('[data-turn="'+selected.id+'"]').click();
    await page.locator('#sentence').fill('尚未保存的编辑内容');
    await page.locator('#speaker').selectOption('lin');
    await act('play-selected').click();
    await page.waitForFunction(()=>KdlInterviewDemo.state().playing,{timeout:5000});
    check(engine+': playback pauses capture and preserves editor',(await state()).phase==='paused'&&await page.locator('#sentence').inputValue()==='尚未保存的编辑内容'&&await page.locator('#speaker').inputValue()==='lin');
    await act('close-modal').click();
    check(engine+': closing playback keeps capture paused',(await state()).phase==='paused'&&!(await state()).playing);
    await act('end').click();
    const countBefore=(await state()).sessions;
    await act('archive').click();
    await act('play-audio').click();
    await page.waitForFunction(()=>document.querySelector('audio').currentTime>.1);
    await act('seek-next').click();
    await page.waitForFunction(()=>!document.querySelector('audio').seeking);
    const seekState=await page.locator('audio').evaluate(x=>({position:x.currentTime,duration:x.duration,seekable:x.seekable.length}));
    check(engine+': sample audio has actual playback and seeking',seekState.position>=10&&seekState.duration===24,seekState);
    await act('play-audio').click();
    await page.locator('[data-format="text"]').click();
    const downloadText=page.waitForEvent('download');await act('download').click();const txt=await downloadText;
    const txtPath=await txt.path();check(engine+': text export contains edited fictional text',readFileSync(txtPath,'utf8').includes('修改后的虚构文字'));
    await txt.saveAs(join(root,engine+'-demo-transcript.txt'));
    await page.locator('[data-format="audio"]').click();
    const downloadZip=page.waitForEvent('download');await act('download').click();const zipped=await downloadZip;await zipped.saveAs(join(root,engine+'-demo-materials.zip'));
    check(engine+': zip export starts with ZIP header',readFileSync(await zipped.path()).readUInt32LE(0)===0x04034b50);
    await act('back').click();await act('back').click();
    check(engine+': ended demo remains in the session list',(await state()).sessions===countBefore&&await page.locator('.record-item').count()===countBefore);
    await scenario('offline');
    const offline=await state();await page.waitForTimeout(400);
    check(engine+': offline capture continues but captions stop',(await state()).seconds>offline.seconds&&(await state()).turns.length===offline.turns.length&&await page.locator('.notice-row').isVisible());
    await scenario('recovery');await act('retry-save').click();
    check(engine+': recovery stays paused without auto resume',(await state()).phase==='paused'&&!(await state()).saveError);
    await scenario('asr');await act('asr-sheet').click();await act('reconcile').click();
    check(engine+': unknown state requires explicit retry',await act('retry-asr').isVisible());
    await act('retry-asr').click();check(engine+': mock retry completes without backend',!(await state()).asrUnknown);
    await menu();await page.locator('[data-role="reader"]').click();await page.locator('.record-item').first().click();
    check(engine+': readonly hides edit and capture actions',await act('start').count()===0&&await act('resume').count()===0&&await act('end').count()===0&&await page.locator('.utterance:not([disabled])').count()===0);
    await menu();await page.locator('[data-role="admin"]').click();
    check(engine+': admin opens materials without start action',await act('start').count()===0&&(await page.locator('#demo-app > .screen:not(.motion-ghost) > .screen-header').innerText()).includes('管理端'));
    await menu();await page.locator('[data-role="observer"]').click();
    await act('start').click();
    await page.waitForFunction(()=>KdlInterviewDemo.state().draft?.text.length>0);
    const untouched=await page.locator('[data-action="pause"]').elementHandle();
    await page.waitForTimeout(600);
    check(engine+': ticking does not remount the recorder controls',await untouched.evaluate(el=>el.isConnected));
    await act('pause').click();
    for(const size of [{width:320,height:568},{width:390,height:844},{width:430,height:932}]){
      await page.setViewportSize(size);
      for(const [label,setup] of [
        ['capture',async()=>{await scenario('normal');await act('pause').click();}],
        ['edit',async()=>{if(await page.locator('.utterance').count()===0){await menu();await act('append-same').click();await act('pause').click();}await page.locator('.utterance').first().click();}],
        ['archive',async()=>{if(await act('close-modal').count())await act('close-modal').click();await act('archive').click();}],
        ['recovery',async()=>{await scenario('recovery');}],
        ['menu',async()=>{await menu();}]
      ]){
        await setup();
        await page.waitForTimeout(380);
        const layout=await page.evaluate(()=>{
          const r=document.querySelector('#demo-app').getBoundingClientRect(),f=document.querySelector('.sheet-footer')||document.querySelector('.screen-footer'),b=f.getBoundingClientRect();
          return {outerOverflow:document.documentElement.scrollWidth>innerWidth+1||document.documentElement.scrollHeight>innerHeight+2,footerVisible:b.bottom<=r.bottom+1&&b.top>=r.top};
        });
        layouts.push({engine,size,screen:label,...layout});
        if(size.width===390){await page.waitForTimeout(380);await page.screenshot({path:join(root,engine+'-'+label+'-390.png')});}
        if(label==='menu')await act('close-modal').click();
      }
    }
    check(engine+': mobile fixed actions fit all tested screens',layouts.filter(x=>x.engine===engine).every(x=>!x.outerOverflow&&x.footerVisible));
    const api=await page.evaluate(()=>window.__demoForbidden);check(engine+': no microphone/network stream/storage API invoked',api.length===0,api);
    await page.reload();check(engine+': reload resets fictional changes',(await state()).sessions===2&&(await state()).view==='list');
    await context.close();
  }
  check('No unexpected requests or script errors',forbidden.length===0&&errors.length===0,{forbidden,errors});
  const original=JSON.parse(readFileSync(join(root,'../interview-simple-flow-20261026/source-fingerprints.json'),'utf8').replace(/^\uFEFF/,''));
  check('Production interview component fingerprints unchanged',original.every(x=>createHash('sha256').update(readFileSync(x.path)).digest('hex').toUpperCase()===x.sha256));
  const result={scope:publicUrl?'PUBLIC_FICTIONAL_DEMO':'LOCAL_FICTIONAL_DEMO',url:base,results,layouts,requests,forbidden,errors,physicalPhoneTest:false};
  writeFileSync(join(root,publicUrl?'motion-public-verification.json':'motion-local-verification.json'),JSON.stringify(result,null,2));
  console.log(JSON.stringify({passed:results.filter(x=>x.pass===true).length,failed:results.filter(x=>x.pass===false),skipped:results.filter(x=>x.pass===null),layouts:layouts.length,requests:requests.length}));
  if(results.some(x=>x.pass===false))process.exitCode=1;
}finally{await Promise.all(browsers.map(b=>b.close()));if(server)await new Promise(resolve=>server.close(resolve));}
