export type KdlTone = 'neutral' | 'blue' | 'green' | 'red';
export type KdlPriority = 'primary' | 'secondary' | 'quiet';
export type KdlSize = 'sm' | 'md' | 'lg';
export type KdlState = 'normal' | 'loading' | 'success' | 'error' | 'unknown' | 'pending' | 'offline' | 'readonly';
export type KdlInputValue = string | number | null | undefined;
export type KdlModelModifiers = { trim?: boolean; number?: boolean; lazy?: boolean };
export interface KdlElementHandle<T extends HTMLElement = HTMLElement> {
  readonly element: T | undefined;
  getElement(): T | undefined;
  focus(options?: FocusOptions): void;
}
export interface KdlTaskTab<T extends string = string> {
  id: T;
  label: string;
  tone?: KdlTone;
  disabled?: boolean;
  testId?: string;
  /** Supply a panel id only when this tab owns a corresponding panel. */
  controls?: string;
}
