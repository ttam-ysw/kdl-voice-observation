import { readFileSync } from 'node:fs';
import { checksum, jsonBytes, ledgerProjection, renderTxt, buildIndex } from './export-contract.mjs';

// Conspicuously synthetic text buffers; NEVER playable audio or classroom data.
export function syntheticPair() {
  const local = JSON.parse(readFileSync(new URL('./fixtures/confirmed.local.json', import.meta.url), 'utf8'));
  const audioFiles = new Map();
  for (const asset of local.audioAssets) {
    const bytes = Buffer.from(`M006 FICTIONAL NON-AUDIO BYTES: ${asset.audioId}`, 'utf8');
    asset.byteLength = bytes.length;
    asset.checksum = checksum(bytes);
    audioFiles.set(asset.exportedFileName, bytes);
  }
  const ledger = ledgerProjection(local);
  const ledgerFiles = new Map([['账本.txt', renderTxt(ledger)], ['账本.json', jsonBytes(ledger)]]);
  const index = buildIndex(ledger, ledgerFiles, audioFiles);
  audioFiles.set('音频索引.json', jsonBytes(index));
  return { local, ledger, index, ledgerFiles, audioFiles };
}
