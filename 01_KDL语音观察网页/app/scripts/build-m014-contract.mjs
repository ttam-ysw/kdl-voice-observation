// Reproducible 1.4 extension authorized in M014; frozen 1.3 files are never edited.
import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const require = createRequire(new URL('../../tests/m006/package.json', import.meta.url));
const Ajv = require('ajv/dist/2020.js').default, standalone = require('ajv/dist/standalone/index.js').default, formats = require('ajv-formats');
const schemas = {};
for (const name of ['observation-local','ledger-snapshot','audio-index']) schemas[name] = JSON.parse(await readFile(new URL(`../../schemas/${name}.schema.json`, import.meta.url),'utf8'));
const local = schemas['observation-local'], defs = local.$defs;
local.description = 'M014用户授权的1.4补充；准确记录识别不可用、上限复核及不可播放原音后的确认手打。1.3读取继续使用原合同，旧数据不迁移。';
local.properties.schemaVersion.const = '1.4';
defs.manualEntryReason = { enum: [...defs.fallbackReason.enum, 'asr_unavailable','max_duration_reached','audio_unplayable'] };
for (const def of Object.values(defs)) if (def.properties?.manualEntryReason) def.properties.manualEntryReason.$ref = '#/$defs/manualEntryReason';
const pending = Object.values(defs).find(def => def.properties?.phase?.enum?.includes('queued_for_asr'));
pending.properties.textSource.enum.push('manual'); pending.properties.transcriptionStatus.enum.push('skipped_by_user');
pending.properties.manualEntryReason = { enum: ['asr_unavailable'] };
const ready = pending.allOf.find(rule => rule.if?.properties?.phase?.const === 'ready_to_archive');
ready.then.properties.transcriptionStatus = { enum: ['completed','skipped_by_user'] }; ready.then.properties.textSource = { enum: ['asr','manual'] };
pending.allOf.push({ if: { properties: { textSource: { const:'manual' } },type:'object' }, then: { required:['manualEntryReason'],properties:{phase:{const:'ready_to_archive'},transcriptionStatus:{const:'skipped_by_user'}},type:'object' },
  else:{not:{required:['manualEntryReason'],type:'object'}} });
const r = defs.record;
r.properties.audioIntegrity.enum.push('unplayable'); r.properties.audioEvidenceStatus.enum.push('present_unplayable'); r.properties.reviewReasons.items.enum.push('audio_unplayable');
const branch=r.allOf.find(rule=>rule.if?.properties?.textSource?.const==='asr');
branch.else.properties.manualEntryReason.enum.push('asr_unavailable','max_duration_reached','audio_unplayable');
const maximum=r.allOf.find(rule=>rule.if?.properties?.endReason?.const==='max_duration_reached');
const missingReview=r.allOf.find(rule=>rule.if?.properties?.reviewReasons?.contains?.const==='audio_evidence_missing');
missingReview.then.properties.audioEvidenceStatus={enum:['missing_from_capture','present_unplayable']};
delete maximum.then.properties.textSource; delete maximum.then.properties.transcriptionStatus;
maximum.then.properties.audioIntegrity={enum:['complete','unplayable']};
const manualRule=(reason,properties)=>({if:{properties:{manualEntryReason:{const:reason}},type:'object'},then:{properties:{textSource:{const:'manual'},transcriptionStatus:{const:'skipped_by_user'},...properties},type:'object'}});
r.allOf.push(manualRule('asr_unavailable',{captureStatus:{const:'completed'},endReason:{const:'released'},audioIntegrity:{const:'complete'},audioEvidenceStatus:{const:'present_local'}}));
r.allOf.push(manualRule('max_duration_reached',{captureStatus:{const:'completed'},endReason:{const:'max_duration_reached'},audioIntegrity:{const:'complete'},audioEvidenceStatus:{const:'present_local'}}));
r.allOf.push(manualRule('audio_unplayable',{audioIntegrity:{const:'unplayable'},audioEvidenceStatus:{const:'present_unplayable'},needsReview:{const:true},
  reviewReasons:{type:'array',allOf:[{contains:{const:'audio_evidence_missing'}},{contains:{const:'audio_unplayable'}}]}}));
