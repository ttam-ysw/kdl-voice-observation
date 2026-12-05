import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot } from './files.mjs';
import { diagnosticAssets } from './start-m014-audio-check.mjs';
import { loadM014LanCertificate,createM014IphoneServer } from '../backend/m014-iphone.mjs';
import { createAudioDiagnostics } from '../backend/asr/audio-diagnostics.mjs';
import { asrConfiguration } from '../config/asr.mjs';
import { fixture } from '../tests/m013/helpers.mjs';

const {chromium}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const out=resolve(appRoot,'evidence/m014-iphone-decode');await mkdir(out,{recursive:true});
const certificate=await loadM014LanCertificate(JSON.parse(await readFile(resolve(appRoot,'evidence/m012-iphone-lan/certificate-info.json'),'utf8')).configPath),assets=await diagnosticAssets();
const reports=[],report={checkedAt:new Date().toISOString(),environment:'Isolated desktop Chrome at phone viewport; real HTTPS, IndexedDB and FFmpeg; synthetic tone only.',cloudCalls:0,checks:[],errors:[]};
const check=(name,ok)=>{report.checks.push({name,passed:!!ok});if(!ok)throw Error(name);};
let runtime,browser,page;
try{
  runtime=await createM014IphoneServer({certificate,...assets,configuration:asrConfiguration({}),diagnostics:createAudioDiagnostics({ffmpeg:process.env.KDL_ASR_FFMPEG,ffprobe:process.env.KDL_ASR_FFPROBE,onReport:r=>reports.push(r)})});
  const spki=createHash('sha256').update(certificate.leaf.publicKey.export({type:'spki',format:'der'})).digest('base64');
  browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:[`--ignore-certificate-errors-spki-list=${spki}`]});
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  await context.route('**/*',route=>route.request().url().startsWith(runtime.origin+'/')||route.request().url().startsWith('blob:')?route.continue():route.abort());
  page=await context.newPage();page.setDefaultTimeout(12000);page.on('pageerror',e=>report.errors.push(e.message));
  const url=runtime.pairingUrl.replace('/#pair=','/m014-audio-check.html#pair=');await page.goto(url);await page.getByRole('button',{name:'读取已保存录音'}).waitFor();
  await page.getByRole('button',{name:'读取已保存录音'}).click();await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('没有已保存的录音'));
  check('empty-origin check does not create a database',await page.evaluate(async()=>!(await indexedDB.databases()).length));
  const bytes=fixture(),checksum=createHash('sha256').update(bytes).digest('hex');
  // A deliberately small test-only envelope exercises the raw read-only diagnostic adapter.
  await page.evaluate(async({binary,checksum})=>{await new Promise((done,reject)=>{const r=indexedDB.open('kdl-observation-data-v1',1);r.onupgradeneeded=()=>{r.result.createObjectStore('sessions',{keyPath:'sessionId'});r.result.createObjectStore('bytes',{keyPath:'key'});};r.onerror=reject;r.onsuccess=()=>{const db=r.result,tx=db.transaction(['sessions','bytes'],'readwrite');const a={attemptId:'fictional-attempt',attemptSequence:1,storageStatus:'saved',temporaryAudioKey:'temp/fixture/attempt',durationMs:1200,byteLength:binary.length,mimeType:'audio/webm; codecs=opus',checksum:{algorithm:'sha256',value:checksum}};
    tx.objectStore('sessions').add({sessionId:'fictional-session',version:1,snapshot:{session:{startedAt:new Date().toISOString(),activeCapture:null,pendingCaptures:[{draftId:'fictional-draft',captureOrder:1,attempts:[a]}]},records:[]}});
    tx.objectStore('bytes').add({key:a.temporaryAudioKey,sessionId:'fictional-session',bytes:new Uint8Array(binary),checksum:a.checksum});tx.oncomplete=()=>{db.close();done();};tx.onabort=reject;};});},{binary:[...bytes],checksum});
  const dump=()=>page.evaluate(async()=>{const db=await new Promise((done,reject)=>{const r=indexedDB.open('kdl-observation-data-v1');r.onsuccess=()=>done(r.result);r.onerror=reject;});try{const result={};for(const name of ['sessions','bytes'])result[name]=await new Promise((done,reject)=>{const r=db.transaction(name,'readonly').objectStore(name).getAll();r.onsuccess=()=>done(r.result);r.onerror=reject;});return JSON.stringify(result);}finally{db.close();}});
  const before=await dump();await page.getByRole('button',{name:'读取已保存录音'}).click();await page.waitForFunction(()=>document.querySelector('#details').textContent.includes('原音校验通过'));
  check('listing saved original audio never sends it',reports.length===0&&!page.url().includes('#'));
  await page.getByRole('button',{name:'在电脑上离线检查这条录音'}).click();await page.waitForFunction(()=>document.querySelector('#conclusion').textContent.includes('通过了'));
  check('explicit local diagnostic reads original MIME and passes actual decoder',reports.length===1&&reports[0].code==='OK'&&reports[0].sourceMimeType==='audio/webm; codecs=opus');
  check('diagnostics leave original bytes and database envelope unchanged',await dump()===before&&reports[0].sourceUnchanged);
  check('no horizontal overflow at phone width',await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.screenshot({path:resolve(out,'offline-check.png'),fullPage:true});await page.reload();
  check('refresh neither sends audio nor writes storage',reports.length===1&&await dump()===before);
  check('no page exceptions',report.errors.length===0);
}catch(error){report.errors.push(error.message.replace(/#pair=[A-Za-z0-9_-]+/g,'#pair=[redacted]'));if(page)await page.screenshot({path:resolve(out,'browser-failure.png')}).catch(()=>{});}
finally{if(browser)await browser.close();if(runtime)await runtime.stop();report.passed=!report.errors.length&&report.checks.every(c=>c.passed);await writeFile(resolve(out,'browser-results.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report));if(!report.passed)process.exitCode=1;}
