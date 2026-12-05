import {browserDependencies} from '../../../app/tests/m028/online-browser-fixture.mjs';
import {writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
const {chromium,executablePath}=browserDependencies();
const browser=await chromium.launch({executablePath,headless:true});
const context=await browser.newContext({viewport:{width:390,height:844}}),page=await context.newPage(),errors=[];
page.on('pageerror',e=>errors.push(e.message));
page.on('console',e=>{if(e.type()==='error')errors.push(e.text());});
const base='http://localhost:4320/design/feature-trim-complete-20261030-d8e4f3/';
async function card(id){const point=await page.getByTestId(id).evaluate(el=>{const r=el.getBoundingClientRect();for(let y=r.top+10;y<r.bottom-8;y+=7)for(let x=r.left+8;x<r.right-8;x+=7)if(el.contains(document.elementFromPoint(x,y)))return {x,y};throw Error('Card has no visible hit area');});await page.mouse.click(point.x,point.y);}
try{
 await page.goto(base+'?role=observer');await page.getByTestId('lesson-sample').waitFor();
 await page.screenshot({path:fileURLToPath(new URL('./evidence/observer-home.png',import.meta.url))});
 await page.getByTestId('lesson-local').click();await page.locator('[data-testid="full-original-deck"][data-motion-state="idle"]').waitFor();
 await card('full-student-s1');await card('full-student-s3');
 await page.screenshot({path:fileURLToPath(new URL('./evidence/original-card-selection.png',import.meta.url))});
 await page.getByTestId('full-go').click();await page.getByTestId('full-capture').waitFor();
 await page.getByTestId('full-capture').click();await page.getByTestId('full-capture').click();
 await page.screenshot({path:fileURLToPath(new URL('./evidence/local-observation.png',import.meta.url))});
 console.log(JSON.stringify({errors,text:await page.locator('body').innerText()}));
}catch(e){errors.push(String(e));console.log(JSON.stringify({errors,text:await page.locator('body').innerText()}));process.exitCode=1;}
finally{await writeFile(new URL('./evidence/smoke-browser.json',import.meta.url),JSON.stringify({errors},null,2));await browser.close();}
