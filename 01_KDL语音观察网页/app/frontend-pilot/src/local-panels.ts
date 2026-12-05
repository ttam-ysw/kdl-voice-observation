import type { LocalController } from './local-contracts.ts';
export interface LocalPanelSelection { kind: 'settings' | 'review' | 'progress'; controller: LocalController; trigger: HTMLElement; host: HTMLElement; onClose(): void; onObserve?(): void; onReturn?(): void }
export type CoverageState = 'NO_RELATED_RECORD' | 'RELATED_ONLY' | 'HAS_EVALUABLE_EVIDENCE' | 'SUFFICIENT_EVIDENCE';
export type OpportunityState = 'UNKNOWN' | 'NOT_APPLICABLE' | 'FUTURE_PHASE' | 'NO_OPPORTUNITY_YET' | 'AVAILABLE' | 'MISSED_OPPORTUNITY';
export interface LocalOpportunity { status: OpportunityState; reason: string; epoch?:number;checkedRestrictions?: string[] }
export interface LocalGuidanceState { revision: number; phase: string | null; focus: string[]; history: {type:string;at:number|string;round:number;phase:string|null;detail:{paused?:boolean}}[]; opportunities: Record<string, LocalOpportunity>; [key:string]:unknown }
export interface LocalCoverageEvidence { id:string;recordId:string;sequence:number|string;quote:string;confirmed:boolean;use:string;accepted:boolean }
export interface LocalCoverageCell {key:string;subjectId:string;subjectName:string;code:string;name:string;state:CoverageState;label:string;relatedCount:number;contextCount:number;candidateCount:number;confirmedCount:number;supported:boolean;uncertain:boolean;staleSufficiency:boolean;needsReview:boolean;canConfirm:boolean;basis:string[];restrictedBasis:string[];sufficiency:{reason:string}|null;evidence:LocalCoverageEvidence[]}
export interface LocalCoverage {syncCurrent:boolean;cells:LocalCoverageCell[]}
export type LocalGuidanceInput = {type:'focus';codes:string[]} | {type:'opportunity';subjectId:string;code:string;status:OpportunityState;reason:string;checkedRestrictions:string[]} | {type:'sufficient';subjectId:string;code:string;basis:string[];reason:string} | {type:'clearSufficient';subjectId:string;code:string};
export type LocalGuidanceCommand = LocalGuidanceInput & {expectedRevision:number};
