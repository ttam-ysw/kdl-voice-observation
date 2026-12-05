import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeSourceRef } from '../fusion/online-evidence.mjs';

test('shared evidence keeps source identity, recovery and navigation across responsive layouts', { timeout: 120000 }, async t => {
  const root = fileURLToPath(new URL('../', import.meta.url)), require = createRequire(import.meta.url);
  const { chromium } = require(resolve(process.env.KDL_TEST_MODULES || 'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules', 'playwright'));
  const mode = process.env.KDL_EVIDENCE_UI_CAPTURE === 'before' ? 'before' : 'after';
  const output = resolve(root, 'evidence', 'm028-evidence-ui-' + mode + '-' + new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(output, { recursive: true });
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  const report = { mode, environment: 'Actual frontend in local Chromium; synthetic HTTP data and audio; no real model, student data, cloud or device acceptance',
    checks: [], errors: [], blocked: [], screenshots: [], files: {} };
  for (const file of ['frontend/online-materials.js', 'frontend/online-evidence.js', 'frontend/online-classroom.css', 'tests/m028-evidence-ui-browser.test.mjs'])
    report.files[file] = hash(await readFile(resolve(root, file)));
  const check = (name, pass, detail) => { report.checks.push({ name, pass: !!pass, detail }); assert.ok(pass, name); };
  const audio = Buffer.alloc(44 + 16000);
  audio.write('RIFF', 0); audio.writeUInt32LE(audio.length - 8, 4); audio.write('WAVEfmt ', 8); audio.writeUInt32LE(16, 16);
  audio.writeUInt16LE(1, 20); audio.writeUInt16LE(1, 22); audio.writeUInt32LE(8000, 24); audio.writeUInt32LE(16000, 28);
  audio.writeUInt16LE(2, 32); audio.writeUInt16LE(16, 34); audio.write('data', 36); audio.writeUInt32LE(16000, 40);
  const classroom = { id: 'ui-class', title: '虚构课堂 · 传接球与同伴配合', status: 'closing', indicatorIds: ['U001', 'U002'],
    students: [{ id: 'student-a', name: '虚构小甲', number: '1' }, { id: 'student-b', name: '虚构小乙', number: '2' }],
    members: [{ memberId: 'author', observation: { state: 'paused' }, reportedState: { reportedAt: new Date().toISOString(), pendingUploads: 1, pendingProcessing: 0 } }],
    captureLeases: [] };
  let materials, bundles, calls = [], failSave = false, failLoad = false, syncCount = 0;
  function reset() {
    classroom.members[0].reportedState.pendingUploads = 1;
    classroom.members[0].reportedState.reportedAt = new Date().toISOString();
    materials = Array.from({ length: 10 }, (_, n) => {
      const text = n === 0 ? '😀虚构小甲看到右侧空位，提醒同伴接应，并将球传给虚构小乙。'
        : n === 1 ? '虚构小乙失去球权后回追，站回防守位置。'
        : '第' + (n + 1) + '次虚构记录：小甲与同伴继续完成传接球练习。' + (n === 7 ? '这是用于检查长文本换行的合成课堂描述。'.repeat(25) : '');
      return { id: 'material-' + (n + 1), classId: classroom.id, authorId: 'author', studentIds: ['student-a', 'student-b'], version: 2,
        effectiveText: text, firstTranscript: { text, textSource: 'manual' }, revisions: [], audioReady: n !== 8,
        source: { sequence: n + 1, draftId: 'draft-' + n, capturedAt: '2026-10-11T01:' + String(n).padStart(2, '0') + ':00Z', durationMs: 1000,
          audio: { byteLength: audio.length, sha256: hash(audio), mimeType: 'audio/wav' } } };
    });
    bundles = materials.map((material, n) => {
      const source = { materialId: material.id, version: 2, text: material.effectiveText, sha256: hash(material.effectiveText) };
      const unit = { id: 'unit-' + (n + 1), subjectIds: [n === 1 ? 'student-b' : 'student-a'], indicatorIds: [n === 1 ? 'U002' : 'U001'],
        sourceType: 'observer_description', source_refs: [makeSourceRef(source, n === 0 ? 1 : 0, Math.min([...source.text].length, n === 0 ? 22 : 26))],
        audio: null, status: n === 1 ? 'candidate' : n === 2 ? 'rejected' : 'human_modified' };
      return { materialId: material.id, revision: 1, available: n === 5, status: n === 5 ? 'failed' : 'unavailable',
        jobs: n === 5 ? [{ id: 'fixture-old-classification', materialId: material.id, sourceVersion: material.version, sourceHash: source.sha256, status: 'failed', retryOf: null }] : [],
        current: n === 9 ? null : { id: 'batch-' + (n + 1), revision: 1, origin: n === 1 ? 'model' : 'human', source, units: [unit], stale: n === 3 },
        history: [] };
    });
    failSave = false; failLoad = false;
  }
  reset();
  const entry = await readFile(resolve(root, 'frontend/fusion-live.html'), 'utf8');
  const styles = [...entry.matchAll(/href="\.\/([^"]+\.css)"/g)].map(match => '<link rel="stylesheet" href="/frontend/' + match[1] + '">').join('');
  const html = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' + styles
    + '<body class="fusion-demo-body fusion-card-body"><div id="app" class="fusion-phone-app"><button id="open" style="min-height:44px">打开同课资料</button></div>'
    + '<script type="module">import {openOnlineMaterials} from "/frontend/online-materials.js";'
    + 'const trigger=document.querySelector("#open"); trigger.onclick=()=>{window.dialog?.destroy();window.dialog=openOnlineMaterials({'
    + 'mount:document.querySelector("#app"),trigger,classroom:' + JSON.stringify(classroom) + ',member:{id:"author",role:"observer"},memberName:()=>"虚构观察员",'
    + 'getClass:async()=>await(await fetch("/fixture/classroom")).json(),getCsrfToken:()=>"fixture",syncLocal:async()=>{await fetch("/fixture/sync",{method:"POST"});return {}}});};trigger.click();window.ready=true;</script></body></html>';
  const json = (res, value, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
  const server = createServer(async (req, res) => {
    if (req.url === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(html); return; }
    if (req.url === '/favicon.ico') { res.writeHead(204); res.end(); return; }
    if (req.url.startsWith('/fixture/')) {
      const action = req.url.slice('/fixture/'.length);
      if (action === 'classroom') return json(res, classroom);
      if (action === 'reset') reset();
      if (action === 'ready') { materials.forEach(item => { item.audioReady = true; }); classroom.members[0].reportedState.pendingUploads = 0; }
      if (action === 'empty') { materials = []; bundles = []; }
      if (action === 'remove') { materials = materials.filter(item => item.id !== 'material-1'); bundles = bundles.filter(item => item.materialId !== 'material-1'); }
      if (action === 'stale') { materials[0].version++; materials[0].effectiveText = '已经修订的新文字，不能把旧引用套上来。'; bundles[0].current.stale = true; }
      if (action === 'fail-save') failSave = true;
      if (action === 'allow-save') failSave = false;
      if (action === 'fail-load') failLoad = true;
      if (action === 'invalid') bundles[0].current.units[0].source_refs[0].quote = '与原文不匹配的合成错误引用';
      if (action === 'sync') { syncCount++; await new Promise(done => setTimeout(done, 120)); }
      return json(res, { ok: true });
    }
    if (req.url.startsWith('/api/')) {
      calls.push({ path: req.url, method: req.method });
      if (req.method === 'GET') {
        if (req.url.startsWith('/api/online/interviews')) return json(res, { schema: 'kdl.interview.v1', interviews: [], profiles: [], outline: { version: 0, questions: [] }, capabilities: {} });
        if (req.url.startsWith('/api/online/interviews')) return json(res, { schema: 'kdl.interview.v1', interviews: [], profiles: [], outline: { version: 0, questions: [] }, capabilities: {} });
        if (req.url.endsWith('/materials')) return failLoad ? json(res, { error: { message: '合成刷新失败，已有资料仍可查看。' } }, 503)
          : json(res, { protocol: 'kdl.shared.v1', classId: classroom.id, materials });
        if (req.url.endsWith('/evidence')) return json(res, { protocol: 'kdl.evidence.v1', classId: classroom.id, bundles });
        if (req.url.endsWith('/audio')) { res.writeHead(200, { 'content-type': 'audio/wav' }); res.end(audio); return; }
      }
      if (req.url.endsWith('/classification')) {
        await new Promise(done => setTimeout(done, 120));
        return json(res, { error: { message: '合成失败：分类未完成，人工修订仍保留。' } }, 503);
      }
      if (req.url.endsWith('/evidence-revisions')) {
        let bytes = ''; for await (const part of req) bytes += part; const body = JSON.parse(bytes);
        calls.at(-1).body = body;
        await new Promise(done => setTimeout(done, 120));
        if (failSave) return json(res, { error: { message: '合成保存失败，输入仍保留。' } }, 503);
        const id = req.url.split('/')[4], material = materials.find(item => item.id === id), bundle = bundles.find(item => item.materialId === id);
        bundle.history.push(structuredClone(bundle.current)); bundle.revision++;
        bundle.current = { id: 'saved-' + bundle.revision, revision: bundle.revision, origin: 'human', source: { materialId: id, version: material.version,
          text: material.effectiveText, sha256: hash(material.effectiveText) }, units: body.units, stale: false };
        return json(res, { protocol: 'kdl.evidence.v1', bundle });
      }
      return json(res, { error: { message: 'fixture route not found' } }, 404);
    }
    const pathname = req.url.split('?')[0], file = resolve(root, '.' + pathname);
    if (!file.startsWith(root) || !/^\/(?:frontend|fusion|data|storage)\/.+\.(?:mjs|js|css|png)$/.test(pathname)) { res.writeHead(404); res.end(); return; }
    try { const bytes = await readFile(file); res.writeHead(200, { 'content-type': file.endsWith('.css') ? 'text/css' : file.endsWith('.png') ? 'image/png' : 'text/javascript' }); res.end(bytes); }
    catch { res.writeHead(404); res.end(); }
  });
  await new Promise((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', done); });
  t.after(() => new Promise(done => server.close(done)));
  const browser = await chromium.launch({ executablePath: process.env.KDL_TEST_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, acceptDownloads: true }), origin = 'http://127.0.0.1:' + server.address().port;
  page.setDefaultTimeout(7000);
  page.on('pageerror', error => report.errors.push(error.message));
  await page.route('**/*', route => { const url = route.request().url(); if (url.startsWith(origin + '/') || url.startsWith('blob:')) return route.continue(); report.blocked.push(url); return route.abort(); });
  const by = id => page.getByTestId(id);
  const open = async () => { await page.goto(origin); await page.waitForFunction(() => window.ready); await by('online-record-material-1').waitFor(); await by('online-view-evidence').click(); };
  const screenshot = async name => { await page.waitForFunction(() => !document.querySelector('.press-copy') && !document.getAnimations().some(animation => animation.playState === 'running')); const filename = name + '.png'; await page.screenshot({ path: resolve(output, filename) }); report.screenshots.push(filename); };
  const scenario = action => page.evaluate(action => fetch('/fixture/' + action, { method: 'POST' }), action);
  const refresh = async () => { await by('online-materials-refresh').click(); await page.waitForFunction(() => !document.querySelector('[data-testid="online-materials-refresh"]').disabled); };
  const chooseMaterial = index => by('online-evidence-pages-stage').locator(':scope > article,:scope > section').nth(index).scrollIntoViewIfNeeded();
  const noScroll = async label => {
    await page.waitForFunction(() => !document.querySelector('[data-page-ghost]') && !document.getAnimations().some(animation => animation.playState === 'running'));
    const layout = await by('online-materials-dialog').evaluate(node => ({ height: node.clientHeight, content: node.scrollHeight, width: node.clientWidth, wide: node.scrollWidth,
      top: node.getBoundingClientRect().top, bottom: node.getBoundingClientRect().bottom, viewport: innerHeight,
      clippedText: [...node.querySelectorAll('.online-reading-pages>p')].filter(text => text.checkVisibility() && text.scrollHeight > text.clientHeight + 2).map(text => text.parentElement.dataset.testid),
      cardOverflow: [...node.querySelectorAll('.online-card button')].filter(button => button.checkVisibility() && !button.classList.contains('press-copy')).filter(button => button.getBoundingClientRect().bottom > button.closest('.online-card').getBoundingClientRect().bottom + 1).map(button => button.dataset.testid),
      pagerOverlap: [...node.querySelectorAll('.online-paged-items')].filter(host => host.checkVisibility()).filter(host => {
        const stage = [...host.children].find(child => child.classList.contains('online-page-stage')), pager = [...host.children].find(child => child.classList.contains('online-page-controls'));
        return stage && pager && [...stage.children].some(child => child.checkVisibility() && child.getBoundingClientRect().bottom > pager.getBoundingClientRect().top + 1);
      }).map(host => host.dataset.testid),
      escapedButtons: [...node.querySelectorAll('button')].filter(button => button.checkVisibility() && !button.classList.contains('press-copy') && !button.closest('.online-scroll-list')).filter(button => {
        const bounds = button.getBoundingClientRect(), shell = node.getBoundingClientRect(); return bounds.top < shell.top - 1 || bounds.bottom > shell.bottom + 1;
      }).map(button => button.dataset.testid) }));
    check(label + ' stays on one screen with reachable actions', layout.content <= layout.height + 1 && layout.wide <= layout.width + 1 && layout.top >= 0 && layout.bottom <= layout.viewport + 1 && !layout.escapedButtons.length && !layout.clippedText.length && !layout.pagerOverlap.length && !layout.cardOverflow.length, layout);
  };
  const utility = async visible => {
    if (await by('online-material-utility-panel').isVisible() !== visible) await by('online-material-tools-toggle').click();
  };
  try {
    for (const [width, height] of [[320, 568], [390, 844], [430, 844]]) {
      await page.setViewportSize({ width, height }); await open();
      await by('online-view-materials').click(); await by('online-material-pages-stage').locator(':scope > article').nth(7).scrollIntoViewIfNeeded();
      await by('online-material-open-material-8').click(); await noScroll('long original material ' + width); await screenshot('material-' + width); await by('online-materials-close').click(); await by('online-view-evidence').click();
      await noScroll('evidence list ' + width); await screenshot('evidence-list-' + width);
      const colors = await page.locator('.online-material-tabs button').evaluateAll(nodes => nodes.map(node => getComputedStyle(node).color + '|' + getComputedStyle(node).backgroundColor));
      check('two task views retain distinct KDL colors at ' + width, colors.length === 2 && new Set(colors).size === 2);
      await by('online-evidence-source-unit-1').click();
      check('source quote is exact at ' + width, await by('online-evidence-mark').allTextContents().then(values => values.join('') === bundles[0].current.units[0].source_refs[0].quote));
      await noScroll('evidence source ' + width); await screenshot('evidence-source-' + width);
      await by('online-evidence-edit-unit-1').click(); await by('online-evidence-edit-steps-2').click();
      await noScroll('evidence editor ' + width); await screenshot('evidence-editor-' + width);
      await by('online-materials-close').click(); await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))); await by('online-evidence-student').selectOption('student-a');
      await chooseMaterial(6); await by('online-evidence-source-unit-8').click();
      check('long source is paginated without losing source range at ' + width, Number(await by('online-evidence-source-reading').getAttribute('data-page-count')) > 1);
      await by('online-materials-close').click(); await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      check('return keeps filter, page, selected card and focus at ' + width, await by('online-evidence-student').inputValue() === 'student-a'
        && await by('online-evidence-pages-stage').evaluate(node => node.scrollTop > 0) && await by('online-evidence-unit-unit-8').getAttribute('data-selected') === 'true'
        && await by('online-evidence-source-unit-8').evaluate(node => document.activeElement === node));
      await noScroll('returned evidence list ' + width);
    }
    await page.setViewportSize({ width: 390, height: 844 }); await scenario('reset'); await open();
    await by('online-evidence-source-unit-1').click(); await scenario('stale'); await refresh();
    check('stale source remains historical', await by('online-evidence-source-version-text').textContent() !== materials[0].effectiveText && (await by('online-evidence-detail').textContent()).includes('历史'));
    await scenario('remove'); await refresh(); check('removed item clears source', await by('online-evidence-source-version-text').count() === 0);
    await scenario('reset'); await open(); await by('online-evidence-source-unit-1').click(); await scenario('invalid'); await refresh();
    check('invalid reference is never highlighted', await by('online-evidence-mark').count() === 0 && (await by('online-evidence-detail').textContent()).includes('引用与来源文字不一致'));
    await scenario('reset'); await open(); await by('online-evidence-source-unit-1').click(); await scenario('fail-load'); await refresh();
    check('failed refresh retains source and retry', await by('online-evidence-source-version-text').textContent() === materials[0].effectiveText && await by('online-materials-refresh').isVisible());
    await scenario('reset'); await open(); await by('online-evidence-faces-material-1-1').click();
    check('model disabled and human association remain explicit', (await by('online-evidence-material-material-1').textContent()).includes('人工修订') && !(await by('online-evidence-classify-material-1').isEnabled()));
    await chooseMaterial(5); await by('online-evidence-faces-material-6-1').click();
    const beforeCalls = calls.filter(item => item.path.endsWith('/classification')).length;
    await by('online-evidence-classify-material-6').evaluate(node => { node.click(); node.click(); });
    await page.waitForFunction(() => document.querySelector('[data-testid="online-evidence-material-material-6"]').textContent.includes('合成失败'));
    check('repeated retry invokes once', calls.filter(item => item.path.endsWith('/classification')).length === beforeCalls + 1);
    await chooseMaterial(0); await by('online-evidence-faces-material-1-0').click(); await by('online-evidence-source-unit-1').click(); await by('online-evidence-edit-unit-1').click();
    await by('online-evidence-edit-steps-2').click(); await by('online-evidence-indicator-U002').check(); await scenario('fail-save');
    await by('online-evidence-save').evaluate(node => { node.click(); node.click(); });
    await page.waitForFunction(() => document.querySelector('.online-evidence-editor')?.textContent.includes('合成保存失败'));
    check('failed save preserves selection and source', await by('online-evidence-indicator-U002').isChecked() && bundles[0].current.units[0].indicatorIds.length === 1 && calls.filter(item => item.path.endsWith('/evidence-revisions')).length === 1);
    await refresh(); check('refresh cannot discard edit', await by('online-evidence-indicator-U002').isChecked());
    await scenario('allow-save'); await by('online-evidence-save').click(); await page.waitForFunction(() => !document.querySelector('[data-testid="online-evidence-save"]'));
    check('save preserves first source and prior version', bundles[0].current.units[0].indicatorIds.includes('U002') && bundles[0].history.length === 1 && materials[0].firstTranscript.text === bundles[0].current.source.text);
    await utility(true); const oldSync = syncCount; await by('online-materials-sync').evaluate(node => { node.click(); node.click(); });
    await page.waitForFunction(() => !document.querySelector('[data-testid="online-materials-sync"]').disabled);
    check('recovery submits once', syncCount === oldSync + 1); await noScroll('status and export');
    await by('online-material-utility-faces-1').click(); const download = page.waitForEvent('download'); await by('online-export-text').click(); check('text and source export succeeds', (await download).suggestedFilename().endsWith('.zip'));
    await by('online-material-tools-back').click(); await scenario('empty'); await refresh();
    check('empty state clears old content and preserves refresh', await by('online-evidence-unit-unit-1').count() === 0 && await by('online-materials-refresh').isVisible());
    await by('online-materials-close').click(); await by('online-materials-dialog').waitFor({ state: 'detached' }); check('close restores trigger focus', await page.locator('#open').evaluate(node => document.activeElement === node));
    check('no page errors or external calls', !report.errors.length && !report.blocked.length, { errors: report.errors, blocked: report.blocked });
  } catch (error) { report.failure = error.message; await screenshot('failure'); throw error; }
  finally { report.calls = calls; await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify({ output, mode, checks: report.checks.length, failure: report.failure })); }
});
