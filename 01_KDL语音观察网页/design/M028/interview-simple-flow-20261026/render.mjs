import {createRequire} from 'node:module';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {dirname,join} from 'node:path';
const dir=dirname(fileURLToPath(import.meta.url));
const {chromium}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--disable-background-networking','--disable-component-update']});
const errors=[],external=[],checks=[],layouts=[];
const base=pathToFileURL(join(dir,'index.html')).href;
function check(name,passed,detail){checks.push({name,passed,detail});if(!passed)console.error('FAIL: '+name,detail);}
async function setup(context){
  const page=await context.newPage();
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{const u=route.request().url();if(u.startsWith('file:')||u.startsWith('data:')||u.startsWith('blob:'))return route.continue();external.push(u);return route.abort();});
  return page;
}
try{
  const context=await browser.newContext({viewport:{width:1380,height:1140},deviceScaleFactor:1,reducedMotion:'reduce'});
  const page=await setup(context);
  await page.goto(base);
  const config=await page.evaluate(()=>({screens:KdlDesign.screens,boards:KdlDesign.boards}));
  for(const [key,b] of Object.entries(config.boards)){
    await page.goto(base+'?board='+key);
    await page.evaluate(()=>document.fonts.ready);
    await page.locator('.board').screenshot({path:join(dir,b.file)});
    if(key==='exceptions')check('Exception board keeps unknown text distinct from saved audio',(await page.locator('[data-screen="transcript"] .status-checks').innerText()).includes('部分待核对'));
  }
  const high=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:2,reducedMotion:'reduce'});
  const hp=await setup(high);
  for(const screen of config.screens){
    await hp.goto(base+'?mode=canvas&screen='+screen.id);
    await hp.evaluate(()=>document.fonts.ready);
    await hp.evaluate(()=>document.activeElement?.blur());
    await hp.screenshot({path:join(dir,'screen-'+screen.n+'-'+screen.id+'.png')});
  }
  for(const size of [{width:390,height:844},{width:320,height:568},{width:430,height:932}]){
    await page.setViewportSize(size);
    for(const screen of config.screens){
      await page.goto(base+'?mode=canvas&screen='+screen.id);
      const result=await page.evaluate(()=>{
        const screen=document.querySelector('.screen'),footer=screen.querySelector('.screen-footer'),sheet=screen.querySelector('.sheet');
        const r=screen.getBoundingClientRect(),f=footer.getBoundingClientRect(),s=sheet?.getBoundingClientRect();
        const badWidth=[...screen.querySelectorAll('*')].filter(el=>el.scrollWidth>el.clientWidth+2&&el.clientWidth>0&&!(el instanceof SVGElement)&&!el.classList.contains('waveform')).map(el=>el.tagName+'.'+el.className);
        const hitTargets=[...screen.querySelectorAll('button,select')].filter(el=>{const b=el.getBoundingClientRect();return b.width<43.5||b.height<43.5;}).map(el=>({text:el.textContent.trim(),w:el.clientWidth,h:el.clientHeight}));
        return {width:r.width,height:r.height,outerOverflow:screen.scrollHeight>screen.clientHeight+1||document.documentElement.scrollWidth>innerWidth+1,footerInside:f.bottom<=r.bottom+1&&f.top>=r.top,sheetInside:!s||s.bottom<=r.bottom+1&&s.top>=r.top,badWidth,hitTargets};
      });
      layouts.push({screen:screen.id,viewport:size,...result});
    }
  }
  check('33 state/viewport layouts contain fixed footers and no outer overflow',layouts.every(x=>!x.outerOverflow&&x.footerInside&&x.sheetInside&&x.badWidth.length===0),layouts.filter(x=>x.outerOverflow||!x.footerInside||!x.sheetInside||x.badWidth.length));
  check('Visible buttons/select controls use at least 44px hit areas',layouts.every(x=>x.hitTargets.length===0),layouts.filter(x=>x.hitTargets.length));
  await page.setViewportSize({width:1360,height:980});
  await page.goto(base+'#recording');
  const count=()=>page.locator('.talk').count();
  check('Consecutive teacher and student utterances render as two groups',await count()===2);
  await page.locator('[data-action="append-same"]').click();
  check('Another utterance by the same speaker retains two groups',await count()===2);
  await page.locator('[data-action="append-other"]').click();
  check('Speaker change opens exactly one additional group',await count()===3);
  await page.locator('[data-action="append-other"]').click();
  check('Returning to an earlier speaker does not merge across another speaker',await count()===4);
  await page.locator('[data-action="reset-demo"]').click();
  await page.locator('[data-action="pause"]').click();
  check('Pause changes primary action to continue and exposes playback',await page.locator('[data-action="resume"]').count()===1&&await page.locator('.play-inline').count()===2);
  await page.locator('[data-turn="t3"]').click();
  await page.locator('#sentence').fill('我先传给小宇，然后跑到空位。');
  await page.locator('[data-action="save-edit"]').click();
  check('Editing one utterance leaves its adjacent utterance unchanged',await page.locator('[data-turn="t3"]').innerText()==='我先传给小宇，然后跑到空位。'&&await page.locator('[data-turn="t4"]').innerText()==='他看到我举手，就把球传了过来。');
  await page.locator('[data-action="resume"]').click();
  await page.locator('[data-turn="t3"]').click();
  await page.locator('[data-action="play-selected"]').click();
  await page.locator('[data-action="close-sheet"]').click();
  check('Playback from live conversation returns to paused, without auto resume',await page.locator('[data-action="resume"]').count()===1);
  await page.locator('[data-action="end"]').click();
  await page.locator('[data-action="archive"]').click();
  await page.locator('[data-action="export-text"]').click();
  check('End leads to one archive/export page with explicit content selection',await page.locator('[data-action="download"]').count()===1&&await page.locator('[data-action="export-text"]').getAttribute('aria-pressed')==='true');
  await page.goto(base+'?mode=canvas&screen=recovery');
  await page.locator('[data-action="retry-save"]').click();
  check('Recovery returns to paused, no automatic microphone restart',await page.locator('[data-action="resume"]').count()===1);
  await page.goto(base+'?mode=canvas&screen=transcript');
  await page.locator('[data-action="reconcile"]').click();
  await page.locator('[data-action="retry-transcript"]').waitFor();
  check('Unknown transcript only offers replay after reconciliation, with fee notice',(await page.locator('.sheet-body').innerText()).includes('可能重复计费'));
  check('Unknown transcript does not show all text as saved',(await page.locator('.status-checks').innerText()).includes('部分待核对'));
  await page.goto(base+'?mode=canvas&screen=edit');
  const first=page.locator('.sheet-heading button');
  await first.focus();
  await page.keyboard.press('Shift+Tab');
  check('Modal keyboard focus stays inside the sheet',await page.evaluate(()=>document.activeElement.dataset.action==='save-edit'));
  await page.keyboard.press('Tab');
  check('Modal tab cycles to the close control',await page.evaluate(()=>document.activeElement.dataset.action==='close-sheet'));
  await page.keyboard.press('Escape');
  check('Escape returns to paused conversation',await page.locator('[data-action="resume"]').count()===1);
  await page.goto(base+'?role=admin#admin');
  check('Admin opens materials view without capture control',await page.locator('[data-action="start"]').count()===0&&(await page.locator('.screen-header').innerText()).includes('管理端'));
  await page.locator('.record-item').first().click();
  await page.locator('.back').click();
  check('Admin returns to its own materials list',await page.locator('[data-action="start"]').count()===0&&(await page.locator('.screen-header').innerText()).includes('管理端'));
  const source=JSON.parse(readFileSync(join(dir,'source-fingerprints.json'),'utf8').replace(/^\uFEFF/,''));
  const unchanged=source.every(x=>createHash('sha256').update(readFileSync(x.path)).digest('hex').toUpperCase()===x.sha256);
  check('11 production interview components remain byte-identical',unchanged);
  check('No script errors',errors.length===0,errors);
  check('No external network requests',external.length===0,external);
  const result={date:'2026-10-26',scope:'OFFLINE_DESIGN_PROTOTYPE_ONLY',realMicrophone:false,realAudio:false,cloudCalls:false,applicationUpdated:false,tests:checks,layouts,errors,externalRequests:external.length,screens:config.screens.length,boards:Object.values(config.boards).map(x=>x.file)};
  writeFileSync(join(dir,'render-check.json'),JSON.stringify(result,null,2)+'\n');
  console.log(JSON.stringify({passed:checks.filter(x=>x.passed).length,failed:checks.filter(x=>!x.passed).length,layouts:layouts.length,screens:result.screens,errors,externalRequests:external.length},null,2));
  if(checks.some(x=>!x.passed))process.exitCode=1;
}finally{await browser.close();}
