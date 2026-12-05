import test from 'node:test';
import assert from 'node:assert/strict';
import { validateAudio,runDecoder } from '../../backend/asr/audio.mjs';
import { sha256 } from '../../backend/asr/contract.mjs';
import { config,metadata } from './helpers.mjs';
import { repeatedTimestampFixture } from './timestamp-fixture.mjs';

test('backward WebM timestamp reproduces the iPhone local-only rejection in the previous decoder path',async()=>{
  const {bytes}=repeatedTimestampFixture(),stages=[];
  await assert.rejects(runDecoder(config().ffmpeg,['-nostdin','-xerror','-err_detect','explode','-v','error','-max_alloc','33554432',
    '-protocol_whitelist','pipe','-probesize','4194304','-analyzeduration','3000000','-threads','1','-f','matroska','-i','pipe:0',
    '-map','0:a:0','-vn','-sn','-dn','-map_metadata','-1','-t','25.1','-threads','1','-ac','1','-ar','16000','-c:a','pcm_s16le','-f','s16le','pipe:1'],
  bytes,{maxOutput:804000,phase:'decode',onDiagnostic:s=>stages.push(s)}),{code:'AUDIO_INVALID'});
  assert.equal(stages[0].exitCode,0);assert.ok(stages[0].stdoutBytes>0);assert.deepEqual(stages[0].messages,['TIMESTAMP_INVALID']);
});
test('sample-count PCM preserves every sample and original bytes while removing the timestamp rejection',async()=>{
  const {original,bytes}=repeatedTimestampFixture(),before=sha256(bytes),stages=[];
  const source=await validateAudio(original,metadata('fixture',original),config({KDL_ASR_AUDIO_MODE:'wav'}));
  const normalized=await validateAudio(bytes,metadata('fixture',bytes,{mimeType:'audio/webm; codecs=opus'}),config({KDL_ASR_AUDIO_MODE:'wav'}),undefined,{onDiagnostic:s=>stages.push(s)});
  assert.deepEqual(normalized.bytes,source.bytes);assert.ok(stages.every(s=>s.code==='OK'&&s.stderrBytes===0));
  assert.equal(sha256(bytes),before);assert.equal(normalized.evidence.sourceSha256,before);
  const direct=await validateAudio(bytes,metadata('fixture',bytes),config());assert.equal(sha256(direct.bytes),before);assert.equal(direct.evidence.converted,false);
  source.bytes.fill(0);normalized.bytes.fill(0);direct.bytes.fill(0);
});
test('timestamp normalization cannot hide wrong duration, excess samples, corruption or hash mismatch',async()=>{
  for(const seconds of [.4,25.3]){const {bytes}=repeatedTimestampFixture(seconds);await assert.rejects(validateAudio(bytes,metadata('fixture',bytes),config()),e=>['AUDIO_DURATION_INVALID','AUDIO_LIMIT'].includes(e.code));}
  const {bytes}=repeatedTimestampFixture();
  await assert.rejects(validateAudio(bytes,metadata('fixture',bytes,{durationMs:2500}),config()),{code:'DURATION_MISMATCH'});
  await assert.rejects(validateAudio(bytes,metadata('fixture',bytes,{sourceSha256:'0'.repeat(64)}),config()),{code:'HASH_MISMATCH'});
  const broken=bytes.subarray(0,40);await assert.rejects(validateAudio(broken,metadata('fixture',broken),config()),{code:'AUDIO_INVALID'});
});
