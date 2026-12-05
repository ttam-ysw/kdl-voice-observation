import {createRequire} from 'node:module';
import {readFileSync,writeFileSync} from 'node:fs';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {dirname,join} from 'node:path';
const dir=dirname(fileURLToPath(import.meta.url));
const {chromium}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--disable-background-networking','--disable-component-update']});
const external=[],errors=[];
try{
 const context=await browser.newContext({viewport:{width:2344,height:1140},deviceScaleFactor:1});
 const page=await context.newPage();
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>{const url=route.request().url();if(url.startsWith('file:')||url.startsWith('data:'))return route.continue();external.push(url);return route.abort();});
 await page.goto(pathToFileURL(join(dir,'index.html')).href,{waitUntil:'load'});
 await page.evaluate(()=>document.fonts.ready);
 const layout=await page.locator('.candidate').evaluateAll(items=>items.map(item=>{
   const screen=item.querySelector('.screen'),r=screen.getBoundingClientRect(),footer=item.querySelector('.bottom').getBoundingClientRect();
   const overflow=[...item.querySelectorAll('.screen,.content,.chat-log,.focus-quote,.speaker-quote,.timeline-log,.answer-card')].filter(e=>e.scrollHeight>e.clientHeight+2||e.scrollWidth>e.clientWidth+2).map(e=>({className:e.className,height:e.clientHeight,scrollHeight:e.scrollHeight,width:e.clientWidth,scrollWidth:e.scrollWidth}));
   return {id:item.dataset.design,screen:{width:r.width,height:r.height},footerInside:footer.bottom<=r.bottom+1&&footer.left>=r.left,overflow};
 }));
 await page.screenshot({path:join(dir,'00-overview.png'),fullPage:true});
 const high=await browser.newContext({viewport:{width:2344,height:1140},deviceScaleFactor:2});
 const highPage=await high.newPage();
 await highPage.route('**/*',route=>{const url=route.request().url();if(url.startsWith('file:')||url.startsWith('data:'))return route.continue();external.push(url);return route.abort();});
 await highPage.goto(pathToFileURL(join(dir,'index.html')).href,{waitUntil:'load'});
 await highPage.evaluate(()=>document.fonts.ready);
 const candidates=JSON.parse(readFileSync(join(dir,'candidates.json'),'utf8'));
 for(const c of candidates)await highPage.locator('[data-design="'+c.id+'"]').screenshot({path:join(dir,c.id+'-'+c.slug+'.png')});
 const result={kind:'STATIC_HTML_RENDER_ONLY',renderer:'Local Chromium via Playwright',date:'2026-10-25',layout,errors,externalRequests:external.length,outputs:['00-overview.png',...candidates.map(c=>c.id+'-'+c.slug+'.png')]};
 writeFileSync(join(dir,'render-check.json'),JSON.stringify(result,null,2),'utf8');
 console.log(JSON.stringify(result,null,2));
}finally{await browser.close();}

