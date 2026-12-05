import {createRequire} from 'node:module';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=dirname(fileURLToPath(import.meta.url));
const build=JSON.parse(readFileSync(join(root,'image-publication-build.json'),'utf8'));
const receipt=JSON.parse(readFileSync(join(root,'image-publication-server.json'),'utf8').replace(/^\uFEFF/,''));
const {chromium}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--disable-background-networking','--disable-component-update']});
const checks=[];
try{
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2});
  const page=await context.newPage();
  const errors=[],unexpected=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    if(route.request().url().startsWith(build.publicPrefix))return route.continue();
    unexpected.push(route.request().url());return route.abort();
  });
  const response=await page.goto(build.publicPrefix,{waitUntil:'load'});
  checks.push({name:'Public gallery opens over valid HTTPS without login',pass:response.status()===200});
  const assets=await Promise.all(build.files.map(async name=>{
    const response=await context.request.get(build.publicPrefix+name);
    const bytes=await response.body(),sha=createHash('sha256').update(bytes).digest('hex');
    return {name,status:response.status(),contentType:response.headers()['content-type'],match:sha===receipt.files[name]};
  }));
  checks.push({name:'15 public assets match uploaded SHA256',pass:assets.every(x=>x.status===200&&x.match)});
  checks.push({name:'14 pictures have PNG content type',pass:assets.filter(x=>x.name.endsWith('.png')).every(x=>x.contentType.includes('image/png'))});
  for(const img of await page.locator('img').all()){await img.scrollIntoViewIfNeeded();await img.evaluate(el=>el.decode());}
  checks.push({name:'All 11 mobile-sized pictures decode',pass:await page.locator('img').evaluateAll(els=>els.length===11&&els.every(el=>el.naturalWidth===780&&el.naturalHeight===1688))});
  checks.push({name:'Phone gallery has no horizontal overflow',pass:await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)});
  await page.evaluate(()=>scrollTo({top:0,behavior:'instant'}));
  await page.screenshot({path:join(root,'public-images-mobile-390.png')});
  const app=await context.request.get('https://preview.kdl-observe.cn/app/');
  checks.push({name:'Existing app entry remains available',pass:app.status()===200});
  checks.push({name:'No script errors or unrelated requests',pass:errors.length===0&&unexpected.length===0});
  const result={url:build.publicPrefix,checks,assets,errors,unexpected,physicalPhoneTest:false,applicationDeployed:false};
  writeFileSync(join(root,'image-publication-verification.json'),JSON.stringify(result,null,2));
  console.log(JSON.stringify({url:build.publicPrefix,passed:checks.filter(x=>x.pass).length,failed:checks.filter(x=>!x.pass),assets:assets.length}));
  if(checks.some(x=>!x.pass))process.exitCode=1;
}finally{await browser.close();}
