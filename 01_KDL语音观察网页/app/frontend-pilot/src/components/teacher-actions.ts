export type TeacherActionState = 'available' | 'sending' | 'pending' | 'joined' | 'uncertain' | 'current' | 'completed' | 'unavailable';

export interface TeacherActionRow {
  id: string;
  displayName: string;
  state: TeacherActionState;
  actionLabel: string;
  detail?: string;
  tone?: 'blue' | 'green' | 'neutral';
}
