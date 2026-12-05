import test from 'node:test';
import assert from 'node:assert/strict';
import { schemaErrors } from './schema-check.mjs';
import { confirmedLocal, awaitingConfirmationLocal, unexportedLocal, notStartedLocal, activeAndPending, reconfirmedLocal, deletedLocal } from './fixtures/cases.mjs';

for (const build of [confirmedLocal, awaitingConfirmationLocal, unexportedLocal, notStartedLocal, activeAndPending, reconfirmedLocal, deletedLocal]) {
  test(`strict local schema accepts ${build.name}`, () => assert.deepEqual(schemaErrors('observation-local', build()), []));
}
for (const [name, mutate] of [
  ['missing raw original', v => { delete v.records[0].rawText; }],
  ['invalid timestamp', v => { v.records[0].capturedAt = 'not-a-time'; }],
  ['unfinished formal record', v => { v.records[0].transcriptionStatus = 'processing'; }],
  ['fake audio missing exception', v => { v.records[3].audioId = 'fake'; }],
  ['missing review signal', v => { v.records[4].needsReview = false; }],
  ['empty byte evidence', v => { v.audioAssets[0].byteLength = 0; }],
  ['empty first raw text', v => { v.records[0].rawText = '   '; }],
  ['invented student assignment', v => { v.records[0].student = 'guessed'; }],
  ['unsafe free-text error context', v => { v.records[1].errorHistory[0].context = { rawText: 'private' }; }],
  ['automatic deletion setting', v => { v.configSnapshot.autoDeleteLocalAudio = true; }]
]) test(`strict local schema rejects ${name}`, () => {
  const value = confirmedLocal(); mutate(value);
  assert.notDeepEqual(schemaErrors('observation-local', value), []);
});
