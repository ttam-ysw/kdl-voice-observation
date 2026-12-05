import type { AsrMetadata } from './asr-contract.ts';
import type { Buffer } from 'node:buffer';

/** Trusted source reader supplied by the original host, with no store owner import. */
export interface AsrAckSourcePort {
  material(actor: string, id: string): { id: string; authorId: string; classId: string; version: number; audioReady: boolean;
    source: { localSessionId: string; draftId: string; attemptId: string; durationMs: number; audio: { sha256: string; byteLength: number; mimeType: string } };
    firstTranscript: { text: string; textSource: string } | null };
  audio(actor: string, id: string): { bytes: Buffer; sha256: string; mimeType: string };
}

/** Pure transport/storage port. Importing it never enters SQLite or process-control code. */
export interface AsrFirstTextAckInput { operationId: string; ticket: string; metadata: Readonly<AsrMetadata>; materialId: string }
export interface AsrFirstTextAckReceipt {
  schema: 'kdl.asr.first-text-ack.v1'; scope: 'server-material-saved'; browserLocalSaved: false;
  operationId: string; owner: string; ticket: string; materialId: string; classId: string;
  metadataSha256: string; resultSha256: string; textSha256: string; sourceSha256: string;
  sourceBytes: number; mimeType: string; materialSourceSha256: string; firstTranscriptSha256: string;
  materialVersion: number; acknowledgedAt: string;
}
export interface AsrFirstTextAckPending {
  scope: 'server-material-saved'; browserLocalSaved: false;
  totalSucceeded: number; acknowledged: number; pendingTickets: string[];
}
export interface AsrFirstTextAck {
  readonly path: string;
  acknowledge(actor: string, input: unknown): AsrFirstTextAckReceipt;
  pending(): AsrFirstTextAckPending;
  close(): void;
}
