/**
 * Browser-safe wire types for the existing collection services.
 * All exports are erased types: importing these cannot load SQLite or secrets.
 * Network JSON remains unknown until existing runtime validation succeeds.
 * Identifiers, dates, limits, permissions and revision matching are checked by
 * the stores at runtime; a string/number type does not prove those properties.
 */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type Role = 'admin' | 'observer';
export type ClassStatus = 'open' | 'closing' | 'closed';
export type Visibility = 'public' | 'private';
export type ObservationState = 'joined' | 'observing' | 'paused' | 'completed';
export type PhaseId = 'P0' | 'P1' | 'P2' | 'P3' | 'P4' | 'P5' | 'P6';
export interface Member { id: string; displayName: string; role: Role }
export interface Student { id: string; name: string; number: string }
export interface Roster {
  id: string; version: number; schoolName: string; className: string;
  students: Student[]; updatedAt: string; updatedBy: string;
}
export interface Invitation {
  id: string; classId: string; classTitle: string; fromMemberId: string;
  toMemberId: string; status: 'pending' | 'accepted' | 'declined' | 'withdrawn';
  createdAt: string; respondedAt: string | null;
}
export interface ClassInfo {
  id: string; title: string; visibility: Visibility; status: ClassStatus;
  plannedStartAt: string; plannedEndAt: string; indicatorIds: string[];
  createdBy: string; createdAt: string; closeRequestedAt: string | null;
}
export interface ClassSummary extends ClassInfo {
  studentCount: number; memberCount: number; joined: boolean; canJoin: boolean;
  myObservationState: ObservationState | null;
}
export interface Observation {
  state: ObservationState; startedAt: string | null; completedAt: string | null;
  intervals: { startAt: string; endAt: string | null }[]; localSessionId: string | null;
}
export interface ReportedState {
  deviceId: string; reportedAt: string; stage?: PhaseId; recording?: boolean;
  pendingUploads?: number; pendingProcessing?: number;
}
export interface ClassMember {
  memberId: string; joinedAt: string; stage: PhaseId;
  observation: Observation; reportedState: ReportedState | null;
}
export interface Assignment {
  studentId: string; memberId: string; version: number; assignedAt: string;
}
export interface AssignmentHistory extends Assignment {
  action: 'assigned' | 'handoff'; handoffId?: string;
}
export interface Handoff {
  id: string; fromMemberId: string; toMemberId: string; studentIds: string[];
  assignmentVersions: { studentId: string; version: number }[];
  status: 'pending' | 'accepted' | 'declined' | 'cancelled'; sentBy: string;
  administratorConfirmedStopped: boolean; createdAt: string; respondedAt: string | null;
}
export interface CaptureLease {
  captureId: string; memberId: string; deviceId: string; studentIds: string[];
  active: boolean; startedAt: string; stageAtCapture?: PhaseId;
  finishedAt?: string; invalidatedAt?: string;
}
export interface Classroom extends ClassInfo {
  rosterId: string; rosterVersion: number; schoolName: string; className: string;
  closeRequestedBy: string | null; students: Student[]; members: ClassMember[];
  assignments: Assignment[]; assignmentHistory: AssignmentHistory[];
  handoffs: Handoff[]; captureLeases: CaptureLease[];
  // create/update/close command results are saved classroom snapshots and may
  // omit invitations; classDetails and other detail results supply the array.
  invitations?: Invitation[];
}
export interface Workspace {
  protocol: 'kdl.online.v1'; revision: number; member: Member; members: Member[];
  classes: ClassSummary[]; invitations: Invitation[]; rosters: Roster[];
  indicators: { id: string; name: string; label: string }[];
  phases: { id: PhaseId; name: string; label: string }[];
  capabilities: { classroomManagement: true; sharedEvidence: false };
}
export interface SessionResponse {
  protocol: 'kdl.online.v1'; member: Member; csrfToken: string;
}
export interface ClassroomResponse {
  protocol: 'kdl.online.v1'; revision: number;
  classroom: Classroom & { invitations: Invitation[] };
}

