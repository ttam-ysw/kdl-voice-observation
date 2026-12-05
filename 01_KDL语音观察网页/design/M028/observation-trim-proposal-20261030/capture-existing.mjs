// Read the actual current application into a static design artifact only.
import {nuxtAssets,frontendRelease,buildNuxtFrontend} from '../../../app/scripts/nuxt-frontend.mjs';
import {createOnlineBrowserFixture,browserDependencies,fictionalMembers} from '../../../app/tests/m028/online-browser-fixture.mjs';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
const out=new URL('./evidence/',import.meta.url);await mkdir(out,{recursive:true});
const outputDirectory=fileURLToPath(new URL('../../../app/dist-current-observation-proposal-20261031/',import.meta.url));
let bundle;try{bundle=await nuxtAssets({outputDirectory});}catch{await buildNuxtFrontend({outputDirectory});bundle=await nuxtAssets({outputDirectory});}
const fixture=await createOnlineBrowserFixture({...bundle,teamOptions:{frontendRelease}});
const command=(actor,command,payload)=>fixture.store.execute(fictionalMembers[actor],{operationId:randomUUID(),expectedRevision:fixture.store.workspace(fictionalMembers[actor]).revision,command,payload}).result;
command('admin','setRole',{memberId:fictionalMembers.first,role:'observer',displayName:'示例观察员'});
const roster=command('admin','saveRoster',{schoolName:'示例学校（虚构）',className:'二年级2班',students:['小禾','小远','小安','小言','小宇'].map((name,i)=>({name:'示例'+name,number:i+1}))});
const classroom=command('admin','createClass',{title:'传接球与同伴配合',rosterId:roster.id,studentIds:roster.students.map(s=>s.id),plannedStartAt:new Date(Date.now()-300000).toISOString(),plannedEndAt:new Date(Date.now()+1800000).toISOString(),indicatorIds:['U001'],visibility:'public'});
command('first','joinClass',{classId:classroom.id});command('first','claimStudents',{classId:classroom.id,studentIds:classroom.students.map(s=>s.id)});
const {chromium,executablePath}=browserDependencies();const browser=await chromium.launch({executablePath,headless:true,args:['--disable-background-networking','--no-proxy-server']});
const context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:2,ignoreHTTPSErrors:true});
const page=await context.newPage();const errors=[],external=[];page.on('pageerror',e=>errors.push(e.message));
await page.route('**/*',route=>{const u=new URL(route.request().url());if(u.origin!==fixture.origin&&!['data:','blob:'].includes(u.protocol)){external.push(u.origin);return route.abort();}return route.continue();});
try{
 await page.goto(fixture.origin+'/m027-connect.html#member='+fixture.credentials.first.token);await page.getByTestId('online-card-'+classroom.id).click();await page.getByTestId('online-go').click();await page.getByTestId('online-observation').waitFor();await page.locator('[data-kdl-page-transition]').waitFor({state:'detached'});await page.waitForTimeout(500);
 await page.screenshot({path:fileURLToPath(new URL('existing.png',out))});
 const snapshot=await page.evaluate(async()=>{
  const root=document.querySelector('[data-testid="fusion-workspace"]');const copy=root.cloneNode(true);const a=[root,...root.querySelectorAll('*')],b=[copy,...copy.querySelectorAll('*')];
  for(let i=0;i<a.length;i++){const css=getComputedStyle(a[i]);let text='';for(const key of css)text+=key+':'+css.getPropertyValue(key)+';';b[i].setAttribute('style',text);b[i].removeAttribute('id');b[i].removeAttribute('data-testid');if(a[i] instanceof HTMLCanvasElement){const img=document.createElement('img');img.src=a[i].toDataURL();img.style.cssText=b[i].style.cssText;b[i].replaceWith(img);}else if(a[i] instanceof HTMLImageElement){const r=await fetch(a[i].currentSrc||a[i].src);const blob=await r.blob();b[i].src=await new Promise(resolve=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.readAsDataURL(blob);});}}
  return{html:copy.outerHTML,text:root.innerText};
 });
 await writeFile(new URL('existing-snapshot.json',out),JSON.stringify(snapshot,null,2));await writeFile(new URL('capture.json',out),JSON.stringify({source:'Current formal Nuxt app and source-verified manifest; loopback fictional fixture',build:bundle.manifest.sha256,errors,external,cloudCalls:fixture.forbiddenAsrCalls,scope:'Static design source, no product changes or real microphone'},null,2));console.log(JSON.stringify({captured:true,errors,external,cloudCalls:fixture.forbiddenAsrCalls}));
}catch(e){await page.screenshot({path:fileURLToPath(new URL('capture-failure.png',out))});await writeFile(new URL('capture-failure.txt',out),await page.locator('body').innerText());throw e;}finally{await browser.close();await fixture.close();}
