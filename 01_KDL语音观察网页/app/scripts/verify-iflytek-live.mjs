// Explicit, bounded synthetic-audio integration check. No real classroom data.
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { openIflytekRuntime } from '../backend/core/iflytek-runtime.mjs';
import { openMembers, changeMember } from '../backend/m025-members.mjs';
import { openOnlineClassroomStore } from '../backend/m028-online-store.mjs';
import { openInterviewStore } from '../backend/core/interview-store.mjs';
import { readInterviewPcmWav, interviewPcmWav } from '../backend/core/interview-speech.mjs';

const flags = new Map(process.argv.slice(2).map(value => { const index = value.indexOf('='); return index < 0 ? [value, true] : [value.slice(0, index), value.slice(index + 1)]; }));
if (flags.get('--run-live') !== true || !['--config', '--wav', '--directory'].every(key => typeof flags.get(key) === 'string')
  || [...flags.keys()].some(key => !['--run-live', '--config', '--wav', '--directory'].includes(key))) throw Error('EXPLICIT_LIVE_ARGUMENTS_REQUIRED');
const directory = resolve(flags.get('--directory')), configPath = resolve(flags.get('--config')), wavPath = resolve(flags.get('--wav'));
const proof = join(directory, 'result.json'), intent = join(directory, 'intent.json');
await mkdir(directory, { recursive: true });
let prior = false; try { await access(intent); prior = true; } catch {}
if (prior) throw Error('EXISTING_LIVE_INTENT_USE_READ_ONLY_RESULT');
const original = await readFile(wavPath), originalPcm = readInterviewPcmWav(original);
const pcm = originalPcm.subarray(0, Math.floor(originalPcm.length / 32) * 32), bytes = Buffer.from(interviewPcmWav(pcm)), durationMs = pcm.length / 32;
if (durationMs < 10000 || durationMs > 25000) throw Error('SYNTHETIC_AUDIO_MUST_BE_10_TO_25_SECONDS');
const config = JSON.parse((await readFile(configPath, 'utf8')).replace(/^\uFEFF/, ''));
if (config.authorization?.maxAudioMs > 60000 || config.authorization?.maxVoiceprintRequests > 8) throw Error('SMALL_TRIAL_CAP_REQUIRED');
await writeFile(intent, JSON.stringify({ schema: 'kdl.iflytek.synthetic-trial.v1', startedAt: new Date().toISOString(),
  configPath, source: 'offline-generated-synthetic-speech', durationMs, audioSha256: createHash('sha256').update(bytes).digest('hex'),
  audioLimitMs: config.authorization.maxAudioMs, voiceprintRequestLimit: config.authorization.maxVoiceprintRequests,
  automaticRetry: false }, null, 2), { flag: 'wx' });
