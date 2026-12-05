import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { ledgerProjection, buildIndex } from '../../tests/m006/export-contract.mjs';
import { syntheticPair } from '../../tests/m006/synthetic-example.mjs';
import { checkLedger14, checkAudioIndex14 } from '../data/delivery-contract-v14.mjs';
import validateLocal from '../data/generated/v14/observation-local.mjs';
import { createHash } from 'node:crypto';

test('1.4 local, ledger and audio-index contracts agree on manual and unplayable evidence',async()=>{
  const fixture=syntheticPair().local;
  const ledger=ledgerProjection(fixture);ledger.schemaVersion='1.4';ledger.protocolVersion='M014-1';checkLedger14(ledger);
  const record=ledger.records.find(r=>r.endReason==='released'&&r.audioEvidenceStatus==='present_local'&&ledger.audioAssets.find(a=>a.audioId===r.audioId)?.durationMs>=800);
  assert.ok(record);record.textSource='manual';record.transcriptionStatus='skipped_by_user';record.captureResolution='manual_entry';record.manualEntryReason='asr_unavailable';record.reviewReasons=[];record.needsReview=false;checkLedger14(ledger);
  const index=buildIndex(ledger,new Map([['账本.txt',Buffer.from('fictitious')],['账本.json',Buffer.from(JSON.stringify(ledger))]]),new Map(ledger.audioAssets.map(a=>[a.exportedFileName,Buffer.alloc(1)])));
  index.protocolVersion='M014-1';checkAudioIndex14(index,ledger);
  record.manualEntryReason='audio_unplayable';record.audioEvidenceStatus='present_unplayable';record.audioIntegrity='unplayable';record.needsReview=true;record.reviewReasons=['audio_evidence_missing','audio_unplayable'];
  record.captureAttemptHistory.find(a=>a.attemptId===record.sourceAttemptId).audioIntegrity='unplayable';
  checkLedger14(ledger);assert.throws(()=>checkAudioIndex14(index,ledger),{code:'INDEX_PLAYABILITY_MISMATCH'});
  index.items.find(i=>i.recordId===record.recordId).inclusion='included_unplayable';checkAudioIndex14(index,ledger);
  const bad=structuredClone(index);bad.items[0].audioId='fake';assert.throws(()=>checkAudioIndex14(bad,ledger));
});
test('generated 1.4 validators match source fingerprints and reject unknown versions',async()=>{
  const hashes=JSON.parse(await readFile(new URL('../data/generated/v14/sources.json',import.meta.url),'utf8'));
  for(const [name,expected] of Object.entries(hashes)){
    const schema=JSON.parse(await readFile(new URL(`../../schemas/v1.4/${name}.schema.json`,import.meta.url),'utf8'));
    assert.equal(createHash('sha256').update(JSON.stringify(schema)).digest('hex'),expected);
  }
  const fixture=JSON.parse(await readFile(new URL('../../tests/m006/fixtures/confirmed.local.json',import.meta.url),'utf8'));
  assert.equal(validateLocal(fixture),false);fixture.schemaVersion='1.4';assert.equal(validateLocal(fixture),true);fixture.schemaVersion='1.5';assert.equal(validateLocal(fixture),false);
});
