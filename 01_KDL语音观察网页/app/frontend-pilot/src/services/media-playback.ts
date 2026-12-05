import type { ObjectDirective } from 'vue';
import { bindMediaPlayback } from './media-ownership.ts';
const bindings = new WeakMap<HTMLMediaElement, ReturnType<typeof bindMediaPlayback>>();
export function bindCollectionPlayback(element: HTMLMediaElement) {
  let binding = bindings.get(element);
  if (!binding) { binding = bindMediaPlayback(element, { label: '原音回听', onBlocked(failure) { element.dispatchEvent(new CustomEvent('media-blocked', { detail: failure, bubbles: true })); } }); bindings.set(element, binding); }
  return binding;
}
export function playCollectionAudio(element: HTMLMediaElement) { return bindCollectionPlayback(element).play(); }
export function stopCollectionAudio(element: HTMLMediaElement) { return bindings.get(element)?.stop(); }
export function releaseCollectionAudio(element: HTMLMediaElement) { const binding = bindings.get(element); bindings.delete(element); return binding?.dispose(); }
export const vMediaPlayback: ObjectDirective<HTMLMediaElement> = { mounted: bindCollectionPlayback, beforeUnmount(element) { void releaseCollectionAudio(element); } };
