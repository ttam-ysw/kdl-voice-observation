import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { m021LocalAssets } from './m021-local.mjs';
import { appRoot } from './files.mjs';
import { createM014Server } from '../backend/m014-server.mjs';
import { asrConfiguration } from '../config/asr.mjs';
import { openM014Authorization } from '../backend/m014-authorization.mjs';
import { validateAudio } from '../backend/asr/audio.mjs';
import { sha256 } from '../backend/asr/contract.mjs';
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const bundle = await m021LocalAssets();
const { server } = createM014Server({ port: 0, ...bundle, configuration: asrConfiguration({}), authorization: openM014Authorization() });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true,
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const report = { buildSha256: bundle.manifest.sha256, cloudCalls: 0, clips: [], checks: [],
  limitations: ['Desktop Chrome synthetic microphone; not Android WeChat or physical microphone evidence.'] };
const check = (name, pass) => { report.checks.push({ name, pass: !!pass }); if (!pass) throw Error(name); };
try {
  const page = await browser.newPage({ permissions: ['microphone'] });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  const clips = await page.evaluate(async () => {
    const { createPreparedMicrophone } = await import('/recording/prepared-microphone.mjs');
    let events = [], serial = 0;
    class ObservedRecorder extends MediaRecorder {
      constructor(...args) {
        super(...args); const number = ++serial;
        this.addEventListener('dataavailable', () => events.push([number, 'data']));
        this.addEventListener('stop', () => events.push([number, 'stop']));
        for (const track of args[0].getTracks()) {
          const close = track.stop.bind(track);
          track.stop = () => { events.push([number, 'track-close']); close(); };
        }
      }
    }
    const microphone = createPreparedMicrophone({ Recorder: ObservedRecorder }), clips = [];
    try {
      await microphone.prepare();
      for (const heldMs of [1000, 2200, 4200]) {
        events = [];
        const recording = microphone.start(await microphone.open(), { waitForStart: true });
        await recording.ready; await new Promise(r => setTimeout(r, heldMs));
        const result = await recording.stop('released');
        let text = ''; for (const byte of result.bytes) text += String.fromCharCode(byte);
        clips.push({ heldMs, metadata: result.metadata, playable: result.playable, decodedDurationMs: result.decodedDurationMs,
          bytes: btoa(text), events: [...events], preparedAfter: microphone.isPrepared() });
      }
    } finally { microphone.release(); }
    return clips;
  });
  const configuration = { ...asrConfiguration({}), transport: 'wav', ffmpeg: process.env.KDL_ASR_FFMPEG, ffprobe: process.env.KDL_ASR_FFPROBE };
  for (const clip of clips) {
    const bytes = Buffer.from(clip.bytes, 'base64'), hash = sha256(bytes);
    const result = await validateAudio(bytes, { ...clip.metadata, byteLength: bytes.length, sourceSha256: hash }, configuration);
    const trace = clip.events.map(event => event[1]);
    check(`hold ${clip.heldMs}: final data and stop precede track close`, trace.indexOf('data') >= 0 && trace.indexOf('stop') > trace.indexOf('data') && trace.indexOf('track-close') > trace.indexOf('stop'));
    check(`hold ${clip.heldMs}: complete playable audio, warm input reusable, original bytes unchanged`, clip.playable && clip.metadata.audioIntegrity === 'complete' && clip.preparedAfter && sha256(bytes) === hash);
    report.clips.push({ heldMs: clip.heldMs, declaredMs: clip.metadata.durationMs, browserDecodedMs: clip.decodedDurationMs,
      serverDecodedMs: result.evidence.measuredDurationMs, deltaMs: result.evidence.durationDeltaMs, trace });
    result.bytes.fill(0); bytes.fill(0);
  }
  report.passed = true;
} catch (error) { report.passed = false; report.error = error.code || error.message; process.exitCode = 1; }
finally {
  await browser.close(); await new Promise(r => server.close(r));
  const out = resolve(appRoot, 'evidence/m024/android-stop'); await mkdir(out, { recursive: true });
  await writeFile(resolve(out, 'browser-results.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
}
