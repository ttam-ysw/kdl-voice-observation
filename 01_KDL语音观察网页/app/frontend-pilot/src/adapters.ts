// Only the shared gesture effect remains external; page ownership is Vue/TS.
import { installFusionTouch } from '../../frontend/fusion-touch.js';
import type { Classroom, Member, SharingState } from './contracts.ts';
import type { OnlineObservationSession } from './services/online-observation-controller.ts';
export type { StudentCard } from './cards/types.ts';
export interface ObservationControls { getMember(): Member | null; memberName(id: string): string; getCsrfToken(): string; isCurrent?():boolean; getClass(id: string): Promise<Classroom>; captureClass?(id: string): { classroom: Classroom; revision: number } | null; command(name: string, payload: unknown, options?: { operationId?: string; captureRevision?: number }): Promise<unknown>; onBeforeReturn?(): void; onReturn(): Promise<void>; refresh(): Promise<void>; onMessages?(trigger: HTMLElement, options?: { beforeNavigate?(): Promise<boolean> }): Promise<void> }
export { installFusionTouch };
export async function observationBridge(_mount: HTMLElement, onState: (state: { classId: string; recording?: boolean; sharing?: SharingState } | null) => void, onView?: (session: OnlineObservationSession | null) => void) {
  const { createOnlineObservationBridge } = await import('./services/online-observation-controller.ts');
  return createOnlineObservationBridge({ onState, onView });
}