export interface CommandPayloads {
  setRole: { memberId: string; role: Role; displayName?: string };
  saveRoster: { rosterId?: string; schoolName: string; className: string;
    students: { id?: string; name: string; number: string | number }[] };
  createClass: { title: string; rosterId: string; studentIds: string[];
    plannedStartAt: string; plannedEndAt: string; indicatorIds: string[]; visibility: Visibility };
  updateClass: { classId: string; title?: string; visibility?: Visibility;
    plannedStartAt?: string; plannedEndAt?: string; indicatorIds?: string[] };
  invite: { classId: string; memberId: string };
  respondInvitation: { invitationId: string; action: 'accept' | 'decline' };
  withdrawInvitation: { invitationId: string };
  joinClass: { classId: string };
  closeClass: { classId: string; confirmation: 'END_CLASS' };
  claimStudents: { classId: string; studentIds: string[]; memberId?: string };
  sendHandoff: { classId: string; studentIds: string[]; toMemberId: string;
    administratorConfirmedStopped?: true };
  respondHandoff: { classId: string; handoffId: string; action: 'accept' | 'decline' | 'cancel' };
  observationAction: { classId: string; action: 'start' | 'pause' | 'complete'; localSessionId?: string };
  reportPresence: { classId: string; deviceId: string; stage?: PhaseId; recording?: boolean;
    pendingUploads?: number; pendingProcessing?: number };
  beginCapture: { classId: string; deviceId: string; captureId: string; studentIds: string[] };
  finishCapture: { classId: string; deviceId: string; captureId: string };
}
export type OnlineCommandName = keyof CommandPayloads;
export type OnlineCommand<K extends OnlineCommandName = OnlineCommandName> = {
  [C in K]: { operationId: string; expectedRevision: number; command: C; payload: CommandPayloads[C] }
}[K];
// reportPresence still requires expectedRevision, but does not compare or bump
// it. Other commands use the global online revision, not a material version.
export interface CommandResults {
  setRole: Member; saveRoster: Roster; createClass: Classroom; updateClass: Classroom;
  invite: Invitation; respondInvitation: Invitation; withdrawInvitation: Invitation;
  joinClass: Classroom; closeClass: Classroom; claimStudents: Classroom;
  sendHandoff: Handoff; respondHandoff: Handoff; observationAction: Classroom;
  reportPresence: ClassMember; beginCapture: CaptureLease; finishCapture: CaptureLease;
}
export interface CommandResponse<K extends OnlineCommandName = OnlineCommandName> {
  protocol: 'kdl.online.v1'; revision: number; result: CommandResults[K];
}
// Reconciliation never executes the original command. Only a missing presence
// report may be fenced; missing admissions and other commands remain unknown.
export type CommandResolution = {
  protocol: 'kdl.online.command-resolution.v1'; actor: string;
  operationId: string; command: string; payload: Record<string, unknown>;
} & ({ outcome: 'confirmed'; response: CommandResponse }
  | { outcome: 'retired' | 'unknown'; response?: never });

export interface AudioMetadata { sha256: string; byteLength: number; mimeType: string }
export interface MaterialSource {
  localSessionId: string; draftId: string; attemptId: string; finalizeId: string;
  sequence: number; capturedAt: string; durationMs: number; audio: AudioMetadata;
}
export interface RegisterSourceRequest { classId: string; deviceId: string; source: MaterialSource }
export interface FirstTranscriptRequest {
  text: string; textSource: 'asr' | 'manual'; recordId?: string; recordedAt?: string;
}
export interface MaterialRevisionRequest {
  operationId: string; expectedVersion: number; text: string; reason?: string;
}
export interface MaterialRevision {
  id: string; actor: string; at: string; beforeText: string; text: string; reason: string;
}
export interface Material {
  id: string; classId: string; authorId: string; deviceId: string; studentIds: string[];
  source: MaterialSource; captureStartedAt: string; stageAtCapture?: PhaseId | null;
  registeredAt: string; firstTranscript: FirstTranscriptRequest | null;
  audioReady: boolean; version: number; revisions: MaterialRevision[]; effectiveText: string | null;
}
export interface MaterialResponse { protocol: 'kdl.shared.v1'; material: Material }
export interface MaterialMemberState {
  memberId: string; observationState: ObservationState; reportedAt: string | null;
  recording: boolean | null; pendingUploads: number | null; pendingProcessing: number | null;
}
export interface MaterialListResponse {
  protocol: 'kdl.shared.v1'; classId: string; materials: Material[];
  state: { classStatus: ClassStatus; asOf: string; incomplete: boolean;
    missingAudio: number; missingTranscript: number; unknownMemberIds: string[];
    unfinishedMemberIds: string[]; members: MaterialMemberState[] };
}