const results = { schema: 'kdl.iflytek.synthetic-trial-result.v1', source: 'synthetic-speech', durationMs, realChildSpeechValidated: false, steps: [] };
const save = () => writeFile(proof, JSON.stringify(results, null, 2));
let online, store;
try {
  const state = join(directory, 'state'); await mkdir(state, { recursive: true });
  const runtime = await openIflytekRuntime({ KDL_IFLYTEK: '1', KDL_IFLYTEK_CONFIG: configPath }, { directory: state, publicDirectory: resolve('dist-current-observation') });
  if (!runtime.provider) throw Error('IFLYTEK_NOT_AVAILABLE');
  runtime.provider.groupId = 'kdl_synthetic_20261024';
  for (const actor of ['synthetic-admin', 'synthetic-observer']) changeMember(state, 'create', actor);
  const members = openMembers(state); online = openOnlineClassroomStore({ directory: state, members }); online.initializeAdmin('synthetic-admin');
  const actor = 'synthetic-observer', command = (who, command, payload) => online.execute(who, { command, payload, operationId: randomUUID(), expectedRevision: online.workspace(who).revision }).result;
  const roster = command('synthetic-admin', 'saveRoster', { schoolName: '虚构接口验证学校', className: '合成语音班', students: [{ number: 1, name: '虚构学生甲' }] });
  const startAt = Date.now() - 60000;
  const classroom = command('synthetic-admin', 'createClass', { title: '讯飞合成语音接口验证', rosterId: roster.id, studentIds: roster.students.map(row => row.id),
    plannedStartAt: new Date(startAt).toISOString(), plannedEndAt: new Date(startAt + 3600000).toISOString(), indicatorIds: ['U001'], visibility: 'public' });
  command(actor, 'joinClass', { classId: classroom.id }); command(actor, 'claimStudents', { classId: classroom.id, studentIds: classroom.students.map(row => row.id) });
  command(actor, 'observationAction', { classId: classroom.id, action: 'start', localSessionId: 'synthetic-local' });
  command(actor, 'beginCapture', { classId: classroom.id, captureId: 'synthetic-capture', deviceId: 'synthetic-device', studentIds: classroom.students.map(row => row.id) });
  store = openInterviewStore({ directory: state, onlineClassrooms: online, speechProvider: runtime.provider, executionRole: 'enqueue-only' });
  const exec = (action, payload = {}) => store.execute(actor, { schema: 'kdl.interview.v1', operationId: randomUUID(), action,
    payload: { classId: classroom.id, ...(action === 'voiceprint' ? {} : { interviewId: 'synthetic-interview' }), ...payload } });
  const speech = (action, extra = {}) => store.speech(actor, { schema: 'kdl.interview.speech.v1', action, classId: classroom.id, interviewId: 'synthetic-interview', operationId: 'trial-' + action, ...extra });
  exec('create', { deviceId: 'synthetic-device', localSessionId: 'synthetic-local', captureId: 'synthetic-capture', segmentId: 'synthetic-segment', startedAt: new Date().toISOString() });
  exec('registerChunk', { chunk: { id: 'synthetic-original', interviewId: 'synthetic-interview', segmentId: 'synthetic-segment', sequence: 1, segmentSequence: 1,
    startMs: 0, endMs: durationMs, capturedAt: new Date().toISOString(), mimeType: 'audio/wav', byteLength: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'), durationMethod: 'capture_clock' } });
  store.putAudio(actor, classroom.id, 'synthetic-interview', 'synthetic-original', bytes, 'audio/wav');
  await speech('start', { streamId: 'synthetic-stream', segmentId: 'synthetic-segment', offsetMs: 0 });
  const appended = await speech('append', { streamId: 'synthetic-stream', sequence: 1, startMs: 0, endMs: durationMs,
    sha256: createHash('sha256').update(bytes).digest('hex'), audioBase64: bytes.toString('base64'), chunkIds: ['synthetic-original'] });
  results.steps.push({ step: 'asr-append', state: appended.operation?.state, errorCode: appended.operation?.errorCode, providerCode: appended.operation?.providerCode }); await save();
  if (appended.operation?.state === 'completed') {
    const finished = await speech('finish', { streamId: 'synthetic-stream' });
    const turns = finished.interview?.turns.filter(row => row.firstFinal?.provider === 'iflytek') ?? [];
    results.steps.push({ step: 'asr-finish', state: finished.operation?.state, errorCode: finished.operation?.errorCode, providerCode: finished.operation?.providerCode,
      streamState: finished.stream?.state, firstTextCount: turns.length, text: turns.map(row => row.firstFinal.text).join('') }); await save();
  }
  // A declared manual source with exact synthetic source range checks the ISV
  // registration independently of ASR diarization and timing quality.
  exec('addManualTurn', { turnId: 'synthetic-register-source', text: '离线合成语音登记参考，仅供接口测试', speakerLabel: 'synthetic-known', chunkIds: ['synthetic-original'],
    audio: { startMs: 0, endMs: durationMs, method: 'manual' } });
  exec('bindSpeaker', { turnIds: ['synthetic-register-source'], identity: { kind: 'student', id: classroom.students[0].id }, expectedIdentityVersions: { 'synthetic-register-source': 0 } });
  exec('voiceprint', { operation: 'prepare', profileId: 'synthetic-profile', expectedVersion: 0, identity: { kind: 'student', id: classroom.students[0].id } });
  const registered = await speech('register', { profileId: 'synthetic-profile', turnIds: ['synthetic-register-source'], confirmedClean: true });
  results.steps.push({ step: 'voiceprint-register', state: registered.operation?.state, errorCode: registered.operation?.errorCode, providerCode: registered.operation?.providerCode,
    registered: registered.profiles?.find(row => row.id === 'synthetic-profile')?.providerRegistered ?? false }); await save();
  if (registered.operation?.state === 'completed') {
    exec('addManualTurn', { turnId: 'synthetic-recognize-source', text: '同一合成声线匹配参考，仅供接口测试', speakerLabel: 'synthetic-unknown', chunkIds: ['synthetic-original'],
      audio: { startMs: 0, endMs: durationMs, method: 'manual' } });
    const recognized = await speech('recognize', { turnIds: ['synthetic-recognize-source'] });
    results.steps.push({ step: 'voiceprint-recognize', state: recognized.operation?.state, errorCode: recognized.operation?.errorCode, providerCode: recognized.operation?.providerCode,
      matched: recognized.interview?.turns.find(row => row.id === 'synthetic-recognize-source')?.identity?.id === classroom.students[0].id }); await save();
    const removed = await speech('remove', { profileId: 'synthetic-profile' });
    results.steps.push({ step: 'voiceprint-remove-synthetic-feature', state: removed.operation?.state, errorCode: removed.operation?.errorCode, providerCode: removed.operation?.providerCode }); await save();
  }
  await store.idle();
} catch (error) {
  const code = typeof error.code === 'string' && /^[A-Z0-9_]{1,120}$/.test(error.code) ? error.code : 'SYNTHETIC_TRIAL_FAILED';
  results.steps.push({ step: 'fixture', state: 'failed', errorCode: code }); await save(); process.exitCode = 1;
} finally {
  try { store?.close(); } catch {} try { online?.close(); } catch {}
}
console.log(JSON.stringify(results));
