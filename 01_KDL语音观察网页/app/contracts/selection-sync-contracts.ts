/** Browser-safe, versioned selection synchronization; no storage or provider types. */
import type { ClassInfo, Student, ClassMember, Assignment, Handoff, Member } from './collection-contracts.ts';

export interface SelectionView {
  classroom: ClassInfo;
  students: Student[];
  members: ClassMember[];
  assignments: Assignment[];
  handoffs: Handoff[];
  profiles: Member[];
}
export interface SelectionClock {
  protocol: 'kdl.online.selection-sync.v1';
  classId: string;
  streamGeneration: string;
  cursor: number;
  selectionRevision: number;
  workspaceRevision: number;
}
export interface SelectionSnapshot extends SelectionClock {
  view: SelectionView;
  /** A legacy writer changed the authoritative row without recording a patch. */
  calibration: 'journal' | 'legacy';
}
export interface SelectionDelta<T> { upsert: T[]; remove: string[] }
export interface SelectionPatch extends SelectionClock {
  baseSelectionRevision: number;
  changes: {
    classroom?: ClassInfo;
    students?: SelectionDelta<Student>;
    members?: SelectionDelta<ClassMember>;
    assignments?: SelectionDelta<Assignment>;
    handoffs?: SelectionDelta<Handoff>;
    profiles?: SelectionDelta<Member>;
  };
}
export interface SelectionChanges extends SelectionClock {
  reset: boolean;
  reason?: 'generation' | 'cursor' | 'retention' | 'legacy';
  patches: SelectionPatch[];
  more: boolean;
}
export type SelectionSyncStatus = 'idle' | 'checking' | 'live' | 'polling' | 'offline' | 'denied' | 'error';
