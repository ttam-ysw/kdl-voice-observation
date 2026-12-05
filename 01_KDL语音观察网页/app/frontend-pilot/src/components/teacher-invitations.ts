export type TeacherInvitationState = 'available' | 'sending' | 'pending' | 'joined' | 'uncertain';

export interface TeacherInvitationRow {
  id: string;
  displayName: string;
  state: TeacherInvitationState;
  detail?: string;
}
