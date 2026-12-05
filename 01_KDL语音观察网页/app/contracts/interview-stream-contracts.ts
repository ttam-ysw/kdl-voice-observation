/** Browser/server wire contract. Never contains provider credentials or cloud feature IDs. */
export const INTERVIEW_STREAM_SCHEMA = 'kdl.interview.stream.v1' as const;
export const INTERVIEW_PCM_FORMAT = 'pcm16-stream-v1' as const;
export const INTERVIEW_PCM_DATABASE = 'kdl-interview-stream-v1';
export const INTERVIEW_PCM_RATE = 16000;
export const INTERVIEW_PCM_BLOCK_SAMPLES = 3200;
export interface InterviewAudioBlock {
  interviewId: string; segmentId: string; id: string; sequence: number; segmentSequence: number;
  startSample: number; sampleCount: number; capturedAt: string; sha256: string;
  format: typeof INTERVIEW_PCM_FORMAT; pcm: ArrayBuffer;
}
export type InterviewAudioBlockHeader = Omit<InterviewAudioBlock, 'pcm'>;
export interface InterviewStreamEvent {
  cursor: number; kind: 'transcript.final' | 'transcript.revision' | 'recognition' | 'stream.state';
  id: string; interviewId: string; payload: Record<string, unknown>;
}
export interface InterviewStreamReceipt {
  sequence: number; sha256: string; segmentId: string; sampleCount: number; startSample: number;
}
export interface InterviewStreamState {
  schema: typeof INTERVIEW_STREAM_SCHEMA; interviewId: string; available: boolean;
  receipts: InterviewStreamReceipt[]; nextSequence: number | null; events: InterviewStreamEvent[];
  cursor: number; hasMoreEvents: boolean; pendingSamples: number; unknownSamples: number;
  connection: 'idle' | 'connecting' | 'connected' | 'recovering' | 'unavailable';
  unknownEpochs?: { id: string; samples: number; startSample: number; endSample: number }[];
  retryReceipt?: { operationId: string; epochId: string; samples: number };
}
export const streamObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const integer = (value: unknown, minimum = 0): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum;
export function validateAudioBlock(value: unknown): asserts value is InterviewAudioBlock {
  if (!streamObject(value) || value.format !== INTERVIEW_PCM_FORMAT || !['id','interviewId','segmentId'].every(key => typeof value[key] === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(value[key] as string))
    || !integer(value.sequence, 1) || !integer(value.segmentSequence, 1) || !integer(value.startSample) || !integer(value.sampleCount, 1)
    || value.sampleCount > INTERVIEW_PCM_BLOCK_SAMPLES || !Number.isSafeInteger(value.startSample + value.sampleCount)
    || typeof value.capturedAt !== 'string' || !Number.isFinite(Date.parse(value.capturedAt))
    || typeof value.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.sha256)
    || !(value.pcm instanceof ArrayBuffer) || value.pcm.byteLength !== value.sampleCount * 2) throw Error('INTERVIEW_STREAM_AUDIO_INVALID');
}
export function pcmWaveBytes(pcm: ArrayBuffer | Uint8Array): Uint8Array<ArrayBuffer> {
  const source = pcm instanceof ArrayBuffer ? new Uint8Array(pcm) : pcm;
  if (!source.byteLength || source.byteLength % 2 || source.byteLength > 0xffffffff - 44) throw Error('INTERVIEW_PCM_INVALID');
  const out = new Uint8Array(44 + source.byteLength), view = new DataView(out.buffer);
  const text = (offset: number, word: string) => { for (let i = 0; i < word.length; i++) out[offset + i] = word.charCodeAt(i); };
  text(0, 'RIFF'); view.setUint32(4, 36 + source.byteLength, true); text(8, 'WAVEfmt '); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, 16000, true); view.setUint32(28, 32000, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, source.byteLength, true); out.set(source, 44); return out;
}
export function wavePcmBytes(bytes: ArrayBuffer): ArrayBuffer {
  const view = new DataView(bytes), data = new Uint8Array(bytes);
  if (bytes.byteLength < 46 || new TextDecoder().decode(data.subarray(0, 4)) !== 'RIFF' || new TextDecoder().decode(data.subarray(8, 16)) !== 'WAVEfmt '
    || view.getUint32(4, true) !== bytes.byteLength - 8 || view.getUint32(16, true) !== 16 || view.getUint16(20, true) !== 1
    || view.getUint16(22, true) !== 1 || view.getUint32(24, true) !== 16000 || view.getUint32(28, true) !== 32000
    || view.getUint16(32, true) !== 2 || view.getUint16(34, true) !== 16 || new TextDecoder().decode(data.subarray(36, 40)) !== 'data'
    || view.getUint32(40, true) !== bytes.byteLength - 44 || (bytes.byteLength - 44) % 2) throw Error('INTERVIEW_PCM_INVALID');
  return bytes.slice(44);
}
/** One bounded binary message: uint32 big-endian UTF-8 header length, JSON header, raw PCM. */
export function encodeAudioBlock(block: InterviewAudioBlock): ArrayBuffer {
  validateAudioBlock(block); const { pcm, ...header } = block, encoded = new TextEncoder().encode(JSON.stringify(header));
  if (encoded.byteLength > 4096) throw Error('INTERVIEW_STREAM_HEADER_INVALID');
  const bytes = new Uint8Array(4 + encoded.byteLength + pcm.byteLength); new DataView(bytes.buffer).setUint32(0, encoded.byteLength);
  bytes.set(encoded, 4); bytes.set(new Uint8Array(pcm), 4 + encoded.byteLength); return bytes.buffer;
}
export function decodeAudioBlock(bytes: ArrayBuffer): InterviewAudioBlock {
  if (bytes.byteLength < 6 || bytes.byteLength > 10500) throw Error('INTERVIEW_STREAM_AUDIO_INVALID');
  const length = new DataView(bytes).getUint32(0);
  if (!length || length > 4096 || length + 4 >= bytes.byteLength) throw Error('INTERVIEW_STREAM_HEADER_INVALID');
  const header: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes, 4, length)));
  if (!streamObject(header) || Object.keys(header).some(key => !['interviewId','segmentId','id','sequence','segmentSequence','startSample','sampleCount','capturedAt','sha256','format'].includes(key))) throw Error('INTERVIEW_STREAM_HEADER_INVALID');
  const block = { ...header, pcm: bytes.slice(length + 4) }; validateAudioBlock(block); return block;
}
