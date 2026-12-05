const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium, webkit } = require('playwright');

const root = __dirname;
const server = http.createServer((request, response) => {
  if (request.url === '/favicon.ico') {
    response.writeHead(204);
    response.end();
    return;
  }
  const filePath = path.join(root, request.url === '/' ? 'index.html' : request.url.slice(1));
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  response.end(fs.readFileSync(filePath));
});

async function testBrowser(name, browserType, launchOptions = {}) {
  const browser = await browserType.launch({ headless: true, ...launchOptions });
  const context = await browser.newContext({
    acceptDownloads: true,
    permissions: ['microphone'],
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  await page.goto('http://127.0.0.1:41739/');
  try {
    await page.waitForFunction(() => (
      window.m003.result.storageText !== null && window.m003.result.storageBaseline !== null
    ), null, { timeout: 3000 });
  } catch {}

  const button = page.locator('#hold');
  const box = await button.boundingBox();
  if (name === 'Chrome') {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
    });
    await page.waitForTimeout(350);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: box.x + box.width + 80, y: box.y + box.height + 80 }],
    });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(350);
    await page.mouse.move(box.x + box.width + 80, box.y + box.height + 80);
    await page.mouse.up();
  }
  await page.waitForFunction(() => window.m003.result.recording || window.m003.result.error, null, { timeout: 10000 });

  const downloadPromise = page.waitForEvent('download');
  await page.click('#export');
  const download = await downloadPromise;
  const downloadFailure = await download.failure();
  const snapshot = await page.evaluate(() => window.m003.result);
  snapshot.export = {
    suggestedFilename: download.suggestedFilename(),
    failure: downloadFailure,
  };
  snapshot.userAgent = await page.evaluate(() => navigator.userAgent);
  await browser.close();
  return { name, ...snapshot };
}

server.listen(41739, '127.0.0.1', async () => {
  const output = [];
  for (const [name, browserType, launchOptions] of [
    ['Chrome', chromium, {
      executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    }],
    ['WebKit', webkit, {}],
  ]) {
    try {
      output.push(await testBrowser(name, browserType, launchOptions));
    } catch (error) {
      output.push({ name, fatalError: `${error.name}: ${error.message}` });
    }
  }
  console.log(JSON.stringify(output, null, 2));
  server.close();
});
