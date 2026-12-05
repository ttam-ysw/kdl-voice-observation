import test from 'node:test';
import assert from 'node:assert/strict';
import {validateAudio} from '../../backend/asr/audio.mjs';
import {config,fixture,metadata} from './helpers.mjs';
import {transcriptionFailureMessage} from '../../frontend/transcription-failure-message.js';
test('WebM WAV positive scheduling gap bounded by 250ms and 10%; opposite gap and direct path stay strict',async()=>{
 const b=fixture('webm',2.4), cfg=config({KDL_ASR_AUDIO_MODE:'wav'});
 const initial=await validateAudio(b,metadata('x',b,{durationMs:2400}),cfg),ms=initial.evidence.measuredDurationMs;initial.bytes.fill(0);
 for(const gap of [154,172,Math.floor(ms*0.1)]){const r=await validateAudio(b,metadata('x',b,{durationMs:ms+gap}),cfg);assert.equal(r.evidence.durationDeltaMs,gap);r.bytes.fill(0);}
 for(const gap of [251,500,-151])await assert.rejects(validateAudio(b,metadata('x',b,{durationMs:ms+gap}),cfg),{code:'DURATION_MISMATCH'});
 await assert.rejects(validateAudio(b,metadata('x',b,{durationMs:ms+172}),config()),{code:'DURATION_MISMATCH'});
 const short=fixture('webm',1);await assert.rejects(validateAudio(short,metadata('x',short,{durationMs:1200}),cfg),{code:'DURATION_MISMATCH'});
});
test('specific local duration failure and safe generic fallback',()=>{assert.match(transcriptionFailureMessage('DURATION_MISMATCH'),/尚未提交识别服务/);assert.match(transcriptionFailureMessage('UNKNOWN_REMOTE_TEXT'),/本次识别未完成/);});
