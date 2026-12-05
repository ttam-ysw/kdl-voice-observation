import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectStoredZip } from '../data/zip-archive.mjs';

test('390px interview panel records, preserves identities and exact Unicode evidence, exports and reopens', { timeout: 90000 }, async t => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const output = resolve(root, 'evidence', 'm028-interview-ui-' + new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(output, { recursive: true });
  const report = { environment: 'Desktop Chromium 390px; synthetic microphone; real UI/IndexedDB/MediaRecorder; cloud disabled',
    checks: [], errors: [], blockedRequests: [], screenshots: [] };
  const check = (name, pass) => { report.checks.push({ name, pass: !!pass }); assert.ok(pass, name); };
  const require = createRequire(import.meta.url);
  const { chromium } = require(resolve(process.env.KDL_TEST_MODULES || 'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules', 'playwright'));
  const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Fictional interview UI</title>
    <link rel="stylesheet" href="/frontend/tokens.css"><link rel="stylesheet" href="/frontend/interview.css">
    <style>body{margin:0;font:16px system-ui;background:#f6f7ef}main{padding:12px}button{font:inherit}</style>
    <main id="shell"><h1>虚构课堂</h1><button id="short-record">短观察</button></main>
    <script type="module">
    import {createInterviewPanel} from '/frontend/interview-panel.js';
    const shell=document.querySelector('#shell');let microphoneCalls=0;
    const native=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia=(...args)=>{microphoneCalls++;return native(...args)};
    window.micCalls=()=>microphoneCalls;
    window.panel=createInterviewPanel({shell,context:{scope:'fictional-ui-author',classId:'fictional-ui-class',observerId:'observer-1',
      members:[{id:'observer-1',name:'虚构观察员'},{id:'observer-2',name:'虚构同伴观察员'}],
      students:[{id:'student-1',name:'虚构小甲',number:'1'},{id:'student-2',name:'虚构小乙',number:'2'},...Array.from({length:10},(_,i)=>({id:'student-'+(i+3),name:'虚构学生'+(i+3),number:String(i+3)}))],
      ownedStudentIds:['student-1'],indicatorIds:['U001'],canRecord:()=>true,
      beforeRecord:(session,segmentId)=>{window.recordingTarget={sessionId:session.id,segmentId}}},
      lock:value=>{document.querySelector('#short-record').disabled=value;window.captureLocked=value}});
    shell.append(panel.element);panel.setPhase('P0');window.ready=true;
    </script>`;
  const server = createServer(async (req, res) => {
    if (req.url === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(html); return; }
    const pathname = req.url?.split('?')[0] || '';
    const path = resolve(root, '.' + pathname);
    if (!path.startsWith(resolve(root) + sep) || !/^\/(frontend|fusion|data|storage)\/.+\.(?:mjs|js|css)$/.test(pathname)) { res.writeHead(404); res.end(); return; }
    try { const bytes = await readFile(path); res.writeHead(200, { 'content-type': path.endsWith('.css') ? 'text/css' : 'text/javascript', 'cache-control': 'no-store' }); res.end(bytes); }
    catch { res.writeHead(404); res.end(); }
  });
  await new Promise((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', done); });
  t.after(() => new Promise(done => server.close(done)));
  const browser = await chromium.launch({ executablePath: process.env.KDL_TEST_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, permissions: ['microphone'], acceptDownloads: true });
  const page = await context.newPage(), origin = `http://127.0.0.1:${server.address().port}`;
  page.on('pageerror', error => report.errors.push(error.message));
  await page.route('**/*', route => {
    const url = route.request().url();
    if (url.startsWith(origin + '/') || url.startsWith('blob:')) return route.continue();
    report.blockedRequests.push(url); return route.abort();
  });
  const by = id => page.getByTestId(id);
  const settle = () => by('interview-dialog').evaluate(async node => { await Promise.allSettled(node.getAnimations({subtree:true}).filter(animation => animation.effect.getTiming().iterations !== Infinity).map(animation => animation.finished)); });
  const oneScreen = () => by('interview-dialog').evaluate(dialog => {
    const content = dialog.querySelector('.interview-content'), surface = content.querySelector(':scope > .interview-editor') || content.querySelector('.interview-task-page:not([hidden])');
    return [dialog, content, surface].every(node => node && node.scrollHeight <= node.clientHeight + 1 && node.scrollWidth <= node.clientWidth + 1)
      && [...surface.querySelectorAll('button:not(:disabled),input,select,textarea')].filter(node => node.getClientRects().length && !node.closest('.interview-scroll-list')).every(node => {
        const box = node.getBoundingClientRect(), bounds = content.getBoundingClientRect(); return box.top >= bounds.top - 1 && box.bottom <= bounds.bottom + 1;
      });
  });
  try {
    await page.goto(origin); await page.waitForFunction(() => window.ready);
    check('ordinary phase keeps interview under More', !await by('interview-open').isVisible());
    await page.evaluate(() => panel.setPhase('P4'));
    check('intermission displays interview button', await by('interview-open').isVisible());
    await by('interview-open').click(); await by('interview-dialog').locator('[data-testid="interview-start"]').waitFor();
    await page.waitForFunction(() => document.querySelector('[data-testid="interview-dialog"]')?.dataset.morph === 'open');
    check('opening panel does not request microphone and locks short capture', await page.evaluate(() => micCalls() === 0 && captureLocked));
    const layout = await by('interview-dialog').evaluate(dialog => ({ width: dialog.getBoundingClientRect().width, scroll: dialog.scrollWidth, client: dialog.clientWidth }));
    check('390px dialog has no horizontal overflow', layout.width <= 390 && layout.scroll <= layout.client + 1);
    for (const width of [320, 390, 430]) {
      await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
      const mobile = await by('interview-dialog').evaluate(d => {
        const scroll = d.querySelector('.interview-content'), recorder = d.querySelector('.interview-recorder-card');
        scroll.scrollTop = scroll.scrollHeight;
        const header = d.querySelector('.interview-heading').getBoundingClientRect(), dock = recorder.getBoundingClientRect(), body = scroll.getBoundingClientRect();
        return { overflow: scroll.scrollWidth > scroll.clientWidth + 1 || scroll.scrollHeight > scroll.clientHeight + 1, available: body.height,
          dockVisible: dock.y >= header.bottom && dock.bottom <= body.top + 1 };
      });
      check(width + 'px keeps recording and task content in one screen without vertical scrolling', !mobile.overflow && mobile.dockVisible && mobile.available > 140);
      await settle();
      await page.screenshot({ path: resolve(output, 'mobile-' + width + '-ready.png') }); report.screenshots.push('mobile-' + width + '-ready.png');
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: resolve(output, 'mobile-ready.png') }); report.screenshots.push('mobile-ready.png');
    await by('interview-start').click(); await page.waitForFunction(() => document.querySelector('[data-testid="interview-status"]').textContent.includes('正在录音'));
    await by('interview-dialog').locator('.interview-content').evaluate(node => { node.scrollTop = node.scrollHeight; });
    check('pause and stop remain reachable while reading a long interview', await by('interview-pause').isVisible() && await by('interview-stop').isVisible()
      && await by('interview-pause').evaluate(node => { const r = node.getBoundingClientRect(); return r.y > 0 && r.bottom < innerHeight; }));
    await by('interview-close').click();
    check('close during recording offers explicit save or stay', await by('interview-save-close').isVisible() && await by('interview-stay').isVisible());
    await by('interview-stay').click();
    await page.waitForFunction(() => Number(document.querySelector('[data-testid="interview-status"]')?.dataset.savedChunks) > 0, null, { timeout: 12000 });
    check('audio chunks are durable before stop', await by('interview-pause').isVisible());
    await by('interview-pause').click(); await by('interview-resume').waitFor();
    await page.waitForFunction(() => document.querySelector('[data-testid="interview-dialog"]')?.dataset.recordingPhase === 'paused'
      && document.querySelectorAll('[data-testid="interview-recordings"] audio').length === 1);
    check('pause displays original segment without automatic playback', await by('interview-recordings').locator('audio').count() === 1
      && await by('interview-recordings').locator('audio').first().evaluate(audio => audio.paused));
    const beforeResume = await page.evaluate(() => ({ ...window.recordingTarget,
      savedChunks: Number(document.querySelector('[data-testid="interview-status"]')?.dataset.savedChunks) }));
    await by('interview-resume').click();
    await page.waitForFunction(before => window.recordingTarget?.sessionId === before.sessionId
      && window.recordingTarget?.segmentId !== before.segmentId
      && document.querySelector('[data-testid="interview-dialog"]')?.dataset.recordingPhase === 'recording'
      && Number(document.querySelector('[data-testid="interview-status"]')?.dataset.savedChunks) > before.savedChunks,
    beforeResume, { timeout: 12000 });
    await by('interview-stop').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="interview-status"]')?.textContent.startsWith('已保存')
      && document.querySelectorAll('[data-testid="interview-recordings"] audio').length === 2);
    check('resume produces another segment in the same interview', await by('interview-recordings').locator('audio').count() === 2
      && await by('interview-sessions').locator('option').count() === 1);
    const firstAudio = by('interview-recordings').locator('audio').first();
    await firstAudio.evaluate(async audio => { await audio.play(); });
    await page.waitForFunction(() => {
      const audio = document.querySelector('[data-testid="interview-recordings"] audio');
      return audio?.currentTime > 0 && !audio.error;
    }, null, { timeout: 5000 });
    check('saved segment can be played on request', await firstAudio.evaluate(audio => audio.currentTime > 0 && !audio.error));
    await firstAudio.evaluate(audio => audio.pause());
    await by('interview-task-words').click();
    await by('interview-add-turn').click();
    const text = '🙂我看到小乙提醒队友回来。', quote = '提醒队友回来';
    await by('interview-turn-text').fill(text); await by('interview-turn-save').click();
    await page.waitForFunction(() => document.activeElement?.dataset.testid === 'interview-add-turn');
    check('saving manual text restores focus to the surrounding task', await page.evaluate(() => document.activeElement?.dataset.testid === 'interview-add-turn'));
    await by('interview-turns').locator('[data-testid^="interview-speaker-"]').click();
    await by('interview-speaker-select').selectOption('student:student-1'); await by('interview-speaker-save').click();
    check('speaker identity is shown separately from raw text', (await by('interview-turns').innerText()).includes('虚构小甲'));
    await by('interview-turns').locator('[data-testid^="interview-evidence-"]').click();
    await by('interview-evidence-cancel').click();
    await by('interview-evidence-cancel').waitFor({state:'detached'});
    check('canceling evidence returns focus to its original turn action', await page.evaluate(() => document.activeElement?.dataset.testid?.startsWith('interview-evidence-turn-')));
    await by('interview-turns').locator('[data-testid^="interview-evidence-"]').click();
    await by('interview-step-students').click();
    await by('interview-evidence-subjects').locator('input[value="student-2"]').check();
    await by('interview-step-indicators').click();
    await by('interview-evidence-indicators').locator('input[value="U001"]').check();
    await by('interview-step-students').click();
    for (const width of [320, 390, 430]) {
      await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
      await by('interview-evidence-subjects').waitFor();
      check(width + 'px evidence checklist fits the reading area', await by('interview-dialog').locator('.interview-content').evaluate(node => node.scrollWidth <= node.clientWidth + 1 && node.scrollHeight <= node.clientHeight + 1 && node.scrollHeight <= node.clientHeight + 1));
      await settle();
      await page.screenshot({ path: resolve(output, 'mobile-' + width + '-evidence.png') }); report.screenshots.push('mobile-' + width + '-evidence.png');
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await by('interview-step-source').click();
    await page.getByLabel('来源类型', { exact: true }).selectOption('peer_report');
    await page.getByLabel('人工核对起始秒', { exact: true }).fill('0.2'); await page.getByLabel('人工核对结束秒', { exact: true }).fill('0.6');
    await by('interview-evidence-quote').evaluate((area, quote) => { const start = area.value.indexOf(quote); area.setSelectionRange(start, start + quote.length); }, quote);
    await by('interview-evidence-save').click();
    await page.waitForFunction(() => document.activeElement?.dataset.testid?.startsWith('interview-evidence-turn-'));
    check('saving evidence restores focus to its turn action', await page.evaluate(() => document.activeElement?.dataset.testid?.startsWith('interview-evidence-turn-')));
    await by('interview-turns').locator('[data-testid^="interview-more-turn-"]').click();
    await by('interview-dialog').locator('[data-testid^="interview-quote-"]').click();
    check('Unicode selection highlights exact evidence', await by('interview-dialog').locator('mark').innerText() === quote);
    check('speaker and described student remain different', (await by('interview-dialog').locator('.interview-editor').textContent()).includes('发言人：虚构小甲；描述对象：虚构小乙'));
    await by('interview-dialog').locator('mark').scrollIntoViewIfNeeded();
    await settle();
    await page.screenshot({ path: resolve(output, 'mobile-source.png') }); report.screenshots.push('mobile-source.png');
    await by('interview-source-close').click();
    await by('interview-source-close').waitFor({state:'detached'});
    await by('interview-task-audio').click();
    await by('interview-export-section').click();
    const downloadEvent = page.waitForEvent('download'); await by('interview-export').click();
    const download = await downloadEvent, bytes = await readFile(await download.path());
    await writeFile(resolve(output, 'fictional-interview.zip'), bytes);
    const entries = inspectStoredZip(bytes), data = JSON.parse(new TextDecoder().decode(entries.find(entry => entry.name === '访谈资料.json').bytes));
    const unit = data.session.document.turns[0].evidence.units[0], ref = unit.source_refs[0];
    check('ZIP includes immutable original chunks and their source index', data.chunks.length >= 3 && data.chunks.every(chunk => entries.some(entry => entry.name.startsWith(chunk.id + '.'))));
    check('ZIP Unicode offsets match original text', ref.quote === quote && ref.start === [...text.slice(0, text.indexOf(quote))].length
      && [...text].slice(ref.start, ref.end).join('') === quote);
    check('ZIP separates speaker, subject and manual audio range', data.session.document.turns[0].identity.id === 'student-1'
      && unit.subjectIds[0] === 'student-2' && unit.audio.startMs === 200 && unit.audio.endMs === 600);
    await by('interview-export-cancel').click();
    await by('interview-export-cancel').waitFor({state:'detached'});
    await by('interview-task-words').click();
    await by('interview-turns').locator('[data-testid^="interview-evidence-turn-"]').click();
    check('reopening evidence retains checkbox selections and manually checked time range',
      await by('interview-evidence-subjects').locator('input[value="student-2"]').isChecked()
      && await by('interview-evidence-indicators').locator('input[value="U001"]').isChecked()
      && await page.getByLabel('人工核对起始秒', { exact: true }).inputValue() === '0.2');
    await by('interview-evidence-cancel').click();
    await by('interview-evidence-cancel').waitFor({state:'detached'});
    const selectedBefore = await by('interview-sessions').inputValue();
    const scrollBefore = await by('interview-dialog').locator('.interview-content').evaluate(node => node.scrollTop);
    await by('interview-close').click();
    await by('interview-dialog').waitFor({ state: 'detached' });
    check('safe close releases observation controls', !await by('interview-dialog').count() && await page.evaluate(() => !captureLocked));
    const callsBefore = await page.evaluate(() => micCalls());
    await by('interview-open').click(); await by('interview-turns').locator('.interview-turn').waitFor();
    await page.waitForFunction(() => document.querySelector('[data-testid="interview-dialog"]')?.dataset.morph === 'open');
    check('reopening retains interview text and audio without microphone access', (await by('interview-turns').innerText()).includes(text)
      && await by('interview-recordings').locator('audio').count() === 2 && await page.evaluate(() => micCalls()) === callsBefore);
    check('reopening keeps the selected interview and reading position', await by('interview-sessions').inputValue() === selectedBefore
      && Math.abs(await by('interview-dialog').locator('.interview-content').evaluate(node => node.scrollTop) - scrollBefore) <= 1);
    for (const width of [320, 390, 430]) {
      await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
      for (const task of ['words', 'audio', 'questions']) {
        await by('interview-task-' + task).click(); await page.waitForFunction(task => document.querySelector('.interview-content').dataset.task === task, task); await settle();
        check(width + 'px ' + task + ' keeps all task actions inside the single screen', await oneScreen());
        const shot = 'mobile-' + width + '-' + task + '.png'; await page.screenshot({path:resolve(output,shot)});report.screenshots.push(shot);
      }
    }
    await page.setViewportSize({width:320,height:568}); await by('interview-task-words').click(); await by('interview-add-turn').click();
    const longText = Array.from({length:18},(_,i) => '第' + (i+1) + '句：我先看同伴的位置，然后把球传过去。').join('\n');
    await by('interview-turn-text').fill(longText); await by('interview-turn-save').click();
    await by('interview-turn-save').waitFor({state:'detached'}); await settle();
    await by('interview-turns').locator('.interview-turn [data-testid^="interview-evidence-"]').last().click();
    for (const [step, fieldId, expected] of [['students','interview-evidence-subjects',12],['indicators','interview-evidence-indicators',35]]) {
      await by('interview-step-' + step).click(); await by(fieldId).waitFor(); await settle();
      const reached = new Set(await by(fieldId).locator('input').evaluateAll(inputs => inputs.map(input => input.value)));
      check('all ' + expected + ' ' + step + ' share one list', reached.size === expected && await by(fieldId + '-pages-next').count() === 0);
      const last = by(fieldId).locator('label').last(); await last.scrollIntoViewIfNeeded();
      check('320px ' + step + ' scrolls choices while the form stays fixed', await oneScreen() && await by(fieldId).locator('.interview-scroll-list').evaluate(node => node.scrollTop > 0));
    }
    await by('interview-evidence-cancel').click(); await by('interview-evidence-cancel').waitFor({state:'detached'}); await settle();
    await page.screenshot({path:resolve(output,'mobile-320-long-words.png')});report.screenshots.push('mobile-320-long-words.png');
    const reader = by('interview-turns').locator('.interview-turn .interview-reader').last();
    let collected = '', textPages = 0;
    for (;;) {
      collected += await reader.locator('.interview-reader-text').textContent(); textPages++;
      const next = reader.locator('[data-testid$="-pages-next"]');
      if (await next.isDisabled()) break;
      const previous = await reader.locator('.interview-reader-text').textContent(); await next.click();
      await page.waitForFunction(previous => [...document.querySelectorAll('.interview-turn .interview-reader-text')].at(-1).textContent !== previous, previous);
    }
    report.longTextPages = textPages;
    check('long original text is fully reachable by pages without lost Unicode or vertical scroll', collected === longText && textPages > 1 && await oneScreen());
    const firstTurn = by('interview-turns').locator('.interview-turn').first(); await firstTurn.scrollIntoViewIfNeeded();
    check('scroll returns to the previously saved original without turn pagination', (await firstTurn.innerText()).includes(text) && await by('interview-turn-pages-previous').count() === 0);
    check('no page error or external provider request', report.errors.length === 0 && report.blockedRequests.length === 0);
    report.result = 'PASSED';
  } catch (error) {
    report.result = 'FAILED'; report.failure = error.message;
    try { await page.screenshot({ path: resolve(output, 'failure.png') }); report.screenshots.push('failure.png'); } catch {}
    throw error;
  } finally { await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2)); t.diagnostic('Interview UI report: ' + output); }
});
