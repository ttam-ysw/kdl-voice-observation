import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeSourceRef } from '../fusion/online-evidence.mjs';

test('shared interview tab preserves read-only roles, exact sources, revisions and unconnected profile state', { timeout: 90000 }, async t => {
  const root = fileURLToPath(new URL('../', import.meta.url)), require = createRequire(import.meta.url);
  const { chromium } = require(resolve(process.env.KDL_TEST_MODULES || 'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules', 'playwright'));
  const output = resolve(root, 'evidence', 'm028-interview-shared-ui-' + new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(output, { recursive: true });
  const report = { environment: '390px desktop Chromium, synthetic same-class API, no audio/cloud calls; SQLite transport covered by separate integration tests', checks: [], errors: [], blocked: [] };
  const check = (name, value) => { report.checks.push({ name, pass: !!value }); assert.ok(value, name); };
  const text = '😀小甲提醒队友。', source = { materialId: 'turn-a', version: 2, text, sha256: createHash('sha256').update(text).digest('hex') };
  const interview = { id: 'interview-a', classId: 'class-a', authorId: 'alice', deviceId: 'phone-a', createdAt: '2026-10-11T01:00:00Z', state: 'completed',
    chunkCount: 1, completeAudio: false, durationMs: 1000, segments: [{ id: 'segment-a', studentIds: ['student-a'] }], chunks: [{ id: 'chunk-a', segmentId: 'segment-a', segmentSequence: 1,
      sequence: 1, startMs: 0, endMs: 1000, mimeType: 'audio/webm', byteLength: 4, sha256: '0'.repeat(64), audioReady: false }],
    outline: ['请说一次具体配合。'], outlineRevision: 0, turns: [{ id: 'turn-a', version: 2, source, speakerLabel: 'speaker-a', identity: { kind: 'student', id: 'student-a' },
      identityVersion: 1, effectiveText: text, firstFinal: null, manualOriginal: { text }, chunkIds: ['chunk-a'], audio: null, history: [],
      evidence: { revision: 1, current: { source, stale: false, identityVersion: 1, identity: { kind: 'student', id: 'student-a' }, units: [{ id: 'unit-a', subjectIds: ['student-a'], indicatorIds: ['U001'], sourceType: 'student_self_report',
        source_refs: [makeSourceRef(source, 1, 8)], audio: null, status: 'human_modified' }] }, history: [] } }] };
  // A long list and timeline expose loss of context that a single-card fixture cannot detect.
  interview.turns.unshift(...Array.from({ length: 8 }, (_, index) => {
    const id = 'turn-extra-' + index, text = '第' + (index + 1) + '段虚构访谈原话，用于检查返回位置。';
    return { ...structuredClone(interview.turns[0]), id, effectiveText: text, manualOriginal: { text },
      source: { ...source, materialId: id, text, sha256: createHash('sha256').update(text).digest('hex') }, evidence: { revision: 0, current: null, history: [] } };
  }));
  const interviews = [...Array.from({ length: 8 }, (_, index) => ({ ...structuredClone(interview), id: 'interview-extra-' + index, createdAt: '2026-10-11T02:00:00Z', turns: [],
    durationMs: index === 0 ? 62300 : index === 1 ? null : 1000, completeAudio: index === 0 ? true : index === 1 ? undefined : false,
    chunks: interview.chunks.map(chunk => ({ ...chunk, audioReady: index === 0 })) })), interview];
  const classroom = { id: 'class-a', title: '虚构访谈课堂', status: 'closed', indicatorIds: ['U001'], students: [{ id: 'student-a', name: '虚构小甲', number: 1 }],
    members: ['alice', 'bob', 'admin'].map(memberId => ({ memberId, role: memberId === 'admin' ? 'admin' : 'observer', observation: { state: 'completed' },
      reportedState: { reportedAt: new Date().toISOString(), pendingUploads: 0, pendingProcessing: 0 } })), captureLeases: [] };
  const profiles = [], calls = [];
  const shortRecords = [0,1].map(index => ({ id: 'short-' + index, classId: 'class-a', authorId: index ? 'alice' : 'bob', studentIds: ['student-a'], version: 2,
    effectiveText: '示例短观察：完成传接球练习。', firstTranscript: {text:'示例短观察：完成传接球练习。',textSource:'manual'}, revisions:[], audioReady:false,
    source:{sequence:index+1,draftId:'draft-'+index,capturedAt:'2026-10-11T0'+(index?0:3)+':00:00Z',durationMs:1000,audio:{mimeType:'audio/webm',sha256:'0'.repeat(64),byteLength:4}} }));
  const entry = await readFile(resolve(root, 'frontend/fusion-live.html'), 'utf8');
  const styles = [...entry.matchAll(/href="\.\/([^\"]+\.css)"/g)].map(match => '<link rel="stylesheet" href="/frontend/' + match[1] + '">').join('');
  const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    ${styles}<body class="fusion-demo-body fusion-card-body"><main class="fusion-phone-app"></main><script type="module">
    import {openOnlineMaterials} from '/frontend/online-materials.js';
    window.openAs=(id,role)=>{window.dialog?.destroy();window.dialog=openOnlineMaterials({mount:document.querySelector('main'), classroom:${JSON.stringify(classroom)}, member:{id,role},
      memberName: id=>({alice:'虚构观察员甲',bob:'虚构观察员乙',admin:'虚构管理员'}[id]||id),getClass:async()=>(${JSON.stringify(classroom)}),getCsrfToken:()=> 'fake',syncLocal:async()=>({}),
      fetcher:(path,init)=>fetch(path,{...init,headers:{...init.headers,'x-fixture-actor':id}})})};window.openAs('bob','observer');window.ready=true;
    </script>`;
  const json = (res, value, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
  const server = createServer(async (req, res) => {
    if (req.url === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(html); return; }
    if (req.url.startsWith('/api/')) {
      calls.push({ method: req.method, path: req.url });
      if (req.url.endsWith('/materials')) return json(res, { protocol: 'kdl.shared.v1', classId: 'class-a', materials: shortRecords });
      if (req.url.endsWith('/evidence')) return json(res, { protocol: 'kdl.evidence.v1', classId: 'class-a', bundles: [] });
      if (req.method === 'GET') return json(res, req.url.includes('interviewId=') ? { schema: 'kdl.interview.v1', interview } :
        { schema: 'kdl.interview.v1', interviews, profiles, outline: { version: 0, questions: [] }, capabilities: { cloudTranscription: false, cloudClassification: false, voiceprintRegistration: false } });
      let body = ''; for await (const chunk of req) body += chunk; const command = JSON.parse(body), p = command.payload;
      if (command.action === 'reviseTurn') {
        if (!['alice', 'admin'].includes(req.headers['x-fixture-actor'])) return json(res, { error: { message: 'forbidden' } }, 403);
        const turn = interview.turns.find(item => item.id === p.turnId); turn.history.push({ action: 'reviseTurn', actor: 'alice', at: '2026-10-11T02:00:00Z', text: turn.effectiveText });
        turn.effectiveText = p.text; turn.version++; turn.source = { ...turn.source, version: turn.version, text: p.text, sha256: createHash('sha256').update(p.text).digest('hex') }; turn.evidence.current.stale = true;
      } else if (command.action === 'voiceprint') {
        profiles.push({ id: p.profileId, identity: p.identity, state: 'awaiting_provider', providerRegistered: false, version: 1, history: [] });
        return json(res, { schema: 'kdl.interview.v1', profile: profiles.at(-1) });
      }
      return json(res, { schema: 'kdl.interview.v1', interview });
    }
    const pathname = req.url.split('?')[0], file = resolve(root, '.' + pathname);
    if (!file.startsWith(resolve(root) + sep) || !/^\/(frontend|fusion|data|storage)\/.+\.(?:mjs|js|css|png)$/.test(pathname)) { res.writeHead(404); res.end(); return; }
    try { const bytes = await readFile(file); res.writeHead(200, { 'content-type': file.endsWith('.css') ? 'text/css' : file.endsWith('.png') ? 'image/png' : 'text/javascript' }); res.end(bytes); }
    catch { res.writeHead(404); res.end(); }
  });
  await new Promise((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', done); }); t.after(() => new Promise(done => server.close(done)));
  const browser = await chromium.launch({ executablePath: process.env.KDL_TEST_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true }); t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, acceptDownloads: true }), origin = `http://127.0.0.1:${server.address().port}`;
  page.on('pageerror', error => report.errors.push(error.message));
  await page.route('**/*', route => { const url = route.request().url(); if (url.startsWith(origin + '/') || url.startsWith('blob:')) return route.continue(); report.blocked.push(url); return route.abort(); });
  const by = id => page.getByTestId(id);
  const scroll = () => by('online-materials-dialog').evaluate(node => node.scrollTop);
  const focused = id => page.evaluate(id => document.activeElement?.dataset.testid === id, id);
  const screenshot = async filename => {
    await page.waitForFunction(() => !document.querySelector('.press-copy'));
    await page.screenshot({ path: resolve(output, filename) });
  };
  const noScroll = async label => {
    await page.waitForFunction(() => !document.querySelector('.press-copy') && !document.getAnimations().some(animation => animation.playState === 'running'));
    const geometry = await by('online-materials-dialog').evaluate(node => ({ client: node.clientHeight, scroll: node.scrollHeight, width: node.clientWidth, scrollWidth: node.scrollWidth,
      clippedText: [...node.querySelectorAll('.online-reading-pages>p')].filter(text => text.checkVisibility() && text.scrollHeight > text.clientHeight + 2).map(text => text.parentElement.dataset.testid),
      cardOverflow: [...node.querySelectorAll('.online-card button')].filter(button => button.checkVisibility() && !button.classList.contains('press-copy')).filter(button => button.getBoundingClientRect().bottom > button.closest('.online-card').getBoundingClientRect().bottom + 1).map(button => button.dataset.testid),
      pagerOverlap: [...node.querySelectorAll('.online-paged-items')].filter(host => host.checkVisibility()).filter(host => {
        const stage = [...host.children].find(child => child.classList.contains('online-page-stage')), pager = [...host.children].find(child => child.classList.contains('online-page-controls'));
        return stage && pager && [...stage.children].some(child => child.checkVisibility() && child.getBoundingClientRect().bottom > pager.getBoundingClientRect().top + 1);
      }).map(host => host.dataset.testid),
      escaped: [...node.querySelectorAll('button')].filter(button => button.checkVisibility() && !button.classList.contains('press-copy') && !button.closest('.online-scroll-list')).filter(button => {
        const bounds = button.getBoundingClientRect(), shell = node.getBoundingClientRect(); return bounds.top < shell.top - 1 || bounds.bottom > shell.bottom + 1;
      }).map(button => button.dataset.testid) }));
    check(label + ' uses one screen with reachable actions', geometry.scroll <= geometry.client + 1 && geometry.scrollWidth <= geometry.width + 1 && !geometry.escaped.length && !geometry.clippedText.length && !geometry.pagerOverlap.length && !geometry.cardOverflow.length);
  };
  const openInterview = async () => {
    await by('online-interview-open-interview-a').click();
    await by('online-interview-turn-turn-a').scrollIntoViewIfNeeded();
  };
  try {
    await page.goto(origin); await page.waitForFunction(() => window.ready);
    await page.waitForFunction(() => document.querySelector('[data-testid="online-material-state-summary"]')?.textContent.startsWith('已共享'));
    await by('online-record-interview-extra-0').waitFor();
    check('duration and saved state are explicit', await by('online-record-interview-extra-0').textContent().then(value => value.includes('录音 1分2秒') && value.includes('原音已保存') && !value.includes('分块')));
    check('unknown media state is explicit', await by('online-record-interview-extra-1').textContent().then(value => value.includes('录音时长待确认') && value.includes('原音保存状态待确认')));
    check('incomplete audio is never labeled saved', await by('online-record-interview-a').textContent().then(value => value.includes('原音尚未齐全') && value.includes('9段原话') && !value.includes('原音已保存')));
    check('short observation and interview share chronological timeline', await by('online-material-pages-stage').locator('article').evaluateAll(nodes => nodes.length===11 && nodes[0].dataset.testid==='online-record-short-0' && nodes.at(-1).dataset.testid==='online-record-short-1'));
    await by('online-record-type').selectOption('observation'); check('record type filters locally', await by('online-material-pages-stage').locator('article').count()===2);
    await by('online-record-type').selectOption(''); await by('online-record-author').selectOption('bob'); check('collector filter keeps only the selected author', await by('online-material-pages-stage').locator('article').count()===1);
    await by('online-record-author').selectOption(''); await by('online-record-student').selectOption('evidence:student-a');
    check('evidence student filter uses actual referenced interview evidence', await by('online-material-pages-stage').locator('article').count()===1 && await by('online-record-interview-a').isVisible());
    await by('online-record-student').selectOption('responsible:student-a'); check('capture responsibility is a separate filter', await by('online-material-pages-stage').locator('article').count()===11);
    await by('online-record-student').selectOption('');
    await by('online-view-evidence').click(); await by('online-evidence-student').selectOption('student-a');
    await by('online-interview-evidence-open-unit-a').click(); check('indicator view opens interview original source directly',await by('online-interview-source-mark').textContent()==='小甲提醒队友。');
    await by('online-materials-close').click();
    check('return goes to original indicator view with its student filter',await by('online-evidence-student').isVisible()&&await by('online-evidence-student').inputValue()==='student-a');
    await by('online-view-materials').click();
    for (const [width, height] of [[320, 568], [390, 844], [430, 844]]) {
      await page.setViewportSize({ width, height }); await noScroll('interview list ' + width); await screenshot('mobile-list-' + width + '.png');
      await openInterview(); check('other observer remains read only at ' + width, await page.locator('[data-testid^="online-interview-edit-"]').count() === 0);
      await noScroll('interview detail ' + width); await screenshot('mobile-detail-' + width + '.png');
      await by('online-interview-turn-faces-turn-a-1').click(); await by('online-interview-evidence-unit-a').click();
      check('exact source quote highlights after emoji at ' + width, await by('online-interview-source-mark').textContent() === '小甲提醒队友。');
      await noScroll('interview source ' + width); await screenshot('mobile-source-' + width + '.png');
      await by('online-materials-close').click(); await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      check('return retains turn page, selected card and original trigger at ' + width, await by('online-interview-turn-pages-stage').evaluate(node => node.scrollTop > 0)
        && await focused('online-interview-evidence-unit-a') && await by('online-interview-turn-turn-a').getAttribute('data-selected') === 'true');
      await by('online-materials-close').click(); await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      check('return retains interview page and focus at ' + width, await by('online-material-pages-stage').evaluate(node => node.scrollTop > 0) && await focused('online-interview-open-interview-a'));
    }
    await openInterview(); await by('online-interview-detail-faces-1').click();
    const download = page.waitForEvent('download'); await by('online-interview-export-text').click(); check('partial text and source export succeeds', (await download).suggestedFilename().endsWith('.zip'));
    await page.evaluate(() => openAs('alice', 'observer')); await openInterview();
    await by('online-interview-edit-text-turn-a').click(); await by('online-interview-edit-text').fill('修改后的原话'); await by('online-interview-save-text').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="online-interview-turn-turn-a"]')?.textContent.includes('修改后的原话'));
    await by('online-interview-turn-faces-turn-a-1').click(); await by('online-interview-evidence-unit-a').click();
    check('old evidence preserves original source after revision', await by('online-interview-source-mark').textContent() === '小甲提醒队友。');
    await by('online-materials-close').click(); await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))); await by('online-interview-edit-evidence-turn-a').click();
    await by('online-interview-evidence-steps-2').click(); await page.setViewportSize({ width: 320, height: 568 }); await noScroll('shared evidence edit 320'); await screenshot('mobile-edit-320.png');
    await by('online-materials-close').click(); await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))); await by('online-materials-close').click(); await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))); await by('online-material-tools-toggle').click(); await by('online-material-utility-faces-1').click(); await by('online-record-tool-voiceprints').click();
    await by('online-voiceprint-sections-1').click(); await by('online-voiceprint-new-identity').selectOption('student:student-a'); await by('online-voiceprint-prepare').click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid^="online-voiceprint-"]').length > 5);
    await by('online-voiceprint-sections-0').click();
    check('profile stays explicitly unregistered', await by('online-interviews-view').textContent().then(value => value.includes('待接通声纹服务') && value.includes('尚未在供应商登记')));
    await noScroll('voiceprint profile 320'); await screenshot('mobile-profile-320.png');
    for (const index of [1, 2, 3]) { await page.locator('[data-testid^="online-voiceprint-faces-"][data-testid$="-' + index + '"]').click(); await noScroll('voiceprint panel ' + index + ' 320'); }
    await page.emulateMedia({ reducedMotion: 'reduce' }); await by('online-voiceprint-sections-1').click();
    check('reduced motion avoids surface animation', await page.evaluate(() => !document.getAnimations().some(animation => animation.playState === 'running')));
    check('no cloud or audio request made', report.blocked.length === 0 && !calls.some(call => call.path.includes('/audio')));
    check('no captured UI errors', await by('online-materials-dialog').locator('.online-error').evaluateAll(nodes => nodes.every(node => !node.textContent.trim())));
    check('no page errors', report.errors.length === 0);
  } catch (error) { report.failure = error.message; await screenshot('failure.png'); throw error; }
  finally { await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify({ output, checks: report.checks.length, failure: report.failure })); }
});
