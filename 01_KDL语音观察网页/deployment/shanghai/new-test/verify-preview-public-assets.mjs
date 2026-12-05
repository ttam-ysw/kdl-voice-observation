// Credential-free public browser check against the exact frozen deployment.
import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {homedir} from 'node:os';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
const args=process.argv.slice(2),opt=n=>args.find(a=>a.startsWith('--'+n+'='))?.slice(n.length+3);
assert(args.every(a=>/^--(?:output|frontend-manifest)=/.test(a)));
const output=resolve(opt('output')),manifest=JSON.parse(await readFile(resolve(opt('frontend-manifest')),'utf8'));
// Accept both the stage envelope and its frozen public build-manifest.json.
const buildSha256=manifest.buildSha256??manifest.sha256;
assert.match(buildSha256,/^[a-f0-9]{64}$/);
await mkdir(output,{recursive:true});
const require=createRequire(import.meta.url),app=fileURLToPath(new URL('../../../app/',import.meta.url));let chromium;
for(const root of [join(app,'node_modules'),join(homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules')]){try{chromium=require(join(root,'playwright')).chromium;break;}catch{}}
assert(chromium,'browser runtime');
const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'}),context=await browser.newContext({viewport:{width:390,height:844}}),page=await context.newPage();
const origin='https://preview.kdl-observe.cn',checks=[],assets=[],errors=[],external=[],tasks=[];
const report={origin,stageId:manifest.id,certificateVerified:true,credentialsUsed:false,checks,assets,errors,external,scope:'Public login page, deep-route HTTP delivery and exact JS/CSS bytes. This check uses no account or microphone.'};
const check=(name,value)=>{assert(value,name);checks.push({name,passed:true});};
page.on('pageerror',e=>errors.push(e.message));
await context.route('**/*',route=>{const url=new URL(route.request().url());if(url.origin===origin||['data:','blob:'].includes(url.protocol))return route.continue();external.push(url.origin);return route.abort();});
page.on('response',response=>{const url=new URL(response.url());if(url.origin===origin&&/^\/app\/_nuxt\/.+\.(?:js|css)$/.test(url.pathname))tasks.push((async()=>{assets.push({path:url.pathname,sha256:createHash('sha256').update(await response.body()).digest('hex'),expected:manifest.files[url.pathname.slice(1)]});})().catch(()=>errors.push('RESOURCE_BODY_UNREADABLE:'+url.pathname)));});
try{
 for(const route of ['/app/','/app/tgmd','/app/management']){
  const response=await context.request.get(origin+route);
  check(route+' responds with current frontend',response.status()===200&&response.headers()['x-kdl-build-sha256']===buildSha256);
  check(route+' Nuxt page shell delivered',(await response.text()).includes('__nuxt'));
 }
 await page.goto(origin+'/app/');await page.getByTestId('teacher-login-page').waitFor();await page.waitForLoadState('networkidle');await Promise.all(tasks);
 check('public account login rendered',await page.getByTestId('teacher-login-username').isVisible()&&await page.getByTestId('teacher-login-password').isVisible());
 for(const width of [320,390,430]){await page.setViewportSize({width,height:844});check('login no horizontal overflow '+width,await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));}
 await page.screenshot({path:join(output,'public-login.png')});await Promise.all(tasks);
 check('public resources match frozen manifest',assets.length>4&&assets.every(a=>a.sha256===a.expected));check('no page errors',errors.length===0);check('no external service requests',external.length===0);report.ok=true;
}catch(e){report.ok=false;report.failure=String(e?.message??e);process.exitCode=1;}
finally{await writeFile(join(output,'report.json'),JSON.stringify(report,null,2)+'\n');await browser.close();console.log(JSON.stringify({ok:report.ok,checks:checks.length,assets:assets.length,output,failure:report.failure}));}
