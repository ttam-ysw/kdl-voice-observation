import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { browserDependencies } from './m028/online-browser-fixture.mjs';

test('browser short recording verifies a playable probe and preserves audio at the start of the first hold', {timeout:120000}, async t => {
  const root = fileURLToPath(new URL('../',import.meta.url));
  const server = await createServer({configFile:false,root,server:{host:'127.0.0.1',port:0,hmr:false,watch:{ignored:['**']}},optimizeDeps:{noDiscovery:true,include:[]}});
  await server.listen(); t.after(()=>server.close());
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  const {chromium, executablePath} = browserDependencies();
  const {webkit} = createRequire(import.meta.url)(resolve(process.env.KDL_TEST_MODULES || 'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules','playwright'));
  for (const name of process.env.KDL_TEST_WEBKIT ? ['Chromium','WebKit'] : ['Chromium']) {
    await t.test(name,async engine => {
      const browser = name === 'Chromium' ? await chromium.launch({headless:true,executablePath}) : await webkit.launch({headless:true,executablePath:process.env.KDL_TEST_WEBKIT});
      try {
        const page = await browser.newPage();
        await page.route('**/*', route => {
          const url = new URL(route.request().url());
          if (url.origin !== origin) return route.abort();
          if (url.pathname === '/test-short-hold') return route.fulfill({contentType:'text/html',body:'<button>Start</button>'});
          return route.continue();
        });
        await page.goto(origin + '/test-short-hold');
        const nativeAudio = await page.evaluate(() => typeof MediaRecorder === 'function' &&
          typeof AudioContext === 'function' && typeof OfflineAudioContext === 'function');
        if (name === 'WebKit' && !nativeAudio) {
          engine.skip('Installed desktop WebKit has no native audio recording/decoding support.');
          return;
        }
        assert(nativeAudio,'Missing native audio encoding or decoding');
        await page.evaluate(async () => {
          const {createAudioRecorder} = await import('/frontend-pilot/src/services/recording/media-recorder.ts');
          const {createAudioRecorder: previousProbe} = await import('/recording/media-recorder.mjs');
          document.querySelector('button').onclick = () => {
            window.result = (async () => {
              const ctx = new AudioContext(), input = ctx.createMediaStreamDestination(), tone = ctx.createOscillator();
              tone.connect(input); tone.start(); await ctx.resume();
              const results = [];
              try {
                const mp4 = MediaRecorder.isTypeSupported('audio/mp4');
                class Mp4Recorder extends MediaRecorder { static isTypeSupported(type){ return type === 'audio/mp4' && mp4; } }
                for (const mode of mp4 ? ['auto','mp4'] : ['auto']) {
                  const options = {secure:true, inputPreference:()=>null, Recorder:mode === 'mp4' ? Mp4Recorder : MediaRecorder,
                    mediaDevices:{getUserMedia:async()=>input.stream.clone()}};
                  const start=performance.now(); await previousProbe(options).prepare(()=>true);
                  const previousMs=Math.round(performance.now()-start), recorder=createAudioRecorder(options);
                  const current=performance.now(); await recorder.prepare(()=>true);
                  const currentMs=Math.round(performance.now()-current);
                  const hold=performance.now(), stream=await recorder.open(), instance=recorder.start(stream,{waitForStart:true,timesliceMs:1000});
                  await instance.ready; const startMs=Math.round(performance.now()-hold);
                  await new Promise(r=>setTimeout(r,1000));
                  const clip=await instance.stop('released');
                  const data=await ctx.decodeAudioData(clip.bytes.slice().buffer), samples=data.getChannelData(0);
                  const firstSignal=samples.findIndex(x=>Math.abs(x)>.005);
                  results.push({mode,mime:clip.metadata.mimeType,previousMs,currentMs,startMs,decodedMs:Math.round(data.duration*1000),
                    firstSignalMs:firstSignal<0 ? -1 : Math.round(firstSignal*1000/data.sampleRate),playable:clip.playable});
                }
                return results;
              } finally { tone.stop(); input.stream.getTracks().forEach(t=>t.stop()); await ctx.close(); }
            })();
          };
        });
        await page.locator('button').click();
        const results=await page.evaluate(()=>window.result);
        for (const item of results) {
          assert(item.playable && item.decodedMs>500 && item.firstSignalMs>=0 && item.firstSignalMs<200,JSON.stringify(item));
          console.log(name,JSON.stringify(item));
        }
      } finally { await browser.close(); }
    });
  }
});
