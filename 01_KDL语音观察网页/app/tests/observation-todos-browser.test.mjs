import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import vue from '@vitejs/plugin-vue';
import { browserDependencies } from './m028/online-browser-fixture.mjs';

test('real todo rows wait for confirmation, accept undo and collapse after the last item', async () => {
  const root = fileURLToPath(new URL('../', import.meta.url)), id = 'virtual:observation-todo-test';
  const fixture = `
    import {createApp,ref,h,nextTick} from 'vue';
    import Todos from '/frontend-pilot/src/components/ObservationTodos.vue';
    const pending={id:'1',title:'虚构课堂观察',action:'record',done:false};
    const review={id:'2',title:'复核虚构观察',recordId:'r2',action:'review',done:false};
    const rows=ref([pending]);
    window.setRows=async keys=>{rows.value=keys.map(k=>k==='pending'?pending:k==='done'?{...pending,done:true}:review); await nextTick();};
    createApp({render(){return h('main',{class:'fusion-workspace'},[
      h(Todos,{rows:rows.value,disabled:false,onReview:(id,source)=>{window.review={id,text:source.textContent}}}),
      h('button',{class:'m021-record-button'},'按住录音')
    ]);}}).mount('#app');`;
  const bundle = await build({root,configFile:false,logLevel:'silent',plugins:[vue(),{
    name:'todo-fixture',resolveId(name){if(name===id)return '\0'+id;},load(name){if(name==='\0'+id)return fixture;}
  }],build:{write:false,rollupOptions:{input:id,output:{inlineDynamicImports:true}}}});
  const outputs = Array.isArray(bundle) ? bundle.flatMap(row=>row.output) : bundle.output;
  const html = '<meta charset=utf-8><link rel=stylesheet href="/style.css"><div id="app"></div><script type=module src="/fixture.js"></script>';
  const files = {'/':['text/html',html],'/fixture.js':['text/javascript',outputs.find(row=>row.type==='chunk').code],
    '/style.css':['text/css',outputs.filter(row=>row.type==='asset' && row.fileName.endsWith('.css')).map(row=>row.source).join('\n')]};
  const server = createServer((req,res)=>{const file=files[req.url];if(!file){res.writeHead(404);res.end();return;}res.setHeader('content-type',file[0]);res.end(file[1]);});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try {
    const {chromium,executablePath}=browserDependencies(); browser=await chromium.launch({executablePath,headless:true});
    const page=await browser.newPage(), errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.goto('http://127.0.0.1:'+server.address().port);const row=page.locator('[data-todo="1"]');
    await row.getByRole('button').click();assert.equal(await page.locator(':focus').getAttribute('class'),'m021-record-button');
    await page.evaluate(()=>window.setRows(['done','review']));assert.ok((await row.textContent()).includes('✓'));
    await page.evaluate(()=>window.setRows(['review']));assert.equal(await row.getAttribute('data-status'),'done');
    await row.waitFor({state:'detached'});await page.getByRole('button',{name:/去核对/}).click();
    assert.equal(await page.evaluate(()=>window.review.id),'r2');
    await page.evaluate(()=>window.setRows(['pending']));await page.evaluate(()=>window.setRows(['done']));await page.evaluate(()=>window.setRows(['pending']));
    await page.waitForTimeout(1150);assert.equal(await row.getAttribute('data-status'),'pending');
    await page.evaluate(()=>window.setRows(['done']));await page.getByTestId('observation-todos').waitFor({state:'detached'});
    assert.deepEqual(errors,[]);
  } finally {
    await browser?.close();
    await new Promise(resolve=>server.close(resolve));
  }
});
