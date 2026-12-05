import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const {chromium}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const b=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
const p=await b.newPage({viewport:{width:1140,height:940},deviceScaleFactor:1});
await p.goto(pathToFileURL(resolve('../design/M021/修改文字浮层-v2.html')).href);
await p.screenshot({path:resolve('../design/M021/修改文字浮层-v2.png'),fullPage:true});
console.log(JSON.stringify({images:await p.locator('img').evaluateAll(a=>a.every(e=>e.complete&&e.naturalWidth)),overflow:await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth)}));await b.close();
