import type { TgmdAssessment, TgmdAssessmentStudent, TgmdStudentProfilePayload } from './tgmd-contracts.js';

/** Shared assessment JSON contract; original personal TGMD protocol stays intact. */
export const TGMD_COLLABORATION_PROTOCOL='kdl.tgmd.collaboration.v1' as const;
export interface TgmdTeacher { id:string; displayName:string }
export interface TgmdCollaborationMember extends TgmdTeacher { role:'organizer'|'scorer'; joinedAt:string }
export interface TgmdAssignment { memberId:string; epoch:number }
export interface TgmdInvitation { id:string; assessmentId:string; assessmentName:string; fromMemberId:string; fromName:string; toMemberId:string; status:'pending'|'accepted'|'declined'|'cancelled'; createdAt:string; respondedAt?:string }
export interface TgmdHandoff { id:string; studentId:string; fromMemberId:string; toMemberId:string; status:'pending'|'accepted'|'declined'|'cancelled'; createdAt:string; respondedAt?:string }
export interface TgmdCollaborationAssessment extends TgmdAssessment {
  members:TgmdCollaborationMember[];
  assignments:Record<string,TgmdAssignment>;
  studentVersions:Record<string,number>;
  /** Roster corrections must not invalidate pending score-only writes. */
  rosterProfileVersions?:Record<string,number>;
  studentAuthors:Record<string,string[]>;
  handoffs:TgmdHandoff[];
}
export interface TgmdCollaborationWorkspace {
  protocol:typeof TGMD_COLLABORATION_PROTOCOL;
  revision:number;
  memberId:string;
  assessments:TgmdCollaborationAssessment[];
  invitations:TgmdInvitation[];
  directory:TgmdTeacher[];
}
export interface TgmdCollaborationPayloads {
  createAssessment:{assessmentId:string;rosterId:string;studentIds:string[];name:string;date:string};
  invite:{assessmentId:string;toMemberId:string};
  respondInvitation:{invitationId:string;action:'accept'|'decline'};
  claimStudent:{assessmentId:string;studentId:string;expectedAssignmentEpoch:number};
  assignStudent:{assessmentId:string;studentId:string;toMemberId:string;expectedAssignmentEpoch:number};
  saveStudent:{assessmentId:string;studentId:string;expectedVersion:number;assignmentEpoch:number;student:Pick<TgmdAssessmentStudent,'scores'|'attendance'|'note'|'cursor'|'missing'>};
  saveStudentProfile:TgmdStudentProfilePayload&{assignmentEpoch:number;expectedRosterProfileVersion?:number};
  sendHandoff:{assessmentId:string;studentId:string;toMemberId:string;expectedVersion:number;assignmentEpoch:number};
  respondHandoff:{assessmentId:string;handoffId:string;action:'accept'|'decline'|'cancel'};
  setStatus:{assessmentId:string;status:'ongoing'|'completed';expectedVersion:number};
}
export type TgmdCollaborationCommand={ [K in keyof TgmdCollaborationPayloads]:{operationId:string;command:K;payload:TgmdCollaborationPayloads[K]} }[keyof TgmdCollaborationPayloads];
export interface TgmdCollaborationReceipt {ok:true;protocol:typeof TGMD_COLLABORATION_PROTOCOL;operationId:string;workspace:TgmdCollaborationWorkspace}
export type TgmdCollaborationReconcile={ok:true;protocol:typeof TGMD_COLLABORATION_PROTOCOL;operationId:string;status:'confirmed';workspace:TgmdCollaborationWorkspace}|{ok:true;protocol:typeof TGMD_COLLABORATION_PROTOCOL;operationId:string;status:'unknown'};
