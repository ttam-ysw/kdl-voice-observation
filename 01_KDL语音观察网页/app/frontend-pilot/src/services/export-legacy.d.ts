declare module '*data/generated/ledger-snapshot.mjs' { const validate: (value: unknown) => boolean; export default validate; }
declare module '*data/generated/invariants.mjs' { export function validateLedgerInvariants(value: unknown): unknown[]; }
declare module '*data/delivery-contract-v14.mjs' {
  export function checkLedger14(value: unknown): unknown;
  export function checkAudioIndex14(value: unknown, ledger: unknown): unknown;
}
declare module '*data/generated/audio-index.mjs' { const validate: (value: unknown) => boolean; export default validate; }
declare module '*zip-archive.mjs' {
  export function crc32(bytes: Uint8Array): number;
  export function inspectStoredZip(bytes: Uint8Array): { name: string; bytes: Uint8Array<ArrayBuffer> }[];
}
declare module '*data/audio-cleanup-contract.mjs' {
  export function confirmedBatch(value: unknown): import('./export-types.ts').CleanupBatch;
  export function cleanupKey(value: unknown, key: unknown): boolean;
}
