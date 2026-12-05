import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createRequire} from 'node:module';
import {createLibraryServer} from './serve.mjs';
import {resolveResources} from 'file:///C:/Users/30878/.codex/plugins/cache/personal/co-creation-mcp/0.1.1+codex.20260926121315/skills/co-creation-workflow/scripts/ui-resources.mjs';

const libraryRoot=fileURLToPath(new URL('../',import.meta.url)),repoRoot=resolve(libraryRoot,'../..'),metadata=resolve(libraryRoot,'基准/M027-手机卡牌-v1'),out=resolve(metadata,'验证');
const exportRoot=resolve(repoRoot,'01_KDL语音观察网页/design/M027/ui-baseline-v1-export'),tests=resolve(repoRoot,'01_KDL语音观察网页/design/M027/figma-mobile-r1');
const manifest=JSON.parse(await readFile(resolve(metadata,'来源清单.json'),'utf8')),index=JSON.parse(await readFile(resolve(metadata,'资源索引.json'),'utf8'));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex'),run=promisify(execFile),report={version:manifest.version,buildSha256:manifest.buildSha256,checks:[],browserSuites:[],browserErrors:[],externalRequests:[],limits:['本机Chrome，320/390模拟尺寸，虚构预览；不代表真机、正式业务或产品目标验收。']};
function check(name,pass,detail){report.checks.push({name,pass,detail});if(!pass)throw Error(name);}
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.svg':'image/svg+xml'};
const served=new Map(manifest.files.map(f=>['/'+f.name,f.name]));served.set('/','index.html');
const exported=createServer(async(req,res)=>{const name=served.get(new URL(req.url,'http://127.0.0.1').pathname);if(!name||req.method!=='GET'){res.writeHead(404).end();return;}try{res.writeHead(200,{'Content-Type':types[extname(name)],'Cache-Control':'no-store'}).end(await readFile(resolve(exportRoot,name)));}catch{res.writeHead(500).end();}});
let gallery,browser;
await mkdir(resolve(out,'browser'),{recursive:true});
try{
 for(const file of manifest.files){
  const bytes=await readFile(resolve(libraryRoot,file.path)),source=await readFile(resolve(repoRoot,file.source)),copy=await readFile(resolve(exportRoot,file.name));
  const expected=file.adjustment?Buffer.from(source.toString('utf8').replaceAll('/_source/','./_source/')):source;
  check('冻结与导出字节: '+file.name,hash(bytes)===file.sha256&&hash(copy)===file.sha256&&hash(source)===file.sourceSha256&&bytes.equals(expected));
  if(file.name.endsWith('.js'))check('UI无业务服务: '+file.name,!/\bfetch\s*\(|getUserMedia\s*\(|indexedDB\.|localStorage\.|sessionStorage\.|new\s+(WebSocket|XMLHttpRequest|MediaRecorder)\s*\(/.test(bytes.toString('utf8')));
 }
 const old=JSON.parse(await readFile(resolve(libraryRoot,'来源清单.json'),'utf8'));
 check('M025原35文件保持',old.files.length===35&&(await Promise.all(old.files.map(async f=>hash(await readFile(resolve(libraryRoot,f.path)))===f.sha256))).every(Boolean));
 for(const resource of index.resources){const result=await resolveResources({projectRoot:repoRoot,library:'intelligent-observation-m027-mobile-v1',ids:[resource.id]});check('检索依赖闭包: '+resource.id,result.status==='READY',result.files.length);}
 await new Promise(done=>exported.listen(0,'127.0.0.1',done));const url=`http://127.0.0.1:${exported.address().port}/`;
 const specs=[['verify-preview.mjs','verification.json'],['verify-card-selection.mjs','card-selection-verification.json'],['verify-flip-popover.mjs','flip-popover-verification.json'],['verify-card-motion-r2.mjs','card-motion-r2-verification.json'],['verify-local-updates-r3.mjs','local-updates-r3-verification.json']];
 for(let i=0;i<specs.length;i+=2){const batch=await Promise.allSettled(specs.slice(i,i+2).map(async([script,evidence])=>{await run(process.execPath,[resolve(tests,script)],{cwd:repoRoot,env:{...process.env,KDL_DESIGN_PREVIEW_URL:url,KDL_UI_EVIDENCE_DIR:resolve(out,'browser')+'/'},timeout:120000,maxBuffer:1024*1024});const r=JSON.parse(await readFile(resolve(out,'browser',evidence),'utf8'));return{script,evidence:'browser/'+evidence,checks:r.checks.length,passed:r.checks.filter(c=>c.pass).length,errors:r.errors||[],external:r.external||[]};}));for(const result of batch){if(result.status!=='fulfilled')throw result.reason;report.browserSuites.push(result.value);check('导出包浏览器: '+result.value.script,result.value.passed===result.value.checks&&result.value.errors.length===0&&result.value.external.length===0,result.value.checks);}}
 gallery=createLibraryServer();await new Promise(done=>gallery.listen(0,'127.0.0.1',done));const galleryUrl=`http://127.0.0.1:${gallery.address().port}/`;
 const {chromium}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});const page=await browser.newPage({viewport:{width:1360,height:1000}});
 page.on('pageerror',e=>report.browserErrors.push(String(e)));page.on('request',r=>{if(!r.url().startsWith(galleryUrl)&&!r.url().startsWith('data:')&&!r.url().startsWith('blob:'))report.externalRequests.push(r.url());});
 await page.goto(galleryUrl);await page.frameLocator('#sample').locator('.candidate-card').first().waitFor();await page.frames().find(f=>f.url().endsWith('/m027-mobile-v1/')).waitForFunction(()=>document.body.dataset.entry==='settled');
 check('资源库默认展示新基准',(await page.locator('#sample').getAttribute('src'))==='/m027-mobile-v1/'&&await page.locator('.badge').textContent().then(t=>t.includes('M027')));
 await page.screenshot({path:resolve(out,'资源库-新基准.png'),fullPage:true});await page.locator('#motion-tab').click();await page.getByRole('button',{name:/渐变滑块与刻度轻跳/}).click();await page.frameLocator('#sample').locator('.thumb').first().waitFor();check('动态索引可打开滑块',(await page.locator('#sample').getAttribute('src')).includes('slider-preview.html'));
 await page.getByRole('button',{name:/颜料喷射 → 融合成卡/}).click();await page.frameLocator('#sample').locator('body').waitFor();check('旧M025资源仍可访问',(await page.locator('#sample').getAttribute('src')).includes('scene=paint'));
 check('资源库无脚本错误及外部请求',report.browserErrors.length===0&&report.externalRequests.length===0);
 report.browserChecks=report.browserSuites.reduce((n,r)=>n+r.checks,0);report.passed=true;
}catch(error){report.failure=String(error);if(error.stdout)report.commandOutput=error.stdout;if(error.stderr)report.commandError=error.stderr;process.exitCode=1;}
finally{await browser?.close();if(exported.listening)await new Promise(done=>exported.close(done));if(gallery?.listening)await new Promise(done=>gallery.close(done));await writeFile(resolve(out,'入库验证.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({passed:report.passed,checks:report.checks.length,browserChecks:report.browserChecks,failure:report.failure,commandOutput:report.commandOutput,commandError:report.commandError},null,2));}
