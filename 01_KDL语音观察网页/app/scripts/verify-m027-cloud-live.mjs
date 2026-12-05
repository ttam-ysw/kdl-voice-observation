import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
const runtime = JSON.parse(await readFile(process.env.KDL_M027_LIVE_RUNTIME, 'utf8'));
const recovery = process.env.KDL_M027_RECOVER_EXISTING === '1';
const output = resolve('evidence/m027-mobile-live-20260929'); await mkdir(output, { recursive: true });
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const report = { startedAt: new Date().toISOString(), assetOverlay: false,
  input: { kind: 'fictional-local-speech-synthesis', text: '蓝零一在虚构比赛中被突破以后继续回追，努力坚持防守。', audio: 'synthetic-u031.wav' },
  checks: [], errors: [], external: [], providerRecords: [] };
const check = (name, value) => { report.checks.push({ name, pass: !!value }); assert.ok(value, name); };
const browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--use-file-for-fake-audio-capture=' + resolve(output, 'synthetic-u031.wav')] });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, ignoreHTTPSErrors: true, serviceWorkers: 'block',
  ...(recovery ? {storageState:resolve(process.env.TEMP,'kdl-m027-cloud-browser-private.json')} : {}) });
const page = await context.newPage(); page.setDefaultTimeout(20000);
page.on('pageerror', e => report.errors.push(e.message));
await context.route('**/*', async route => { const origin = new URL(route.request().url()).origin;
  if (origin !== runtime.origin) { report.external.push(origin); await route.abort(); } else await route.continue(); });
page.on('response', async response => { if (/\/api\/fusion\/classes\/[^/]+\/records\/[^/?]+$/.test(response.url()) && response.ok()) {
  try { const data = await response.json(); report.providerRecords.push(data); } catch {} } });
const by = n => page.getByTestId(n), action = n => page.locator('[data-action="' + n + '"]');
const settled = () => page.waitForFunction(() => document.querySelector('.m027-card-portal')?.dataset.entry === 'settled');
const gone = () => page.waitForFunction(() => !document.querySelector('dialog[open]'));
const choose = async node => { const p = await node.evaluate(n => { const b = n.getBoundingClientRect();
  for (let y = b.top + 12; y < b.bottom - 12; y += 8) for (let x = b.left + 8; x < b.right - 8; x += 6)
    if (document.elementFromPoint(x,y)?.closest('.candidate-card') === n) return {x,y}; throw Error('No exposed hit area'); }); await page.mouse.click(p.x,p.y); };
