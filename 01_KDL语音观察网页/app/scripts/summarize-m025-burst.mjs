import {readFile,writeFile} from 'node:fs/promises';
const cases=[];
const range=(values)=>[Math.min(...values),Math.max(...values)];
const median=values=>{const a=[...values].sort((a,b)=>a-b);return a.length%2?a[(a.length-1)/2]:(a[a.length/2-1]+a[a.length/2])/2;};
for(const label of ['2a','4a','4b','2b']){
  let r;try{r=JSON.parse(await readFile(`evidence/m025/burst-${label}/results.json`,'utf8'));}catch{continue;}
  const states=new Map();let decoderPeak=0,cloudPeak=0;
  for(const e of r.metrics??[]){if(e.event!=='stage')continue;states.set(e.sequence,e.stage);decoderPeak=Math.max(decoderPeak,[...states.values()].filter(s=>s==='validating').length);cloudPeak=Math.max(cloudPeak,[...states.values()].filter(s=>s==='processing').length);}
  const successes=(r.metrics??[]).filter(e=>e.stage==='succeeded');
  cases.push({label,startedAt:r.startedAt,completed:r.completed,errors:r.errors,firstResultMs:r.firstResultMs,lastResultMs:r.lastResultMs,releaseSkewMs:r.releaseSkewMs,
    requestsPerSecond:r.maxRequestsPerRollingSecond,decoderPeak,cloudPeak,cloudCalls:r.quotaAfter?.usedCalls-r.quotaBefore?.usedCalls,
    decodingMedianMs:median(successes.map(e=>e.timings.validating)),cloudMedianMs:median(successes.map(e=>e.timings.processing)),
    readyMs:range(r.ui.map(x=>x.recorderReadyMs)),frameP95Ms:range(r.ui.map(x=>x.duringFrameP95)),maxFrameMs:Math.max(...r.ui.map(x=>x.maxFrameMs)),
    maxLongTaskMs:Math.max(...r.ui.map(x=>x.maxLongTaskMs)),interaction:r.interaction,fixtureSha256:r.fixtureSha256});
}
await writeFile('evidence/m025/burst-summary.json',JSON.stringify(cases,null,2));console.log(JSON.stringify(cases,null,2));
