import type { Interview, VoiceprintProfile } from './collection-contracts.ts';

/** Browser-safe projection. Cloud credentials and feature identifiers stay server-side. */
export interface InterviewSpeechResponse {
  schema: 'kdl.interview.speech.v1';
  available: boolean;
  voiceprintAvailable: boolean;
  stream?: { id: string; state: string; nextSequence: number; [key: string]: unknown };
  interview?: Interview;
  profiles?: VoiceprintProfile[];
  notice?: string;
  operation?: Record<string, unknown>;
  usage?: Record<string, unknown>;
  streams?: { id: string; state: string; nextSequence: number; [key: string]: unknown }[];
}
