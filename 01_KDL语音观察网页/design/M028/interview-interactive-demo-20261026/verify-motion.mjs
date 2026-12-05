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

const results=[],errors=[];let browser;
const check=(name,pass,detail)=>{results.push({name,pass,detail});if(!pass)console.error(name,detail);};
try{
for(const engine of ['chromium','webkit']){
 browser=engine==='chromium'?await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'}):await webkit.launch({headless:true});
 const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(base);await page.waitForFunction(()=>window.DemoMotion);
 const click=action=>page.evaluate(a=>document.querySelector('[data-action="'+a+'"]').click(),action);
 const settled=()=>page.waitForTimeout(430);
 await click('start');
 check(engine+': navigation animates',await page.evaluate(()=>document.querySelector('#demo-app > .screen').getAnimations().length>0));
 await settled();check(engine+': navigation ghosts removed',await page.locator('.motion-ghost').count()===0);
 await click('demo-menu');
 check(engine+': sheet has entry animation',await page.evaluate(()=>document.querySelector('.sheet').getAnimations().length>0));
 await settled();await click('close-modal');
 check(engine+': closing sheet has inert visual only',await page.evaluate(()=>{const x=document.querySelector('.motion-ghost');return x?.inert&&x.getAttribute('aria-hidden')==='true'&&!x.querySelector('[data-action],[id]');}));
 await settled();check(engine+': sheet exit cleaned',await page.locator('.motion-ghost').count()===0);
 await page.waitForFunction(()=>KdlInterviewDemo.state().turns.length>=1,null,{timeout:12000});
 const row=await page.locator('.talk').first().elementHandle();
 await page.waitForFunction(()=>KdlInterviewDemo.state().turns.length>=2,null,{timeout:12000});
 check(engine+': same speaker retains exact bubble node',await row.evaluate(el=>el.isConnected)&&await page.locator('.talk').count()===1);
 await click('pause');await settled();
 check(engine+': paused indicator does not pulse',await page.evaluate(()=>getComputedStyle(document.querySelector('.capture-dot')).animationName==='none'));
 for(let i=0;i<8;i++){await click('demo-menu');await click('close-modal');}
 await settled();
 check(engine+': rapid sheets leave no overlay or active transition',await page.evaluate(()=>!document.querySelector('.motion-ghost,.sheet-backdrop')&&document.getAnimations().filter(a=>a.effect?.target instanceof Element&&!a.effect.target.matches('.partial')).length===0));
 await click('archive');await page.emulateMedia({reducedMotion:'reduce'});await page.waitForTimeout(30);
 check(engine+': switching reduced motion cancels active transition',await page.locator('.motion-ghost').count()===0&&await page.evaluate(()=>document.getAnimations().length===0));
 await click('back');await click('demo-menu');
 check(engine+': reduced motion opens immediately',await page.evaluate(()=>document.getAnimations().length===0&&getComputedStyle(document.querySelector('.sheet')).transform==='none'));
 await click('close-modal');check(engine+': reduced motion closes immediately',await page.locator('.sheet-backdrop').count()===0);
 await page.emulateMedia({reducedMotion:'no-preference'});await click('resume');await settled();
 check(engine+': restored motion resumes indicator',await page.evaluate(()=>getComputedStyle(document.querySelector('.capture-dot')).animationName==='record-breathe'));
 await click('pause');await settled();await click('demo-menu');await settled();
 await page.screenshot({path:join(root,'motion-'+engine+'-sheet.png')});
 await browser.close();browser=null;
}
check('No script errors',errors.length===0,errors);
writeFileSync(join(root,publicUrl?'motion-public-detail.json':'motion-local-detail.json'),JSON.stringify({results,errors,physicalPhoneTest:false},null,2));
console.log(JSON.stringify({passed:results.filter(x=>x.pass).length,failed:results.filter(x=>!x.pass)}));if(results.some(x=>!x.pass))process.exitCode=1;
}finally{await browser?.close();if(server)await new Promise(resolve=>server.close(resolve));}
