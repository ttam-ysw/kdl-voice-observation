import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { buildApplicationRelease } from '../../../app/scripts/build-application-release.mjs';
import { appRoot } from '../../../app/scripts/files.mjs';
import { nuxtAssets } from '../../../app/scripts/nuxt-frontend.mjs';

const args = process.argv.slice(2);
const recording = args.length === 1 && args[0] === '--recording-startup';
const speaker = args.length === 1 && args[0] === '--speaker-confirmation';
const captions = args.length === 1 && args[0] === '--interview-captions';
assert(recording || speaker || captions || args.length === 0, 'Unexpected release arguments');
const frozen = resolve(appRoot, 'dist-application/releases', captions ? '20261031105604536-eaaa77f3-d6b6-4284-bcc4-9a33d9b70e19' : speaker ? '20261031094719062-9dec0c70-ce33-40f9-9566-9e8f18819f50' : recording
  ? '20261031091419550-b334ba8c-3f3c-4d41-b6e0-9a80026ab056' : '20261026161655545-c8d2a4cc-0947-4ca8-a004-00c411289da1');
const before = await readFile(resolve(frozen, 'application-release.json'));
assert.equal(createHash('sha256').update(before).digest('hex'), captions ? 'f5905c21bda5faf72676e39e5cae425716d53936c5b2c338942c4313290a4d21' : speaker ? '2f6b4703dd6f8e57bd1ae7468a3df8e45dc705c9d270ffa2d452fed36984e73e' : recording
  ? '603e0af378298193d00bdfb7b216c0a61bce67cfa740e8b191f01ed3befdd753' : '7402f796f2a8eb4654dc29f4557c5891680ef7f89e72e1e625ac99d843e44f15');
const { components } = JSON.parse(before);
function reference(role) {
  const selected = components[role];
  return { releaseId:selected.releaseId, manifestSha256:selected.manifestSha256, releaseHome: resolve(frozen, selected.home),
    ...(selected.directory ? { directory: resolve(frozen, selected.home, selected.directory) } : {}) };
}
const previous = JSON.parse(await readFile(resolve(reference('frontend').directory, 'build-manifest.json'), 'utf8'));
const { manifest } = await nuxtAssets();
const changed = [...new Set([...Object.keys(previous.sourceInputs), ...Object.keys(manifest.sourceInputs)])]
  .filter(name => previous.sourceInputs[name] !== manifest.sourceInputs[name]).sort();
const approved = (captions ? [
  'components/InterviewConversation.vue','local-interview.ts','services/interview-phrase.ts','services/interview-stream-client.ts',
  'services/interview-stream-local.ts','services/interview-stream-repository.ts','services/interview-transcription.ts',
] : speaker ? [
  'components/InterviewAudio.vue','components/InterviewConversation.vue','components/InterviewSpeakerReview.vue','components/InterviewTools.vue','components/LocalInterview.vue',
  'local-interview.ts','services/interview-conversation.ts','services/interview-scroll.ts','services/interview-speakers.ts',
] : recording ? [
  'adapters.ts','components/InterviewCapturePanel.vue','components/ObservationRecorder.vue',
  'local-interview.ts','runtime.ts','services/capture-controller.ts','services/capture-machine.ts',
  'services/capture-types.ts','services/command-journal.ts','services/command-journal-types.ts',
  'services/interview-stream-capture.ts','services/online-observation-controller.ts',
  'services/recording/media-recorder.ts','services/recording/types.ts','stores/classroom.ts',
] : [
  ...['LocalObservationCue.vue','LocalObservationWorkspace.vue','ObservationCaptureArea.vue','ObservationContext.vue',
      'ObservationPlayers.vue','ObservationRecordCard.vue','ObservationTodos.vue','OnlineGuidance.vue','OnlineObservationWorkspace.vue',
      'observation-workspace.css'].map(file => 'components/' + file),
  'local-contracts.ts','services/observation-todos.ts','services/online-guidance-view.ts',
]).map(file => 'frontend-pilot/src/' + file).sort();
// The source receipt inventories sibling design projects as hashes. They are not Nuxt app entries.
const demoInputs = changed.filter(name => name.startsWith('frontend-pilot/demos/'));
assert(demoInputs.every(name => previous.sourceInputs[name] === undefined));
const demoReceipt = Object.fromEntries(demoInputs.map(name => [name, manifest.sourceInputs[name]]));
if (recording || speaker || captions) assert.equal(demoInputs.length, 0);
else assert.equal(createHash('sha256').update(JSON.stringify(demoReceipt)).digest('hex'), '89e057854e19e9e602a20183b7288009cd1d5e8f396aa4df601f11c13e3cd948');
assert(!Object.keys(manifest.files).some(name => name.includes('/demos/') || name.includes('feature-trim')));
assert.deepEqual(changed.filter(name => !demoInputs.includes(name)), approved, 'Unexpected application source changes');
const result = await buildApplicationRelease({worker:reference('worker'), legacy:reference('legacy')});
console.log(JSON.stringify({directory:result.directory, manifestSha256:result.manifestSha256, sourceChanges:approved}, null, 2));
