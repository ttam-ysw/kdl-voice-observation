import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { browserDependencies } from '../../../app/tests/m028/online-browser-fixture.mjs';

const local = name => new URL(name, import.meta.url);
const { chromium, executablePath } = browserDependencies();
const browser = await chromium.launch({ executablePath, headless: true });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const failures = [], network = [], sizes = [], passed = [];
page.on('pageerror', error => failures.push(error.message));
await page.route(/^https?:/, route => { network.push(route.request().url()); return route.abort(); });
const check = (name, value) => { assert.ok(value, name); passed.push(name); };
const id = name => page.locator('#'+name);
const visible = name => id(name).isVisible();
const shot = name => page.screenshot({ path: fileURLToPath(local(name)) });
const count = () => id('count').textContent();
async function saveSample(i) {
  await id('sample').selectOption(String(i));
  await id('save-record').click();
}
try {
 await page.goto(local('index.html').href);
 for (const [width,height] of [[320,568],[390,844],[430,932],[1024,768]]) {
   await page.setViewportSize({width,height});
   const metric = await page.evaluate(() => {
     const rect = id => document.getElementById(id).getBoundingClientRect();
     const cards = document.querySelector('#main .observation-player-strip').getBoundingClientRect();
     const context = document.querySelector('#main .context').getBoundingClientRect();
     const recordHeading = document.querySelector('.section-head').getBoundingClientRect();
     const todo = rect('todo');
     return { overflow: document.documentElement.scrollWidth>innerWidth || ['main','tasks','records'].some(k=>{const e=document.getElementById(k);return e.scrollWidth>e.clientWidth+1}),
       footerVisible:rect('record').bottom<=innerHeight,
       beforeTodo:Math.round(todo.top - Math.max(context.bottom,cards.bottom,rect('interview').bottom)),
       afterTodo:Math.round(recordHeading.top - todo.bottom), aligned:Math.abs(todo.left-recordHeading.left)<1,
       scrollArea:Math.round(rect('scroll').height), buttonVisible:rect('interview').right<=innerWidth };
   });
   check('layout '+width, !metric.overflow&&metric.footerVisible&&metric.beforeTodo===12&&metric.afterTodo===14&&metric.aligned&&metric.buttonVisible&&metric.scrollArea>145);
   sizes.push({width,height,...metric});
 }
 await page.setViewportSize({width:390,height:844}); await shot('主观察页.png');
 const beforeCollapse=await page.locator('.context').boundingBox();
 check('two initial tasks', (await count())==='2 项待办');
 await page.locator('#task-identity button').click(); await id('close').click();
 check('viewing and cancelling does not complete', (await count())==='2 项待办');
 await page.locator('#task-identity button').click();await id('save-review').click();
 check('unknown identity stays pending', (await count())==='2 项待办');
 await id('record').click(); await saveSample(1);
 await page.locator('#task-pass button').click();await saveSample(2);
 check('wrong student and wrong activity stay pending', (await count())==='2 项待办'&&await page.locator('#records article').count()===5);
 await id('menu').click();await id('restart').click();
 await page.locator('#task-pass button').click();await saveSample(0);
 check('matched record completes automatically', await page.locator('#task-pass[data-status=done] .mark svg').isVisible() && (await count())==='1 项待办');
 await page.waitForTimeout(180); await shot('自动勾选.png');
 await id('task-pass').waitFor({state:'detached'});
 await page.locator('#task-identity button').click();await id('person').selectOption({label:'小安'});await id('save-review').click();
 check('saved identity automatically ticks', await page.locator('#task-identity[data-status=done]').isVisible());
 await id('todo').waitFor({state:'hidden'});await shot('待办收起.png');
 check('empty area reclaimed', await id('todo').evaluate(el=>el.getBoundingClientRect().height===0)&&await visible('interview'));
 const afterCollapse=await page.locator('.context').boundingBox();
 check('classroom block stays in place and records follow after collapse', beforeCollapse.y===afterCollapse.y&&beforeCollapse.height===afterCollapse.height
   && await page.locator('.section-head').evaluate(el=>Math.round(el.getBoundingClientRect().top-document.querySelector('.context').getBoundingClientRect().bottom)===14));
 await id('phase').click();await page.getByRole('button',{name:'暂停交流',exact:true}).click();
 await id('interview').click();await page.getByRole('button',{name:'开始新访谈'}).click();await page.getByRole('button',{name:'录入一段示例对话'}).click();
 check('interview conversation shown', await page.locator('.bubble').count()===2);
 await id('back').click();await page.locator('button.session').click();
 check('return to draft retains turns', await page.locator('.bubble').count()===2);
 await page.getByRole('button',{name:'保存并结束访谈'}).click();check('interview saved in list',(await page.locator('button.session').textContent()).includes('已结束'));
 await id('back').click();
 check('classroom state after returning', await visible('main')&&!(await visible('todo'))&&(await id('phase-name').textContent())==='暂停交流'&&await page.locator('#records article').count()===4);
 await page.locator('article[data-record="2"] .dots').click();await id('person').selectOption('');await id('save-review').click();
 check('reopened identity returns as pending', await visible('task-identity')&&(await count())==='1 项待办');
 await page.locator('article[data-record="4"] .mock-edit').click();await id('raw').fill('这条原话已被修订，等待重新核对。');await id('save-edit').click();
 check('revised evidence reopens task', await visible('task-pass')&&(await count())==='2 项待办');
 await id('menu').click();await id('restart').click();await page.emulateMedia({reducedMotion:'reduce'});
 await id('record').focus();await page.keyboard.press('Enter');check('keyboard capture opens sheet',await visible('sheet'));await page.keyboard.press('Escape');
 await page.locator('#task-pass button').click();await saveSample(0);await id('task-pass').waitFor({state:'detached'});
 check('reduced motion completes normally',await visible('task-identity')&&(await count())==='1 项待办');
 check('no page errors or external requests',failures.length===0&&network.length===0);
 await writeFile(local('checks.json'),JSON.stringify({passed,sizes,failures,network,fixture:'local file, fictional data'},null,2));
 // Use the three rendered states directly for the review image.
 const pngs=await Promise.all(['主观察页.png','自动勾选.png','待办收起.png'].map(async n=>'data:image/png;base64,'+(await readFile(local(n))).toString('base64')));
 const titles=['课堂信息在前，待办在下','记录匹配，自动打勾','全部完成，整块收起'];
 const hints=['课堂待办紧接学生卡片，下面是观察记录。','保存小言的传接球记录后，第一项短暂变绿。','课堂信息留在原位，观察记录接到学生卡片下方。'];
 const board=await browser.newPage({viewport:{width:1248,height:970},deviceScaleFactor:1});
 await board.setContent('<meta charset="utf-8"><style>*{box-sizing:border-box}html{background:#eef1eb}body{margin:0;padding:32px 40px 20px;font-family:system-ui,Microsoft YaHei,sans-serif;color:#203129}header{display:flex;align-items:flex-end;justify-content:space-between;border-bottom:1px solid #becac0;padding-bottom:16px}h1{font-size:32px;line-height:1.25;margin:4px 0 0;letter-spacing:-1px}.eyebrow{color:#3f654e;letter-spacing:2px;font-size:11px;font-weight:750}.meta{font-size:13px;color:#526356}section{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:32px;margin-top:18px}article h2{font-size:18px;margin:0 0 4px}article h2 span{display:inline-block;margin-right:8px;color:#427052;font:600 13px monospace}p{font-size:12px;margin:0 0 12px;color:#4f6155}img{width:100%;display:block;border:1px solid #cbd4cc;border-radius:13px}</style><header><div><span class="eyebrow">KDL　/　课堂观察</span><h1>主观察页 · 课堂待办</h1></div><span class="meta">交互样稿　/　虚构课堂</span></header><section>'+titles.map((t,i)=>'<article><h2><span>0'+(i+1)+'</span>'+t+'</h2><p>'+hints[i]+'</p><img src="'+pngs[i]+'"></article>').join('')+'</section>');
 await board.locator('img').last().waitFor();await board.evaluate(()=>Promise.all([...document.images].map(i=>i.decode())));
 await board.screenshot({path:fileURLToPath(local('课堂待办-效果图.png')),fullPage:true});
 console.log(JSON.stringify({passed,sizes,failures,network})); 
} finally {await browser.close()}
