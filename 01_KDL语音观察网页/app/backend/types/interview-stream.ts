import type { InterviewAudioBlock, InterviewStreamReceipt, InterviewStreamState, InterviewStreamEvent } from '../../contracts/interview-stream-contracts.ts';
import type { InterviewSpeechHost } from './interview-speech.ts';
export interface InterviewStreamBinding { actor: string; classId: string; interviewId: string }
export interface InterviewStreamSeal { segmentId: string; firstSequence?:number; startSample?:number; lastSequence: number; endSample: number; reason: 'pause' | 'stop' | 'interrupted'; endedAt: string }
export interface InterviewStreamHost extends InterviewSpeechHost {
  authorizeStream(binding:InterviewStreamBinding,readOnly?:boolean):void;
  authorizeAudio(binding: InterviewStreamBinding, segmentId: string,live?:boolean): void;
  turn(binding:InterviewStreamBinding,turnId:string):import('./interview-store.ts').TurnView;
  reserveAudio(durationMs: number): void;
  oldAsrBusy(interviewId: string): boolean;
  recognize(binding: InterviewStreamBinding, turnId: string, operationId: string): Promise<unknown>;
}
export interface InterviewStreamEngine {
  authorize(binding: InterviewStreamBinding): void;
  append(binding: InterviewStreamBinding, block: InterviewAudioBlock): InterviewStreamReceipt;
  state(binding: InterviewStreamBinding, cursor?: number, afterSequence?: number): InterviewStreamState;
  live(binding: InterviewStreamBinding, segmentId: string, headSequence: number): void;
  seal(binding: InterviewStreamBinding, seal: InterviewStreamSeal): { complete: boolean; missing: number };
  retryUnknown(binding:InterviewStreamBinding,input:{epochId:string;operationId:string;confirmed:boolean}):import('../../contracts/interview-stream-contracts.ts').InterviewStreamState;
  exportAudio(binding:InterviewStreamBinding,segmentId:string,startSample:number,endSample:number):{byteLength:number;bytes:AsyncIterable<Uint8Array>};
  subscribe(binding: InterviewStreamBinding, listener: (event: InterviewStreamEvent | Record<string, unknown>) => void): () => void;
  stopClaiming(): void;
  idle(): Promise<void>;
  close(): void;
}
