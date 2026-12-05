import { markRaw, shallowRef } from 'vue';
import type { InjectionKey } from 'vue';
import type { LocalController } from '../local-contracts.ts';
export interface LocalExportSurfaceOptions { controller: LocalController; host: HTMLElement; trigger?: HTMLElement; onReturn(): void; isCurrent?(): boolean }
export interface LocalExportSurfaceEntry { id: number; controller: LocalController; host: HTMLElement; trigger?: HTMLElement; isCurrent(): boolean }
/** The application renders exports; opening one never creates another Vue root. */
export function createLocalExportSurfaces() {
  const entries = shallowRef<LocalExportSurfaceEntry[]>([]);
  let sequence = 0, disposed = false;
  const callbacks = new Map<LocalExportSurfaceEntry, LocalExportSurfaceOptions>();
  const invalidated = new WeakSet<LocalExportSurfaceEntry>();
  function valid(entry: LocalExportSurfaceEntry): boolean {
    const options = callbacks.get(entry);
    if (disposed || !options || !entries.value.includes(entry) || invalidated.has(entry)) return false;
    try { if (entry.host.isConnected && options.isCurrent?.() !== false) return true; } catch { /* A failed identity check cannot revive this surface. */ }
    invalidated.add(entry); return false;
  }
  function remove(entry: LocalExportSurfaceEntry, returning = false) {
    const options = callbacks.get(entry), notify = returning && valid(entry);
    callbacks.delete(entry); entries.value = entries.value.filter(item => item !== entry);
    if (notify) options?.onReturn();
  }
  function clear() { callbacks.clear(); entries.value = []; }
  function open(options: LocalExportSurfaceOptions): { destroy(): void } {
    if (disposed) throw Error('LOCAL_EXPORT_SURFACES_CLOSED');
    if (!options.host.isConnected || options.isCurrent?.() === false || !options.controller.snapshot().ended) return { destroy() {} };
    const existing = entries.value.find(entry => entry.controller === options.controller && entry.host === options.host && valid(entry));
    if (existing) return { destroy: () => remove(existing) };
    clear();
    const entry: LocalExportSurfaceEntry = markRaw({ id: ++sequence, controller: options.controller, host: options.host, trigger: options.trigger, isCurrent: () => valid(entry) });
    callbacks.set(entry, options); entries.value = [entry];
    return { destroy: () => remove(entry) };
  }
  return { entries, open, clear, finish(entry: LocalExportSurfaceEntry) { remove(entry, true); }, destroy() { clear(); disposed = true; } };
}
export type LocalExportSurfaces = ReturnType<typeof createLocalExportSurfaces>;
export const localExportSurfacesKey: InjectionKey<LocalExportSurfaces> = Symbol('local-export-surfaces');
