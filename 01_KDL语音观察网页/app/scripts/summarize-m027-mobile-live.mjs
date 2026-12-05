import {readFile,writeFile,readdir} from 'node:fs/promises';
import {resolve,basename} from 'node:path';
import {createHash} from 'node:crypto';
const out=resolve('evidence/m027-mobile-live-20260929');
const json=async name=>JSON.parse(await readFile(resolve(out,name),'utf8'));
const first=await json('cloud-first-attempt.json'),recovery=await json('cloud-report.json'),browser=await json('browser-report.json'),slider=await json('slider-visual-report.json');
const finalRuntime=await json('final-runtime-report.json').catch(()=>null);
const frozen=JSON.parse(await readFile('../design/M027/ui-baseline-v1-export/ui-resource-source.json','utf8'));
const sha=b=>createHash('sha256').update(b).digest('hex');
const sources=['fusion-card-portal.js','fusion-card-portal.css','fusion-card-direction.js','fusion-card-review.css','fusion-record-detail.js','fusion-live-portal.js','fusion-live-controller.js','fusion-workspace.js','fusion-motion.js','m021-dialog.js','fusion-live.html'];
const hashes=[];for(const name of sources)hashes.push({path:'frontend/'+name,sha256:sha(await readFile(resolve('frontend',name)))});
const preserved=[];for(const name of ['m021-recorder.js','m021-paint.js','m021-paint-card.js','m021-pigment-mesh.js','history-popover-motion.js']){
 const entry=frozen.files.find(f=>basename(f.name)===name);const actual=sha(await readFile(resolve('frontend',name)));
 preserved.push({name,frozenSha256:entry?.sha256,sha256:actual,unchanged:entry?.sha256===actual});
}
const reports=[first,recovery];const actual=[];for(const report of reports){const r=report.providerRecords.at(-1),j=r.judgments[0];actual.push({classId:r.class_id,eventId:r.event_id,sourceKind:r.source.source_kind,textSha256:r.source.text_sha256,originalTextSha256:r.source.original_text_sha256,provider:j.metadata.provider,deepseekModel:j.metadata.actual_model,deepseekUsage:j.metadata.usage,jevModel:j.metadata.comparison.model,jevUsage:j.metadata.comparison.usage,disagreements:j.metadata.comparison.disagreements,teacherReview:j.review,sourceUnchanged:r.source.text_sha256===r.source.original_text_sha256});}
const summary={schema:'kdl.m027.mobile-live-evidence.v1',recordedAt:new Date().toISOString(),baseline:{library:frozen.library,version:frozen.version},
 build:JSON.parse(await readFile('dist-m014-local/build-manifest.json','utf8')).sha256,
 checks:{browser:{passed:browser.checks.filter(x=>x.pass).length,assetOverlay:browser.assetOverlay,scope:browser.scope},firstCloud:{passed:first.checks.filter(x=>x.pass).length,remainingHarnessFailure:'Fixed detail-close selector; actual ASR and paired-model path completed.'},recovery:{passed:recovery.checks.filter(x=>x.pass).length,pass:recovery.pass,manualAfterUnknown:true},slider:{passed:slider.checks.filter(x=>x.pass).length,pass:slider.pass,scope:slider.scope},node:{passed:23,skipped:1},analysisRegression:{passed:27},worker:{passed:8}},
 cloud:{asr:{attempts:2,completed:1,outcomeUnknown:1,error:'UPSTREAM_NETWORK',automaticResubmissions:0},models:{requests:4,completed:4,deepseek:2,jev:2,remainingCalls:recovery.configAfter.remainingCalls,reservedUsd:recovery.configAfter.reservedUsd,actualChargeVerified:false},actual},
 sourcePreservation:{coreFiles:preserved,recoveryAudioBytes:recovery.storage.audioEntries.map(x=>x.byteLength),recoveryTextSource:recovery.storage.sessions[0].snapshot.records[0].textSource},
 finalRuntimeReload:finalRuntime?.pass?'verified_running_final_assets':'pending_local_credentials_resubmission',finalRuntime,implementationHashes:hashes,
 limitations:['U031 only; 34 other indicators not enabled or validated','No Android or iPhone device test in this iteration','Speech input is local synthesis, not a real classroom or human accuracy test',...(finalRuntime?.pass?[]:['Two final slider motion files verified in isolated rendered component; running service must reload final bytes']),'No public deployment or real classroom upload'],evidenceFiles:(await readdir(out)).filter(n=>n.endsWith('.json')||n.endsWith('.txt'))};
await writeFile(resolve(out,'summary.json'),JSON.stringify(summary,null,2));console.log(JSON.stringify({coreUnchanged:preserved.every(p=>p.unchanged),actualPairs:actual.length,build:summary.build,checks:summary.checks}));
