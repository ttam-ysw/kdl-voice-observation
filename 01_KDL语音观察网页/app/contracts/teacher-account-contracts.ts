/** Public JSON account contract. Passwords are transient request fields only. */
export const TEACHER_ACCOUNTS_PROTOCOL = 'kdl.accounts.v1' as const;
export interface TeacherAccount { id: string; displayName: string; role: 'admin' | 'observer'; username: string | null }
export interface TeacherAccountList { protocol: typeof TEACHER_ACCOUNTS_PROTOCOL; accounts: TeacherAccount[] }
export type TeacherAccountCommand =
  | { operationId: string; command: 'createTeacher'; payload: { displayName: string; username: string; password: string } }
  | { operationId: string; command: 'setCredentials'; payload: { memberId: string; username: string; password: string } };
export interface TeacherAccountReceipt { protocol: typeof TEACHER_ACCOUNTS_PROTOCOL; operationId: string; account: TeacherAccount }
export type TeacherAccountResolution =
  | (TeacherAccountReceipt & { outcome: 'confirmed' })
  | { protocol: typeof TEACHER_ACCOUNTS_PROTOCOL; operationId: string; outcome: 'not_found' };
