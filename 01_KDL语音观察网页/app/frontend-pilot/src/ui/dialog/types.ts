export type DialogCloseReason = 'back' | 'escape' | 'outside' | 'submit' | 'navigation' | 'programmatic';
export type DialogPhase = 'closed' | 'opening' | 'open' | 'closing';
export type DialogVariant = 'center' | 'anchored' | 'page' | 'navigation' | 'custom';
export interface DialogMotion {
  opening?: Promise<unknown>;
  close(): Promise<unknown>;
  destroy(): void;
  layout?(): void;
  reopen?(): Promise<unknown>;
}
export interface DialogMotionContext {
  panel: HTMLElement;
  body: HTMLElement;
  overlay: HTMLElement;
  host: HTMLElement;
  trigger?: HTMLElement;
}
export type DialogMotionFactory = (context: DialogMotionContext) => DialogMotion | Promise<DialogMotion>;
export type DialogBeforeClose = (reason: DialogCloseReason) => boolean | void | Promise<boolean | void>;
export interface DialogPublicInstance {
  close(reason?: DialogCloseReason): Promise<boolean>;
  layout(): void;
  readonly element: HTMLElement | undefined;
}
