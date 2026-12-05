import { markRaw, shallowRef } from 'vue';
import type { LocalController, LocalObservationController, LocalRecord } from '../local-contracts.ts';

/** A portal in the existing application, never another Vue application. */
export interface CaptureSurfaceApi {
  getState(): { phase: string };
  interrupt(): Promise<unknown>;
  setLocked(locked: boolean, options?: { preparationLocked?: boolean }): void;
  setPrepared(): void;
}
export interface CaptureSurfaceOptions {
  controller: LocalObservationController;
  analysisController: LocalController;
  host: HTMLElement;
  onRecordDetail(id: string, trigger: HTMLElement): void;
  onStateChanged(): void;
}
export function createCaptureSurfaces() {
  let sequence = 0, closed = false;
  const disposers = new Set<() => void>();
  const entries = shallowRef<CaptureSurfaceEntry[]>([]);
  function create(options: CaptureSurfaceOptions) {
    if (closed) throw Error('CAPTURE_SURFACES_CLOSED');
    const target = document.createElement('section');
    target.className = 'm021-workspace pilot-vue-capture-surface';
    target.dataset.pilotCaptureRenderer = 'vue';
    const state = shallowRef<LocalRecord[]>(options.analysisController.snapshot().records);
    let api: CaptureSurfaceApi | null = null, destroyed = false, locked = false, preparationLocked = false, prepared = false;
    const unsubscribe = options.analysisController.subscribe(value => { state.value = value.records; });
    const entry = markRaw({
      id: ++sequence, target, options, records: state,
      bind(value: CaptureSurfaceApi | null) {
        if (destroyed) { if (value) void value.interrupt().catch(() => {}); return; }
        api = value;
        if (api) { api.setLocked(locked, { preparationLocked }); if (prepared) api.setPrepared(); }
      },
      changed() { if (!destroyed) options.onStateChanged(); },
    });
    entries.value = [...entries.value, entry];
    function dispose() {
      if (destroyed) return; destroyed = true;
      void api?.interrupt().catch(() => {}); unsubscribe(); entries.value = entries.value.filter(value => value !== entry);
      api = null; disposers.delete(dispose);
    }
    disposers.add(dispose);
    return {
      element: target, handlesRecordContent: true,
      recorder: {
        getState: () => api?.getState() ?? { phase: 'unprepared' },
        async interrupt() { if (api) return api.interrupt(); return options.controller.capture.interrupt(); },
        setLocked(value: boolean, extra?: { preparationLocked?: boolean }) { locked = value; preparationLocked = extra?.preparationLocked ?? value; api?.setLocked(value, extra); },
        setPrepared() { prepared = true; api?.setPrepared(); },
      },
      destroy: dispose,
    };
  }
  function destroy() { closed = true; for (const dispose of [...disposers]) dispose(); }
  return { entries, create, destroy };
}
export type CaptureSurfaces = ReturnType<typeof createCaptureSurfaces>;
export type CaptureSurfaceEntry = {
  id: number; target: HTMLElement; options: CaptureSurfaceOptions;
  records: ReturnType<typeof shallowRef<LocalRecord[]>>;
  bind(value: CaptureSurfaceApi | null): void; changed(): void;
};