const config = () => page.evaluate(async () => (await fetch('/api/fusion/config', { headers: {'x-kdl-request':'1'} })).json());
try {
  await page.goto(runtime.pairedUrl); await by('workbench').waitFor(); await settled();
  report.configBefore = await config(); check('Actual configured paired model route', report.configBefore.modelRoute === 'enabled');
  report.assets = [];
  for (const name of ['fusion-card-portal.js','fusion-card-portal.css','fusion-card-direction.js','fusion-record-detail.js','fusion-live-controller.js','fusion-live-portal.js','fusion-card-review.css','fusion-motion.js','m021-dialog.js']) {
    const served = await (await context.request.get(runtime.origin + '/' + name)).body();
    const source = await readFile(resolve('frontend',name)); const sha = b => createHash('sha256').update(b).digest('hex');
    report.assets.push({name,sha256:sha(served),matches:sha(served)===sha(source)});
  }
  check('Actual server serves final frontend bytes without overlay', report.assets.every(a=>a.matches));
  if (!recovery) {
  await action('create').click(); await page.locator('#class-name').fill('虚构三服务接入验证'); await page.locator('[data-panel-ok]').click(); await gone(); await settled();
  await action('objects').first().click(); await page.locator('#candidate-names').fill('蓝01、红01'); await page.locator('[data-panel-ok]').click(); await gone(); await settled();
  await choose(page.locator('.candidate-card').nth(0)); await choose(page.locator('.candidate-card').nth(1));
  await action('go').click(); await by('fusion-workspace').waitFor();
  check('Original paint recorder retained', await page.locator('[data-paint-flow="true"]').count()===1);
  await by('record-button').click(); await page.waitForFunction(()=>document.querySelector('[data-testid="recorder"]').dataset.phase==='ready');
  const box = await by('record-button').boundingBox(); await page.mouse.move(box.x+box.width/2,box.y+box.height/2); await page.mouse.down();
  await page.waitForFunction(()=>document.querySelector('[data-testid="recorder"]').dataset.phase==='recording'); await page.waitForTimeout(8500); await page.mouse.up();
  console.log(JSON.stringify({phase:'recording-saved-waiting-for-cloud'}));
  } else {
    await action('continue').click();await by('fusion-workspace').waitFor();
    const queryOriginal=page.getByRole('button',{name:'核对原操作',exact:true});
    if(await queryOriginal.count()){await queryOriginal.click();await page.waitForTimeout(1500);}
    report.asrRecovery={source:'manual-after-UPSTREAM_NETWORK',automaticRetry:false};
    check('Unknown ASR still retains pending audio after browser restart',await page.getByText('原音和处理过程仍保留',{exact:true}).isVisible());
    await page.locator('[data-testid^="manual-"]').first().click();await by('record-text-input').fill(report.input.text);await by('save-record-text').click();await gone();
  }
  await page.waitForFunction(()=>document.querySelector('.m021-card[data-record-id]') && !document.querySelector('[data-testid^="manual-"]'),null,{timeout:60000});
  check(recovery?'Explicit manual recovery creates one record':'Cloud ASR returns record without manual text', await page.locator('.m021-card[data-record-id]').count()===1);
  await page.waitForFunction(()=>document.querySelector('.fusion-tag') || /分析未完成|结果待核对|额度已用完/.test(document.querySelector('.fusion-inline-analysis')?.textContent||''),null,{timeout:120000});
  check('Both providers complete and publish a judgment', await page.locator('.fusion-tag').count()>0);
  await page.locator('[data-testid^="details-"]').first().click(); await page.waitForFunction(()=>document.querySelector('.fusion-bounded-review')?.dataset.morph==='open');
  check('DeepSeek and JEV visible in actual review', /deepseek · jev/.test(await page.locator('.fusion-bounded-review').innerText()));
  const bounds=await page.locator('.fusion-bounded-review').boundingBox();check('Actual review keeps background visible',bounds.width<=358&&bounds.height<=680&&bounds.x>=16);
  await page.locator('.fusion-source-tools summary').click(); report.firstTranscript=await page.locator('.fusion-source-tools p').first().innerText();
  check(recovery?'First manual text retained with its source':'First raw cloud transcript retained',report.firstTranscript.length>12&&report.firstTranscript.includes('比赛'));
  await by('confirm-record').click(); check('Each indicator requires object confirmation',await page.getByText('请分别确认每项指标对应的对象。').isVisible());
  const select=page.locator('.fusion-subject-field select'); await select.selectOption({label:'红01'});
  const thumb=page.locator('.fusion-direction .thumb'),rail=page.locator('.fusion-direction .rail');
  await thumb.focus();await thumb.press('Home');await page.waitForTimeout(500);
  const t=await thumb.boundingBox(),r=await rail.boundingBox();await page.mouse.move(t.x+t.width/2,t.y+t.height/2);await page.mouse.down();await page.waitForTimeout(180);
  check('Held slider springs larger',Number(await page.locator('.direction').getAttribute('data-scale'))>1.1);
  await page.mouse.move(r.x+r.width-8,r.y+r.height/2,{steps:16});
  check('Slider ticks and color follow pointer',Number(await page.locator('.direction').getAttribute('data-tick-count'))>=1&&(await page.locator('.direction').getAttribute('data-color'))==='36,134,65');
  await page.mouse.up();await page.waitForTimeout(450);await thumb.press('ArrowLeft');
  await page.screenshot({path:resolve(output,'cloud-review.png')});
  await by('confirm-record').click();await gone();
  await page.locator('[data-testid^="details-"]').first().click();await page.waitForFunction(()=>document.querySelector('.fusion-bounded-review')?.dataset.morph==='open');
  check('Teacher object and direction persist through real API',await page.locator('.fusion-subject-field select option:checked').innerText()==='红01'&&await page.locator('.thumb').getAttribute('aria-valuenow')==='0');
  await page.locator('.fusion-source-tools summary').click();check('Teacher review never overwrites first transcript',report.firstTranscript===await page.locator('.fusion-source-tools p').first().innerText());
  await by('detail-close').click(); await gone();
  await by('finish-observation').click();await by('confirm-finish').click();await gone();await settled();
  await action('export').click();await by('fusion-exports').click();await by('export-back-workbench').waitFor();await by('export-back-workbench').click();await settled();
  check('Export return preserves workbench DOM and records',await page.locator('.class-card').count()===1&&await page.locator('.review-deck .subject-card').count()===2);
  await page.reload();await settled();await page.locator('.review-deck .subject-card').filter({hasText:'01'}).last().click();
  await page.waitForFunction(()=>document.querySelector('#subject-panel').dataset.morph==='open');
  check('Reviewed object card retrieves record after reload',await page.locator('.records-panel').innerText().then(t=>t.includes('1 条观察记录')));
  await page.screenshot({path:resolve(output,'cloud-object-card.png')});await action('close-subject').click();await gone();
  for(const width of [320,430]){await page.setViewportSize({width,height:844});check('Live entry no overflow at '+width,await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));}
  report.configAfter=await config();check('Exactly one paired model request; no retries',report.configBefore.remainingCalls-report.configAfter.remainingCalls===2);
  check('No browser exception',report.errors.length===0);check('No external browser request',report.external.length===0);report.pass=true;
} catch(error) { report.failure=error.message;report.pageText=await page.locator('body').innerText().catch(()=> '');await page.screenshot({path:resolve(output,'cloud-failure.png')}).catch(()=>{});process.exitCode=1; }
finally { report.finishedAt=new Date().toISOString(); report.configAfter ??= await config().catch(()=>null);
  report.storage = await page.evaluate(async()=>{const req=indexedDB.open('kdl-observation-data-v1');const db=await new Promise((r,j)=>{req.onsuccess=()=>r(req.result);req.onerror=j;});
    const get=name=>new Promise((r,j)=>{const q=db.transaction(name).objectStore(name).getAll();q.onsuccess=()=>r(q.result);q.onerror=j;});
    const sessions=await get('sessions'),bytes=await get('bytes');db.close();return {sessions,audioEntries:bytes.map(b=>({keys:Object.keys(b),key:b.key,sessionId:b.sessionId,byteLength:b.bytes?.byteLength??b.data?.byteLength??b.blob?.size??null}))};}).catch(()=>null);
  await context.storageState({path:resolve(process.env.TEMP,'kdl-m027-cloud-browser-private.json'),indexedDB:true}).catch(()=>{});
  await writeFile(resolve(output,'cloud-report.json'),JSON.stringify(report,null,2));await browser.close();console.log(JSON.stringify({pass:report.pass||false,checks:report.checks,failure:report.failure})); }