r.allOf.push({if:{properties:{audioEvidenceStatus:{const:'present_unplayable'}},type:'object'},then:{properties:{audioIntegrity:{const:'unplayable'},manualEntryReason:{const:'audio_unplayable'},audioStorageStatus:{const:'saved'},audioId:{$ref:'#/$defs/identifier'}},type:'object'}});
schemas['ledger-snapshot'].properties.schemaVersion.const='1.4';
schemas['ledger-snapshot'].properties.protocolVersion.const='M014-1'; schemas['audio-index'].properties.protocolVersion.const='M014-1';
// Audio index references actual stored bytes even when they cannot be played.
schemas['audio-index'].$defs.item.properties.inclusion.enum.push('included_unplayable');
const schemaRoot=new URL('../../schemas/v1.4/',import.meta.url),output=new URL('../data/generated/v14/',import.meta.url);
await mkdir(schemaRoot,{recursive:true});await mkdir(output,{recursive:true});
const ajv=new Ajv({strict:true,strictRequired:false,allErrors:true,code:{source:true,esm:true}});formats(ajv);
for(const [name,schema] of Object.entries(schemas)){
  schema.$id=`https://kdl.example/schemas/v1.4/${name}.schema.json`;schema.title=`M014 1.4 ${schema.title}`;
  await writeFile(new URL(`${name}.schema.json`,schemaRoot),JSON.stringify(schema,null,2)+'\n');ajv.addSchema(schema);
}
for(const name of Object.keys(schemas)){
  const code=standalone(ajv,ajv.getSchema(schemas[name].$id)).replace(/require\("ajv\/dist\/runtime\/ucs2length"\)\.default/g,'ucs2length')
    .replace(/require\("ajv\/dist\/runtime\/equal"\)\.default/g,'same').replace(/require\("ajv-formats\/dist\/formats"\)\.fullFormats/g,'fullFormats');
  if(/require\(/.test(code))throw new Error('UNEXPECTED_GENERATED_DEPENDENCY');
  await writeFile(new URL(`${name}.mjs`,output),'// Generated from schemas/v1.4 by build-m014-contract.mjs.\nimport { same } from "../../value.mjs";\nimport { fullFormats } from "../formats.mjs";\nfunction ucs2length(s){return Array.from(s).length;}\n'+code);
}
// Keep the established invariant checks; amend only the approved branches in a separate version.
let invariants=await readFile(new URL('../../tests/m006/invariants.mjs',import.meta.url),'utf8');
const replace=(a,b)=>{if(!invariants.includes(a))throw new Error('INVARIANT_SOURCE_CHANGED');invariants=invariants.replace(a,b);};
replace("import { isDeepStrictEqual } from 'node:util';","import { same as isDeepStrictEqual } from '../../value.mjs';");
replace("record.audioEvidenceStatus === 'present_local'","['present_local','present_unplayable'].includes(record.audioEvidenceStatus)");
replace("if (record.endReason === 'max_duration_reached') check(record.textSource === 'asr'", "if (record.endReason === 'max_duration_reached') check(['asr','manual'].includes(record.textSource)");
replace("&& record.captureStatus === 'completed' && record.audioIntegrity === 'complete'\n      && array(record.reviewReasons)", "&& record.captureStatus === 'completed' && ['complete','unplayable'].includes(record.audioIntegrity)\n      && array(record.reviewReasons)");
replace("ready_to_archive: ['completed']","ready_to_archive: ['completed','skipped_by_user']");
replace("draft.rawText.length > 0 && draft.textSource === 'asr'","draft.rawText.length > 0 && (draft.textSource === 'asr' && draft.transcriptionStatus === 'completed' || draft.textSource === 'manual' && draft.manualEntryReason === 'asr_unavailable' && draft.transcriptionStatus === 'skipped_by_user')");
replace("let text = record.rawText;",`if (record.manualEntryReason === 'asr_unavailable') check(linked[0]?.durationMs >= configSnapshot.minValidDurationMs && linked[0]?.durationMs < configSnapshot.maxCaptureDurationMs, 'manual ASR reason requires normal measured duration');
    if (record.endReason === 'max_duration_reached') check(linked[0]?.durationMs >= configSnapshot.maxCaptureDurationMs, 'maximum reason requires measured maximum');
    if (record.manualEntryReason === 'audio_unplayable') check(selected[0]?.audioIntegrity === 'unplayable' && record.audioEvidenceStatus === 'present_unplayable' && array(record.reviewReasons).includes('audio_evidence_missing'), 'unplayable evidence must remain marked');
    let text = record.rawText;`);
await writeFile(new URL('invariants.mjs',output),'// Version 1.4 invariant adaptation; generated by build-m014-contract.mjs.\n'+invariants);
const fingerprints={};for(const name of Object.keys(schemas))fingerprints[name]=createHash('sha256').update(JSON.stringify(schemas[name])).digest('hex');
await writeFile(new URL('sources.json',output),JSON.stringify(fingerprints,null,2)+'\n');
console.log('M014 1.4 contracts generated; 1.3 unchanged');
