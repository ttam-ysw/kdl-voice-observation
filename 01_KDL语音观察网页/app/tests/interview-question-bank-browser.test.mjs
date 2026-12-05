import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'vite';
import {createServer} from 'node:http';
import vue from '@vitejs/plugin-vue';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {mkdir,readFile} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {indicatorQuestions} from '../contracts/interview-question-bank.js';

test('admin can edit, map, reorder and disable stable questions on phone screens', {timeout:90000},async t=>{
  const root=fileURLToPath(new URL('../',import.meta.url));
  const path=resolve(root,'frontend-pilot/src/main.ts'),main=await readFile(path,'utf8');
  const css=[...main.matchAll(/import '([^']+\.css)'/g)].map(m=>"import "+JSON.stringify(resolve(dirname(path),m[1]).replaceAll('\\','/'))+";").join('\n');
  const bundle=await build({root,configFile:false,plugins:[vue(),{name:'fixture-global-styles',transform(src,id){if(id.endsWith('interview-migration-browser.ts'))return css+'\n'+src;}}],logLevel:'error',build:{write:false,cssCodeSplit:false,rollupOptions:{input:resolve(root,'tests/fixtures/interview-migration-browser.ts'),output:{entryFileNames:'bank.js',assetFileNames:'[name][extname]'}}}});
  const assets=new Map(bundle.output.map(item=>['/'+item.fileName,item.type==='chunk'?item.code:item.source]));
  const styles=[...assets.keys()].filter(path=>path.endsWith('.css')).map(path=>'<link rel="stylesheet" href="'+path+'">').join('');
  const server=createServer((req,res)=>{
    if(req.url==='/bank-fixture'){res.setHeader('content-type','text/html; charset=utf-8');res.end('<meta name="viewport" content="width=device-width,initial-scale=1">'+styles+'<style>body{margin:0}#app{height:100dvh;display:flex;flex-direction:column}</style><main id="app"></main><script type="module" src="/bank.js"></script>');return;}
    if(!assets.has(req.url)){res.writeHead(404);res.end();return;}
    res.setHeader('content-type',req.url.endsWith('.css')?'text/css':'text/javascript');res.end(assets.get(req.url));
  });
  await new Promise(done=>server.listen(0,'127.0.0.1',done));t.after(()=>server.close());
  const {chromium}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
  const browser=await chromium.launch({headless:true,args:['--no-proxy-server'],executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});page.setDefaultTimeout(15000);
  const errors=[];page.on('pageerror',e=>{errors.push(e.message);t.diagnostic(e.message);});
  let outline={version:0,questions:structuredClone(indicatorQuestions)};
  await page.route('**/api/**',async route=>{
    if(route.request().method()==='GET')return route.fulfill({json:{schema:'kdl.interview.v1',interviews:[],profiles:[],outline}});
    const request=route.request().postDataJSON();assert.equal(request.action,'saveBaseOutline');
    assert.equal(request.payload.expectedVersion,outline.version);outline={version:outline.version+1,questions:request.payload.questions};
    return route.fulfill({json:{schema:'kdl.interview.v1',outline}});
  });
  await page.goto('http://127.0.0.1:'+server.address().port+'/bank-fixture',{waitUntil:'domcontentloaded',timeout:40000});await page.getByText('访谈管理',{exact:true}).click();
  assert.equal(await page.getByTestId('online-interviews-base-outline').count(),0);
  await page.evaluate(()=>window.openAs('admin','admin'));await page.getByText('访谈管理',{exact:true}).click();
  const open=page.getByTestId('online-interviews-base-outline');await open.click();
  const save=page.getByTestId('online-interview-base-outline-save'),input=page.getByTestId('online-interview-base-outline');
  const output=resolve(root,'evidence','interview-batch1-20261101');await mkdir(output,{recursive:true});
  for(const width of [320,390,430]){
    await page.setViewportSize({width,height:844});await input.waitFor();
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));const box=await save.boundingBox();assert(box.y+box.height<=845);
    await page.screenshot({path:resolve(output,'questions-'+width+'.png')});
  }
  await page.getByRole('button',{name:'新增问题'}).click();await input.fill('临时问题');
  await page.getByRole('button',{name:'移出本次编辑'}).click();
  await page.getByRole('combobox',{name:'按指标筛选'}).selectOption('U038');
  assert.equal(await input.inputValue(),indicatorQuestions.find(q=>q.indicatorIds.includes('U038')).question);
  await page.getByRole('combobox',{name:'按指标筛选'}).selectOption('');
  assert(await page.getByRole('checkbox',{name:'启用此题'}).isChecked());
  await page.getByRole('button',{name:'新增问题'}).click();await input.fill('请说说刚才发生的事。');
  await page.getByText('关联指标（0）',{exact:true}).click();
  await page.getByRole('checkbox',{name:/U038/}).check();
  await page.getByText('关联指标（1）',{exact:true}).click();
  await page.getByRole('button',{name:'上移'}).click();await page.getByRole('checkbox',{name:'启用此题'}).uncheck();
  await save.click();await page.getByText('访谈管理',{exact:true}).waitFor();assert.equal(outline.version,1);
  const q=outline.questions.at(-2);assert.equal(q.question,'请说说刚才发生的事。');assert.deepEqual(q.indicatorIds,['U038']);assert.equal(q.enabled,false);
  assert.deepEqual(outline.questions.at(-1),indicatorQuestions.at(-1));assert.deepEqual(errors,[]);
});
