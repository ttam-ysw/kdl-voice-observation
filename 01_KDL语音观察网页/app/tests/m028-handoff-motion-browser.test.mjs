import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { appRoot } from '../scripts/files.mjs';
import { buildCurrentObservation } from '../scripts/current-observation.mjs';
import { localAssets } from '../scripts/m014-local.mjs';
import { browserDependencies, createSharedBrowserFixture, sharedMembers } from './m028/shared-browser-fixture.mjs';

test('sketch arrows, interrupted flips, staged cards and handoff rollback use real ownership state', { timeout: 120000 }, async t => {
  const output = resolve(appRoot, 'evidence', 'm028-handoff-motion-' + new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(output, { recursive: true });
  const outputDirectory = resolve(appRoot, 'dist-current-observation-handoff-check');
  const manifest = await buildCurrentObservation({ outputDirectory }), built = await localAssets({ outputDirectory });
  const fixture = await createSharedBrowserFixture(built), { chromium, executablePath } = browserDependencies();
  const browser = await chromium.launch({ executablePath, headless: true, args: ['--disable-background-networking', '--no-proxy-server'] });
  t.after(async () => { await browser.close(); await fixture.close(); });
  const report = { buildSha256: manifest.sha256, environment: 'Windows Chrome, fictional isolated HTTPS/SQLite, emulated phones; synthetic send failure. No paid service or real-device performance claim.', checks: [], errors: [], external: [] };
  const check = (name, pass, detail) => { report.checks.push({ name, pass: !!pass, detail }); assert.ok(pass, name); };
  const command = (actor, command, payload) => fixture.store.execute(sharedMembers[actor], { operationId: randomUUID(), expectedRevision: fixture.store.workspace(sharedMembers[actor]).revision, command, payload }).result;
  const roster = command('admin', 'saveRoster', { schoolName: '交接示例学校', className: '示例班', students: Array.from({ length: 18 }, (_, i) => ({ name: '学生' + (i + 1), number: String(i + 1) })) });
  for (const [actor, name] of [['first', '观察员甲'], ['second', '观察员乙']]) command('admin', 'setRole', { memberId: sharedMembers[actor], role: 'observer', displayName: name });
  const classroom = command('admin', 'createClass', { title: '收发与连续翻牌检查', rosterId: roster.id, visibility: 'public', studentIds: roster.students.map(s => s.id), indicatorIds: ['U001'], plannedStartAt: new Date(Date.now() + 60000).toISOString(), plannedEndAt: new Date(Date.now() + 3600000).toISOString() });
  for (const actor of ['first', 'second']) command(actor, 'joinClass', { classId: classroom.id });
  command('first', 'claimStudents', { classId: classroom.id, studentIds: roster.students.slice(0, 11).map(s => s.id) });
  command('second', 'claimStudents', { classId: classroom.id, studentIds: roster.students.slice(11, 16).map(s => s.id) });
  const incoming = roster.students.slice(11, 15).map(student => command('second', 'sendHandoff', { classId: classroom.id, studentIds: [student.id], toMemberId: sharedMembers.first }));
  const current = () => fixture.store.classDetails(sharedMembers.first, classroom.id).classroom;
  const owner = id => current().assignments.find(item => item.studentId === id)?.memberId;
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, ignoreHTTPSErrors: true, reducedMotion: 'no-preference' });
  let failSend = false, sendCalls = 0;
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== fixture.origin && url.protocol !== 'blob:') { report.external.push(url.origin + url.pathname); return route.abort(); }
    const body = request.method() === 'POST' ? request.postDataJSON() : null;
    if (body?.command === 'sendHandoff') { sendCalls++; if (failSend) return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { message: '模拟发送失败，卡片仍保留。' } }) }); }
    const asset = built.assets.get(url.pathname);
    return asset ? route.fulfill({ status: 200, contentType: asset.type, body: asset.bytes }) : route.continue();
  });
  await context.addInitScript(() => {
    window.motionSamples = [];
    const native = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      const sample = { target: this.dataset.testid || this.className?.baseVal || this.className, frames, options, at: performance.now(), text: this.textContent, state: 'running' };
      window.motionSamples.push(sample); const effect = Reflect.apply(native, this, [frames, options]);
      effect.finished.then(() => { sample.state = 'finished'; }, () => { sample.state = 'cancelled'; }); return effect;
    };
  });
  const page = await context.newPage(); page.setDefaultTimeout(12000); page.on('pageerror', e => report.errors.push(e.message));
  const by = id => page.getByTestId(id);
  const settled = () => page.waitForFunction(() => !document.querySelector('.press-copy') && !document.querySelector('[data-page-ghost]')
    && document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).every(a => a.playState !== 'running'));
  const shot = async name => { await settled(); await page.screenshot({ path: resolve(output, name + '.png') }); };
  try {
    await page.goto(fixture.origin + '/#member=' + fixture.credentials.first.token);
    await by('online-card-' + classroom.id).click(); await by('online-own-deck').waitFor(); await settled();
    const detailStart = await by('online-student-' + roster.students[0].id).evaluate(card => {
      window.detailCard = card; const before = card.getBoundingClientRect(); card.click();
      const dialog = document.querySelector('[data-testid="online-materials-dialog"]'), after = dialog.getBoundingClientRect();
      return { same: dialog.querySelector('.candidate-card') === card,
        jump: Math.max(...['left','top','width','height'].map(key => Math.abs(before[key] - after[key]))) };
    });
    check('student records start from the actual tapped card without a position jump', detailStart.same && detailStart.jump < 1.5, detailStart);
    await page.waitForTimeout(270);
    check('student records rotate while enlarging rather than slide in', await by('online-materials-dialog').evaluate(node => {
      const rotor = node.querySelector('.online-card-detail-rotor'), matrix = new DOMMatrix(getComputedStyle(rotor).transform);
      return node.getBoundingClientRect().width > 110 && Math.abs(matrix.m13) > .1 && node.dataset.motionState === 'opening';
    }));
    await page.screenshot({ path: resolve(output, 'student-card-opening.png') });
    await settled();
    check('student card back contains usable locally filtered records', await by('online-materials-dialog').evaluate(node =>
      node.dataset.motionState === 'open' && new DOMMatrix(getComputedStyle(node.querySelector('.online-card-detail-rotor')).transform).m11 < -.99
      && node.scrollHeight <= node.clientHeight + 1) && await page.locator('[data-testid="online-record-filters"] select').first().inputValue() === 'responsible:' + roster.students[0].id);
    await shot('student-card-back');
    await by('online-materials-close').click(); await by('online-materials-dialog').waitFor({state:'detached'});
    check('closing records restores the same card and focus to its original fan', await by('online-student-' + roster.students[0].id).evaluate(card => card === window.detailCard && card.parentElement.classList.contains('online-student-fan') && document.activeElement === card));
    const interruptedDetail = await by('online-student-' + roster.students[1].id).evaluate(async card => {
      card.click(); await new Promise(done => setTimeout(done, 90));
      const node = document.querySelector('[data-testid="online-materials-dialog"]'), rotor = node.querySelector('.online-card-detail-rotor');
      const before = node.getBoundingClientRect(), from = getComputedStyle(rotor).transform;
      node.dispatchEvent(new Event('cancel', {cancelable:true}));
      const after = node.getBoundingClientRect(), to = getComputedStyle(rotor).transform;
      return { jump: Math.max(...['left','top','width','height'].map(key=>Math.abs(before[key]-after[key]))), sameRotation: from === to };
    });
    check('returning during expansion continues from the current pose', interruptedDetail.jump < 1.5 && interruptedDetail.sameRotation, interruptedDetail);
    await by('online-materials-dialog').waitFor({state:'detached'});
    await page.emulateMedia({reducedMotion:'reduce'});
    await by('online-student-' + roster.students[2].id).evaluate(card=>card.click());
    await page.waitForFunction(()=>document.querySelector('[data-testid="online-materials-dialog"]')?.dataset.motionState==='open');
    check('reduced-motion card detail is readable without running a flip', await by('online-materials-dialog').evaluate(node=>node.getAnimations({subtree:true}).every(a=>a.playState!=='running')));
    for(const [width,height] of [[320,568],[430,932],[390,844]]) {
      await page.setViewportSize({width,height});
      check('expanded card adapts to phone bounds with local reading at '+width, await by('online-materials-dialog').evaluate(node=>{
        const box=node.getBoundingClientRect(), back=node.querySelector('.online-card-detail-back');
        return box.left>=0 && box.right<=innerWidth+1 && box.top>=0 && box.bottom<=innerHeight+1 && back.scrollHeight<=back.clientHeight+1;
      }));
    }
    await by('online-materials-close').click(); await by('online-materials-dialog').waitFor({state:'detached'});
    await page.emulateMedia({reducedMotion:'no-preference'});
    for (const interval of [0, 35, 130, 420]) {
      const samples = await page.evaluate(async interval => {
        const deck = document.querySelector('[data-testid="online-own-deck"]'), max = 2, rows = [];
        let expected = Number(deck.dataset.targetPage);
        for (const delta of [1, 1, -1, 1, -1, -1, 1]) {
          const before = [...deck.querySelectorAll('.card-turn')].map(n => getComputedStyle(n).transform);
          const control = deck.querySelector(delta > 0 ? '.online-deck-next' : '.online-deck-previous');
          expected = Math.max(0, Math.min(max, expected + delta)); control.click();
          const after = [...deck.querySelectorAll('.card-turn')].map(n => getComputedStyle(n).transform);
          const distance = before.map((value, i) => { const a = new DOMMatrixReadOnly(value), b = new DOMMatrixReadOnly(after[i]); return Math.max(...['m11','m13','m31','m33'].map(k => Math.abs(a[k] - b[k]))); });
          rows.push({ expected, actual: Number(deck.dataset.targetPage), jump: Math.max(...distance) });
          await new Promise(done => setTimeout(done, interval));
        }
        return rows;
      }, interval);
      await settled();
      check('every click contributes and interrupted face pose is continuous at ' + interval + 'ms', samples.every(s => s.expected === s.actual && s.jump < .04), samples);
      const target = samples.at(-1).expected;
      check('flips finish on complete expected group at ' + interval + 'ms', await by('online-own-deck').getAttribute('data-page') === String(target)
        && JSON.stringify(await by('online-own-deck').locator('.candidate-card:not([hidden])').evaluateAll(nodes => nodes.map(n => n.dataset.studentId))) === JSON.stringify(roster.students.slice(target * 5, target * 5 + 5).filter(s => roster.students.indexOf(s) < 11).map(s => s.id)));
    }
    while (await by('online-own-deck').getAttribute('data-target-page') !== '0') { await by('online-own-deck').locator('.online-deck-previous').click(); await settled(); }
    const waves = await by('online-own-deck').evaluate(async deck => {
      const items = [...deck.querySelectorAll('.candidate-card')], samples = [];
      const read = () => items.map(node => {
        const matrix = new DOMMatrixReadOnly(getComputedStyle(node.querySelector('.card-turn')).transform);
        return node.querySelector(matrix.m11 >= 0 ? '.face-front' : '.face-back')?.dataset.faceSubject || '';
      });
      samples.push({ at: 0, ids: read() });
      for (const direction of ['next', 'previous', 'next']) deck.querySelector('.online-deck-' + direction).click();
      const started = performance.now();
      while (performance.now() - started < 1800) { await new Promise(requestAnimationFrame); samples.push({ at: performance.now() - started, ids: read() }); }
      return samples;
    });
    const crossings = Array.from({ length: 5 }, (_, i) => waves.filter((sample, j) => j && sample.ids[i] !== waves[j - 1].ids[i]).map(sample => sample.at));
    report.waves = { samples: waves, crossings };
    check('three rapid clicks produce three ordered waves instead of a simultaneous group flip', crossings.every(times => times.length === 3)
      && [0, 1, 2].every(wave => crossings[0][wave] - crossings[4][wave] > 50), crossings);
    await settled();
    await by('online-own-deck').locator('.candidate-card:not([hidden])').first().evaluate(card=>card.click());
    await settled(); await shot('second-group-card-back');
    check('a card reached by flipping the fan opens the same two-sided detail', await by('online-materials-dialog').evaluate(node=>node.dataset.motionState==='open'&&!!node.querySelector('.online-card-detail-front .candidate-card')));
    await by('online-materials-close').click(); await by('online-materials-dialog').waitFor({state:'detached'});
    await by('online-section-students').click(); await by('online-handoff-stage').waitFor(); await settled();
    for (const [width, height] of [[320,568],[390,844],[430,932]]) {
      await page.setViewportSize({ width, height }); await settled();
      const geometry = await by('online-handoff-stage').evaluate(stage => {
        const send = stage.querySelector('[data-testid="online-handoff-send"]').getBoundingClientRect(), area = stage.getBoundingClientRect();
        const incoming = stage.querySelector('.online-handoff-incoming'), box = incoming.getBoundingClientRect();
        return { fits: stage.scrollHeight <= stage.clientHeight + 1 && area.bottom <= innerHeight + 1,
          overlaps: [...stage.querySelectorAll('.candidate-card:not([hidden])')].some(n => { const r=n.getBoundingClientRect(); return r.bottom>send.top && r.left<send.right && r.right>send.left; }),
          fullRows: [...incoming.children].filter(n => { const r=n.getBoundingClientRect(); return r.top>=box.top && r.bottom<=box.bottom; }).length,
          localScroll: incoming.scrollHeight>incoming.clientHeight, svgArrows: stage.querySelectorAll('.online-handoff-graphic').length };
      });
      check('arrow stage and send button fit at ' + width, geometry.fits && !geometry.overlaps && geometry.localScroll && geometry.svgArrows >= 10, geometry);
      if (width >= 390) check('three complete messages are visible with remaining messages locally scrollable ' + width, geometry.fullRows === 3, geometry);
      await shot('arrows-' + width);
    }
    await page.setViewportSize({ width:390,height:844 });
    check('unselected handoff hides the send route and curved arrow', await by('online-handoff-route').count() === 0 && await page.locator('.online-handoff-lift').count() === 0);
    const stacking = await page.evaluate(async ids => {
      const results = [];
      for (const id of ids) {
        const card = document.querySelector('[data-testid="online-send-'+id+'"]'); card.click();
        await new Promise(done=>setTimeout(done,620));
        const route = document.querySelector('.online-handoff-staged'); route.click();
        const frames = [], start = performance.now();
        while (performance.now()-start < 700) {
          await new Promise(requestAnimationFrame);
          const fan = document.querySelector('[data-testid="online-send-deck"] .online-student-fan');
          const neighbors = [...fan.querySelectorAll('.candidate-card')].filter(n=>n!==card && !n.hidden);
          let overlaps=0, wrong=0;
          const a=card.getBoundingClientRect();
          for(const neighbor of neighbors) {
            const b=neighbor.getBoundingClientRect(), left=Math.max(a.left,b.left), right=Math.min(a.right,b.right), top=Math.max(a.top,b.top), bottom=Math.min(a.bottom,b.bottom);
            if(right<=left || bottom<=top) continue;
            for(const xf of [.25,.5,.75]) for(const yf of [.25,.5,.75]) {
              const hits=[...new Set(document.elementsFromPoint(left+(right-left)*xf,top+(bottom-top)*yf).map(n=>n.closest('.candidate-card')).filter(Boolean))];
              if(!hits.includes(card)||!hits.includes(neighbor)) continue;
              overlaps++;
              const expected=Number(card.style.zIndex)>Number(neighbor.style.zIndex)?card:neighbor;
              if(hits.indexOf(expected)>hits.indexOf(expected===card?neighbor:card)) wrong++;
            }
          }
          frames.push({at:performance.now()-start,inFan:card.parentElement===fan,overlaps,wrong,z:card.style.zIndex});
        }
        results.push({id,frames});
      }
      return results;
    }, [0,2,4].map(i=>roster.students[i].id));
    report.returnStacking=stacking;
    check('left, middle and right cards return in their final fan layer throughout movement', stacking.every(run=>run.frames.every(frame=>frame.inFan)));
    check('frame-by-frame overlap hit testing keeps the correct neighboring card in front through landing', stacking.every(run=>run.frames.filter(f=>f.overlaps>0).length>8 && run.frames.every(f=>f.wrong===0)), stacking.map(run=>({id:run.id,frames:run.frames.length,overlapFrames:run.frames.filter(f=>f.overlaps).length,wrong:run.frames.reduce((n,f)=>n+f.wrong,0)})));
    await page.evaluate(() => { window.originalCards = new Map([...document.querySelectorAll('[data-testid="online-send-deck"] .candidate-card')].map(n => [n.dataset.studentId, n])); });
    const positions = await page.evaluate(async ids => {
      const samples = [];
      for (const [index, id] of ids.entries()) {
        const node = document.querySelector(`[data-testid="online-send-${id}"]`), from = node.getBoundingClientRect();
        node.click(); const to = node.getBoundingClientRect();
        samples.push({ id, jump: Math.max(...['left', 'top', 'width', 'height'].map(k => Math.abs(from[k] - to[k]))) });
        await new Promise(done => setTimeout(done, [0, 40, 130, 0][index]));
      }
      return samples;
    }, roster.students.slice(0,4).map(s=>s.id));
    check('extracting and retargeting preserve the current card position without a replacement jump', positions.every(s=>s.jump < 1.5), positions);
    await settled();
    const selected = roster.students[3].id;
    check('rapid selections settle on the final staged card without duplicate visible card', await by('online-handoff-staged').locator('.candidate-card').getAttribute('data-student-id') === selected
      && await by('online-send-deck').locator('[data-student-id="'+selected+'"]').count() === 0 && await by('online-handoff-send').isEnabled());
    check('selection moves the original node to the first message and fills its former fan position', await by('online-handoff-staged').locator('.candidate-card').evaluate(n => n === window.originalCards.get(n.dataset.studentId)) && await by('online-handoff-route').evaluate(n=>n.parentElement.firstElementChild===n) && await by('online-send-deck').locator('.candidate-card:not([hidden])').count()===5);
    await shot('selected-arrow-route');
    failSend = true; const before = sendCalls;
    await by('online-handoff-send').evaluate(node => { node.click(); node.click(); });
    await page.waitForFunction(() => document.querySelector('.online-handoff-stage>.online-error')?.textContent.includes('模拟发送失败'));
    check('failed double send preserves staged card and original owner, with one request', sendCalls === before + 1 && owner(selected) === sharedMembers.first
      && await by('online-handoff-staged').locator('[data-student-id="' + selected + '"]').count() === 1 && await by('online-handoff-send').isEnabled());
    failSend = false; await by('online-handoff-send').click(); await settled();
    await page.waitForFunction(() => document.querySelector('.online-handoff-message[data-direction="outgoing"]'));
    const sent = current().handoffs.find(h=>h.status==='pending'&&h.studentIds.includes(selected));
    check('send animates right but keeps ownership pending receiver decision', !!sent && owner(selected) === sharedMembers.first);
    await shot('sent-next-to-receiver');
    check('pending card remains the same element beside the receiver with no forward arrow or duplicate in the fan', await by('online-handoff-card-'+sent.id).locator('.candidate-card').evaluate(n=>n===window.originalCards.get(n.dataset.studentId)) && await by('online-handoff-card-'+sent.id).locator('svg').count()===3 && await by('online-send-deck').locator('[data-student-id="'+selected+'"]').count()===0);
    await by('online-handoff-cancel-' + sent.id).click(); await settled(); await by('online-handoff-card-' + sent.id).waitFor({state:'detached'});
    check('withdrawal restores own card without transfer', owner(selected) === sharedMembers.first && current().handoffs.find(h=>h.id===sent.id).status==='cancelled');
    check('withdrawal returns that same card element to the fan', await by('online-send-deck').locator('[data-student-id="'+selected+'"]').evaluate(n=>n===window.originalCards.get(n.dataset.studentId)));
    const rejected = incoming[0]; await by('online-handoff-decline-' + rejected.id).click(); await settled(); await by('online-handoff-card-' + rejected.id).waitFor({state:'detached'});
    check('rejection keeps owner and moves the whole sender-card row left', owner(roster.students[11].id) === sharedMembers.second
      && await page.evaluate(id=>window.motionSamples.some(s=>s.target==='online-handoff-card-'+id&&s.text.includes('观察员乙')&&s.frames.at(-1).transform==='translateX(-112%)'), rejected.id));
    await by('online-handoff-card-'+incoming[1].id).locator('.candidate-card').evaluate(n=>window.receivingCard=n);
    const accepted = incoming[1]; await by('online-handoff-accept-' + accepted.id).click(); await settled(); await by('online-handoff-card-' + accepted.id).waitFor({state:'detached'});
    check('acceptance puts the card in own fan with one server-confirmed owner', owner(roster.students[12].id) === sharedMembers.first
      && current().assignments.filter(a=>a.studentId===roster.students[12].id).length===1 && await by('online-send-'+roster.students[12].id).isVisible()
      && await by('online-handoff-staged').count()===0);
    check('accepted card keeps its original element when it enters the fan', await by('online-send-'+roster.students[12].id).evaluate(n=>n===window.receivingCard));
    await by('online-tab-notifications').click(); await by('online-message-panel').waitFor();
    check('notifications expand in a panel and include remaining handoffs', await by('online-handoff-stage').isVisible() && await by('online-message-handoff-'+incoming[2].id).isVisible());
    await by('online-message-close').click(); await by('online-message-panel').waitFor({state:'detached'});
    report.motion=await page.evaluate(()=>window.motionSamples);
    check('all finite card effects finish or cancel without orphan copies', await page.locator('.online-handoff-flight,[data-page-ghost]').count()===0 && report.motion.every(s=>s.state!=='running'));
    check('no script errors or cloud calls', !report.errors.length && !report.external.length && fixture.forbiddenAsrCalls===0);
    report.passed=true; await shot('final-accepted');
  } catch(error) { report.failure=error.message; await page.screenshot({path:resolve(output,'failure.png')}).catch(()=>{}); throw error; }
  finally { await writeFile(resolve(output,'report.json'),JSON.stringify(report,null,2)); console.log(JSON.stringify({output,checks:report.checks.length,passed:!!report.passed,failure:report.failure})); }
});
