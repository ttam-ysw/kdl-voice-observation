// Compiled with noEmit; these checks never call a service or run in the browser.
import type {
  Workspace, Classroom, Material, Interview, OnlineCommand, InterviewCommand,
  MaterialListResponse, SourceReference,
} from './collection-contracts.js';
import type {
  Workspace as PilotWorkspace, Classroom as PilotClassroom,
  Material as PilotMaterial, Interview as PilotInterview,
} from '../frontend-pilot/src/contracts.js';

type Assert<T extends true> = T;
type Assignable<From, To> = [From] extends [To] ? true : false;
// Server DTOs must supply everything the current Vue consumer can read.
export type WorkspaceFitsPilot = Assert<Assignable<Workspace, PilotWorkspace>>;
export type ClassroomFitsPilot = Assert<Assignable<Classroom, PilotClassroom>>;
export type MaterialFitsPilot = Assert<Assignable<Material, PilotMaterial>>;
export type InterviewFitsPilot = Assert<Assignable<Interview, PilotInterview>>;

type Claim = { operationId: string; expectedRevision: number; command: 'claimStudents';
  payload: { classId: string; studentIds: string[] } };
export type ClaimAccepted = Assert<Assignable<Claim, OnlineCommand>>;
// A typo must not become a new command even when the payload is otherwise valid.
// @ts-expect-error Unknown command is rejected.
export type TypoRejected = Assert<Assignable<Omit<Claim, 'command'> & { command: 'claimStudent' }, OnlineCommand>>;
// @ts-expect-error A claim cannot omit its student selection.
export type MissingStudentsRejected = Assert<Assignable<Omit<Claim, 'payload'> & { payload: { classId: string } }, OnlineCommand>>;
type PresenceWithoutRevision = { operationId: string; command: 'reportPresence';
  payload: { classId: string; deviceId: string } };
// Presence does not compare the revision, but the HTTP envelope still requires it.
// @ts-expect-error Required expectedRevision stays in the request.
export type PresenceEnvelopeRejected = Assert<Assignable<PresenceWithoutRevision, OnlineCommand>>;
type ResumeWithoutLease = { schema: 'kdl.interview.v1'; action: 'setState'; operationId: string;
  payload: { classId: string; interviewId: string; state: 'recording'; at: string } };
// @ts-expect-error Resuming a recording requires a new capture lease and segment.
export type ResumeWithoutLeaseRejected = Assert<Assignable<ResumeWithoutLease, InterviewCommand>>;
// @ts-expect-error Closing the classroom is not a valid interview state.
export type InvalidInterviewStateRejected = Assert<Assignable<'closed', Interview['state']>>;
// @ts-expect-error Report freshness cannot turn null/unknown into a known count.
export type UnknownUploadCountRejected = Assert<Assignable<MaterialListResponse['state']['members'][number]['pendingUploads'], number>>;
// @ts-expect-error Evidence offsets cannot silently switch to DOM UTF-16 units.
export type Utf16SourceRejected = Assert<Assignable<'utf16', SourceReference['offset_unit']>>;
