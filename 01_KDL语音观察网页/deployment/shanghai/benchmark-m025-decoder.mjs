// Synthetic tones only. No credentials, provider calls, service configuration or classroom data.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import https from 'node:https';
const release = process.argv[2];
if (!/^\/opt\/kdl-observe\/releases\/[a-zA-Z0-9-]+$/.test(release)) throw Error('RELEASE_INVALID');
const { validateAudio } = await import(pathToFileURL(release + '/backend/asr/audio.mjs'));
const configuration = { ffmpeg: '/usr/bin/ffmpeg', ffprobe: '/usr/bin/ffprobe', transport: 'wav' };
const cg = '/sys/fs/cgroup' + readFileSync('/proc/self/cgroup','utf8').trim().split('::')[1];
const memory = () => Number(readFileSync(cg + '/memory.current','utf8'));
const cpu = () => Number(/usage_usec (\d+)/.exec(readFileSync(cg + '/cpu.stat','utf8'))[1]);
const health = () => new Promise(resolve => {
  const start = performance.now();
  const request = https.get('https://kdl-observe.cn/healthz', response => { response.resume(); response.on('end', () => resolve({status:response.statusCode,ms:Math.round(performance.now()-start)})); });
  request.setTimeout(3000, () => request.destroy()); request.on('error', () => resolve({status:0}));
});
const report = { checkedAt:new Date().toISOString(), release, cloudCalls:0, limits:{memoryMiB:512,cpuWeight:10}, cases:[],
  limitation:'Isolated decode-only bursts with synthetic 24-second tones; excludes phone upload, public bandwidth and provider waiting.' };
for (const format of ['webm','mp4']) {
  const bytes = execFileSync('/usr/bin/ffmpeg',['-v','error','-nostdin','-f','lavfi','-i','sine=frequency=440:sample_rate=48000',
    '-t','24','-ac','1',...(format==='webm'?['-c:a','libopus']:['-c:a','aac','-movflags','frag_keyframe+empty_moov']),'-f',format,'pipe:1'],
    {env:{},maxBuffer:4*1024*1024,timeout:10000});
  const metadata={byteLength:bytes.length,sourceSha256:createHash('sha256').update(bytes).digest('hex'),durationMs:24000,
    mimeType:format==='webm'?'audio/webm;codecs=opus':'audio/mp4'};
  for (const parallel of [2,4,8,20]) {
    const t=performance.now(), initialCpu=cpu(), latencies=[],errors=[], controller=new AbortController(); let peak=memory();
    const timer=setInterval(()=>{peak=Math.max(peak,memory());if(peak>450*1024*1024)controller.abort();},20);
    const healthPromise=health();
    try { await Promise.all(Array.from({length:parallel},async()=>{
      const start=performance.now();try{const result=await validateAudio(bytes,metadata,configuration,controller.signal);result.bytes.fill(0);}
      catch(e){errors.push(e.code||'FAILED');}finally{latencies.push(Math.round(performance.now()-start));}
    })); }finally{clearInterval(timer);}
    latencies.sort((a,b)=>a-b);
    report.cases.push({format,parallel,sourceBytes:bytes.length,totalMs:Math.round(performance.now()-t),
      p50Ms:latencies[Math.ceil(latencies.length*.5)-1],p95Ms:latencies[Math.ceil(latencies.length*.95)-1],maxMs:latencies.at(-1),
      peakMiB:Math.round(peak/1024/1024),cpuMs:Math.round((cpu()-initialCpu)/1000),errors,health:await healthPromise});
    if(errors.length)break;
  }
  bytes.fill(0);
}
report.finalHealth=await health();console.log(JSON.stringify(report));