export type InterviewState = 'recording' | 'paused' | 'interrupted' | 'completed';
export type InterviewIdentity = { kind: 'member' | 'student'; id: string } | { kind: 'unrelated' } | null;
export interface ManualAudioReference { startMs: number; endMs: number; method: 'manual' }
export interface SourceReference {
  record_id: string; raw_revision: number; text_sha256: string;
  offset_unit: 'unicode_code_points'; start: number; end: number; quote: string;
}
export interface InterviewEvidenceUnit {
  id: string; subjectIds: string[]; indicatorIds: string[];
  sourceType: 'observer_description' | 'unknown' | 'student_self_report' | 'peer_report' | 'interviewer_question';
  source_refs: SourceReference[]; audio: ManualAudioReference | null;
  status: 'candidate' | 'human_modified' | 'rejected';
}
export interface InterviewChunk extends AudioMetadata {
  id: string; interviewId: string; segmentId: string; sequence: number; segmentSequence: number;
  startMs: number; endMs: number; capturedAt: string; durationMethod: 'capture_clock';
}
export interface OutlineQuestion { enabled?: boolean; id: string; question: string; indicatorIds: string[] }
export interface BaseOutline {
  version: number; questions: OutlineQuestion[];
  history: { actor: string; at: string; questions: OutlineQuestion[] }[];
}
export type VoiceprintIdentity = { kind: 'member' | 'student'; id: string };
export type VoiceprintPayload = { classId: string; profileId: string; expectedVersion: number } & (
  { operation: 'prepare'; identity: VoiceprintIdentity; references?: { interviewId: string; turnId: string }[] }
  | { operation: 'identity'; identity: VoiceprintIdentity }
  | { operation: 'recollect'; references?: { interviewId: string; turnId: string }[] }
  | { operation: 'disable' | 'enable' | 'delete' }
);
type InterviewLocation = { classId: string; interviewId: string };
export interface InterviewPayloads {
  saveBaseOutline: { classId: string; expectedVersion: number; questions: OutlineQuestion[] };
  voiceprint: VoiceprintPayload;
  create: InterviewLocation & { deviceId: string; localSessionId: string; captureId: string;
    segmentId: string; startedAt: string; outlineVersion?: number | null; outline?: string[] };
  classify: InterviewLocation & { turnId: string; retry?: true };
  followup: InterviewLocation & { retry?: true };
  setState: InterviewLocation & { at: string; lastSequence?: number } & (
    { state: 'recording'; captureId: string; segmentId: string }
    | { state: 'paused' | 'interrupted' | 'completed'; captureId?: string; segmentId?: string }
  );
  registerChunk: InterviewLocation & { chunk: InterviewChunk };
  addAsrTurn: { classId: string; interviewId: string; turnId: string; speakerLabel: string; chunkIds: string[]; ticket: string; metadata: Record<string, unknown>; audioBase64: string };
  addManualTurn: InterviewLocation & { turnId: string; text: string; speakerLabel: string;
    chunkIds: string[]; audio: ManualAudioReference | null };
  reviseTurn: InterviewLocation & { turnId: string; expectedVersion: number; text: string };
  bindSpeaker: InterviewLocation & { turnIds: string[]; identity: InterviewIdentity;
    expectedIdentityVersions: Record<string, number>; speakerLabel?: string };
  reviewSpeech: InterviewLocation & { expectedRevision:number; heard:boolean; chunkId:string; sha256:string };
  deferSpeaker: InterviewLocation & { speakerLabel: string };
  saveEvidence: InterviewLocation & { turnId: string; expectedVersion: number;
    expectedIdentityVersion: number; expectedEvidenceRevision: number; units: InterviewEvidenceUnit[] };
  saveOutline: InterviewLocation & { expectedRevision: number; questions: string[] };
}
export type InterviewAction = keyof InterviewPayloads;
export type InterviewCommand<K extends InterviewAction = InterviewAction> = {
  [A in K]: { schema: 'kdl.interview.v1'; action: A; operationId: string; payload: InterviewPayloads[A] }
}[K];

/**
 * Interview responses are the existing consumer-visible projection, not an
 * assertion that every derived/provider field has been checked or modeled.
 * Unmodeled evidence, classifier and follow-up fields deliberately stay unknown.
 */
export interface InterviewTurn {
  id: string; effectiveText: string; version: number;
  firstFinal: { text: string; [key: string]: unknown } | null;
  manualOriginal: { text: string; actor: string; at: string } | null;
  history: { actor: string; at: string; action?: string; version?: number;
    text?: string; [key: string]: unknown }[];
  identity: InterviewIdentity; [key: string]: unknown;
}
export interface Interview {
  countStatus?: 'no_audio' | 'pending' | 'counted' | 'excluded';
  speechReview?: { revision:number; heard:boolean; actor:string; at:string; chunkId:string; sha256:string };
  id: string; classId: string; authorId: string; createdAt: string;
  state: InterviewState; revision: number; turns: InterviewTurn[];
  segments: { id: string; captureId: string; startedAt: string;
    endedAt: string | null; studentIds: string[] }[];
  [key: string]: unknown;
}
export interface VoiceprintProfile {
  id: string; version: number; identity: VoiceprintIdentity;
  registrationReadyAfter?: string;
  cleanupReview?: { operationId: string; originalOperationId: string; reason: 'target_absent'; at: string };
  state: 'awaiting_provider' | 'awaiting_recollection' | 'registered' | 'registration_unknown' | 'delete_pending' | 'disabled' | 'deleted';
  provider: 'iflytek'; providerRegistered: boolean; [key: string]: unknown;
}
export interface InterviewListResponse {
  schema: 'kdl.interview.v1'; interviews: Interview[]; outline: BaseOutline;
  profiles: VoiceprintProfile[];
  capabilities: { cloudTranscription: boolean; cloudClassification: boolean;
    interviewFollowup: boolean; voiceprintRegistration: boolean };
}
export type InterviewCommandResponse =
  | { schema: 'kdl.interview.v1'; interview: Interview }
  | { schema: 'kdl.interview.v1'; outline: BaseOutline }
  | { schema: 'kdl.interview.v1'; profile: VoiceprintProfile };

export interface CollectionErrorResponse {
  ok: false; error: { code: string; message?: string; automaticRetry: false; [key: string]: unknown };
}
