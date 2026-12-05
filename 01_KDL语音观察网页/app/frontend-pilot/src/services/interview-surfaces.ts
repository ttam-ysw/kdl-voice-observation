import { markRaw, shallowRef } from 'vue';
import type { ShallowRef } from 'vue';
import type { LocalInterviewCapture, LocalInterviewSession } from '../local-interview.ts';
export type InterviewCaptureAction = 'start' | 'resume' | 'pause' | 'stop' | 'retrySave' | 'exportPending';
export interface InterviewCaptureView { capture: LocalInterviewCapture | null; session: LocalInterviewSession | null; busy: boolean; canRecord: boolean; error?: string; }
export interface InterviewSurfaceOptions { view: InterviewCaptureView; action(name: InterviewCaptureAction): void; }
export function createInterviewSurfaces() {
  let sequence = 0;
  const entries = shallowRef<InterviewSurfaceEntry[]>([]);
  function create(options: InterviewSurfaceOptions) {
    const target = document.createElement('div'); target.dataset.interviewCaptureOwner = 'vue';
    const entry = markRaw({ id: ++sequence, target, view: shallowRef(options.view), action: options.action });
    entries.value = [...entries.value, entry];
    return { element: target, update(view: InterviewCaptureView) { entry.view.value = view; }, destroy() { entries.value = entries.value.filter(value => value !== entry); } };
  }
  return { entries, create, destroy() { entries.value = []; } };
}
export type InterviewSurfaceEntry = { id: number; target: HTMLElement; view: ShallowRef<InterviewCaptureView>; action(name: InterviewCaptureAction): void };
