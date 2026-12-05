import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir, writeFile, readFile, readdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { build } from 'vite';
import vue from '@vitejs/plugin-vue';

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('KDL primitives retain native events, composition, form semantics and predictable visual states', { timeout: 90000 }, async t => {
  const report = { scope: 'ISOLATED_FICTIONAL_UI_PRIMITIVES', checks: [], external: [], errors: [], responses: [] };
  const evidence = resolve(appRoot, 'evidence/ui-components-20261018/primitives-' + new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(evidence, { recursive: true });
  const output = resolve(evidence, 'built');
  await build({ root: appRoot, configFile: false, plugins: [vue()], logLevel: 'warn', build: { outDir: output, emptyOutDir: false, minify: false, cssCodeSplit: false, rollupOptions: { input: resolve(appRoot, 'tests/fixtures/ui-primitives-entry.ts'), output: { entryFileNames: 'entry.js', assetFileNames: '[name][extname]' } } } });
  const names = await readdir(output);
  const server = createServer(async (request, response) => {
    try {
      if (request.url === '/') { response.setHeader('Content-Type', 'text/html; charset=utf-8'); response.end('<!doctype html><html lang="zh"><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Fictional KDL component checks</title>' + names.filter(name => name.endsWith('.css')).map(name => `<link rel="stylesheet" href="/${name}">`).join('') + '<div id="app"></div><script type="module" src="/entry.js"></script></html>'); return; }
      const name = request.url?.slice(1); if (!names.includes(name)) { response.writeHead(404); response.end(); return; }
      response.setHeader('Content-Type', name.endsWith('.css') ? 'text/css' : 'text/javascript'); response.end(await readFile(resolve(output, name)));
    } catch { response.writeHead(500); response.end(); }
  });
  await new Promise((done, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', done); }); t.after(() => new Promise(done => server.close(done)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const require = createRequire(import.meta.url), { chromium } = require(resolve(process.env.KDL_TEST_MODULES || 'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules', 'playwright'));
  const browser = await chromium.launch({ executablePath: process.env.KDL_TEST_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-proxy-server'] });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 430, height: 900 }, serviceWorkers: 'block' });
  t.after(() => context.close());
  await context.route('**/*', route => { const request = route.request(), url = new URL(request.url()); if (url.origin === origin && request.method() === 'GET') return route.continue(); report.external.push(request.url()); return route.abort(); });
  const page = await context.newPage(); page.on('pageerror', error => report.errors.push(error.message)); page.on('response', response => report.responses.push({ path: new URL(response.url()).pathname, status: response.status() }));
  const state = async () => JSON.parse(await page.getByTestId('state').textContent());
  const check = (name, actual, expected) => { assert.deepEqual(actual, expected, name); report.checks.push({ name, pass: true }); };
  try {
    await page.goto(origin); await page.getByTestId('default').waitFor();
    await page.getByTestId('default').click(); check('default type=button and same native currentTarget, one event', { clicks: (await state()).clicks, submits: (await state()).submits, currentTarget: (await state()).currentTarget }, { clicks: 1, submits: 0, currentTarget: 'default' });
    await page.getByTestId('submit').click(); check('explicit submit preserves native form', (await state()).submits, 1);
    const before = await page.getByTestId('busy').boundingBox(); await page.getByTestId('toggle-busy').click();
    await page.getByTestId('busy').evaluate(node => node.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    check('busy suppresses even synthetic duplicate business click', (await state()).clicks, 1);
    const after = await page.getByTestId('busy').boundingBox(); check('busy label reserves original width and height', [before.width, before.height], [after.width, after.height]);
    check('busy uses native disabled with aria busy', await page.getByTestId('busy').evaluate(node => [node.disabled, node.getAttribute('aria-busy')]), [true, 'true']);
    await page.getByTestId('text').evaluate(node => { node.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })); node.value = '输入中'; node.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true, data: '中' })); });
    check('IME unfinished composition does not replace draft', (await state()).text, '初始');
    await page.getByTestId('text').evaluate(node => node.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '输入中' })));
    check('IME completed composition updates once to final text', (await state()).text, '输入中');
    await page.getByTestId('trim').fill('  保留输入  '); check('trim modifier', (await state()).trim, '保留输入');
    await page.getByTestId('number').fill('12'); check('number modifier preserves numeric model', (await state()).amount, 12);
    await page.getByTestId('lazy').fill('离开后提交'); check('lazy modifier defers until change', (await state()).lazy, '原值'); await page.getByTestId('paragraph').focus(); check('lazy change commits', (await state()).lazy, '离开后提交');
    await page.getByTestId('paragraph').fill('第一行\n第二行'); check('textarea preserves newlines', (await state()).paragraph, '第一行\n第二行');
    check('one-way input and readonly source retain original value', [await page.getByTestId('one-way-input').inputValue(), await page.getByTestId('one-way-readonly').inputValue()], ['单向文字','单向文字']);
    await page.getByTestId('one-way-input').fill('原生事件返回'); check('one-way native input currentTarget updates readonly source', await page.getByTestId('one-way-readonly').inputValue(), '原生事件返回');
    check('one-way select retains selected option', await page.getByTestId('one-way-select').inputValue(), 'b'); await page.getByTestId('one-way-select').selectOption('a'); check('one-way select native change', await page.getByTestId('one-way-select').inputValue(), 'a');
    check('one-way false checked remains false', await page.getByTestId('one-way-choice').isChecked(), false); await page.getByTestId('one-way-toggle').click(); check('external checked true reaches native checkbox', await page.getByTestId('one-way-choice').isChecked(), true); await page.getByTestId('one-way-choice').uncheck(); check('one-way checkbox change preserves false', await page.getByTestId('one-way-choice').isChecked(), false);
    await page.getByTestId('check-b').check(); check('checkbox updates original array model', (await state()).checks, ['a', 'b']); await page.getByTestId('check-a').uncheck(); check('checkbox removes only selected member', (await state()).checks, ['b']);
    await page.getByTestId('radio-b').check(); check('radio retains native group semantics', [(await state()).radio, await page.getByTestId('radio-a').isChecked()], ['r2', false]);
    await page.getByTestId('select-object').selectOption({ label: '选项乙' }); check('native select retains object option identity', (await state()).selected, 'b');
    await page.getByTestId('select-many').selectOption(['a', 'c']); check('native multiple select', (await state()).multiple, ['a', 'c']);
    await page.getByTestId('tab-one').focus(); await page.keyboard.press('ArrowRight'); check('keyboard skips disabled task', [(await state()).active, (await state()).tabChanges, await page.getByTestId('tab-two').evaluate(node => node === document.activeElement)], ['two', 1, true]);
    await page.getByTestId('tab-two').click(); check('current task does not issue a duplicate change', (await state()).tabChanges, 1);
    const badge = page.getByTestId('message').locator('[data-kdl-ui="badge"]'); check('positive messages display one red count', await badge.textContent(), '4');
    await page.getByTestId('unknown-message').click(); check('unknown message is distinct from zero', [await badge.textContent(), await page.getByTestId('message').getAttribute('data-pending-count')], ['…', 'unknown']);
    await page.getByTestId('zero-message').click(); check('known zero removes the badge', await badge.count(), 0);
    check('unknown progress never fabricates a percentage', await page.getByTestId('unknown-progress').locator('progress').getAttribute('value'), null);
    check('known measured progress displays correct percentage', await page.getByTestId('known-progress').textContent(), '已完成50%');
    await page.getByTestId('default').focus(); await page.keyboard.down(' '); await page.getByTestId('default').waitFor(); check('one press owner and no legacy visual copy', [await page.getByTestId('default').getAttribute('data-kdl-press'), await page.locator('.press-copy').count()], ['pressed', 0]);
    await page.evaluate(() => window.dispatchEvent(new Event('blur'))); check('blur cancels pressed scale ownership', await page.getByTestId('default').getAttribute('data-kdl-press'), null); await page.keyboard.up(' ');
    await page.emulateMedia({ reducedMotion: 'reduce' }); await page.getByTestId('default').focus(); await page.keyboard.down(' '); check('reduced motion retains native action without animated press', await page.getByTestId('default').getAttribute('data-kdl-press'), null); await page.keyboard.up(' ');
    check('focus is one control border and no outer outline', await page.getByTestId('default').evaluate(node => getComputedStyle(node).outlineStyle), 'none');
    for (const width of [320, 390, 430]) {
      await page.setViewportSize({ width, height: 900 });
      const flow = await page.getByTestId('flow-default').evaluate(node => {
        const style = getComputedStyle(node), buttons = [...node.querySelectorAll('button')], rects = buttons.map(button => button.getBoundingClientRect());
        return { display: style.display, wrap: style.flexWrap, equal: Math.abs(rects[0].width - rects[1].width) < 1,
          stretched: rects.every(rect => rect.width > 110), sameRow: Math.abs(rects[0].top - rects[1].top) < 1,
          grow: buttons.map(button => getComputedStyle(button).flexGrow) };
      });
      check(width + ' default action flow retains wrapping and equal stretch', flow, { display: 'flex', wrap: 'wrap', equal: true, stretched: true, sameRow: true, grow: ['1', '1'] });
      check(width + ' explicit start and nowrap retain original flow semantics', await page.getByTestId('flow-start').evaluate(node => {
        const style = getComputedStyle(node); return [style.display, style.flexWrap, style.justifyContent, ...[...node.querySelectorAll('button')].map(button => getComputedStyle(button).flexGrow)];
      }), ['flex', 'nowrap', 'flex-start', '0', '0']);
      for (const [name, fullIndex, pairedRows] of [['home', 0, [[1, 2]]], ['management', 4, [[0, 1], [2, 3]]], ['materials', 2, [[0, 1]]]]) {
        const layout = await page.getByTestId('grid-' + name).evaluate((node, { fullIndex, pairedRows }) => {
          const box = node.getBoundingClientRect(), buttons = [...node.querySelectorAll('button')], rects = buttons.map(button => button.getBoundingClientRect());
          return { display: getComputedStyle(node).display,
            fullRow: Math.abs(rects[fullIndex].left - box.left) < 1 && Math.abs(rects[fullIndex].right - box.right) < 1,
            equalPairs: pairedRows.every(([a, b]) => Math.abs(rects[a].top - rects[b].top) < 1 && Math.abs(rects[a].width - rects[b].width) < 1 && rects[a].right <= rects[b].left),
            singleLine: buttons.every(button => { const range = document.createRange(); range.selectNodeContents(button.querySelector('.kdl-button__content')); return [...range.getClientRects()].length === 1; }),
            contained: rects.every(rect => rect.left >= box.left && rect.right <= box.right + 1 && rect.left >= 0 && rect.right <= innerWidth),
            noFlexGrowth: buttons.every(button => getComputedStyle(button).flexGrow === '0') };
        }, { fullIndex, pairedRows });
        check(width + ' ' + name + ' keeps full-width priority action, two equal columns and single-line labels', layout,
          { display: 'grid', fullRow: true, equalPairs: true, singleLine: true, contained: true, noFlexGrowth: true });
      }
      await page.getByTestId('action-layouts').screenshot({ path: resolve(evidence, 'action-layouts-' + width + '.png') });
    }
    await page.screenshot({ path: resolve(evidence, 'primitives.png'), fullPage: true });
    check('no page errors', report.errors, []); check('no external requests', report.external, []); report.completed = true;
  } finally { await writeFile(resolve(evidence, 'report.json'), JSON.stringify(report, null, 2) + '\n'); t.diagnostic(evidence); }
});
