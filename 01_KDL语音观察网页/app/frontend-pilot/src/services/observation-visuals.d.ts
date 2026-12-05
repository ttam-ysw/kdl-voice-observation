declare module '*m021-paint.js' {
  export const PAINT_COLORS: readonly [string, string, string];
  export function createM021Paint(root: HTMLElement, button: HTMLElement, options?: { saveDurationMs?: number }): {
    press(x?: number, y?: number): void;
    move(x: number, y: number): void;
    snapshot(): import('./observation-paint.ts').PigmentSnapshot;
    settleCancellation(short?: boolean): Promise<void>;
    setPhase(phase: string, capture?: { startedAt?: number; elapsed?: number }): void;
    destroy(): void;
  };
}
declare module '*m021-pigment-mesh.js' {
  export const MATERIAL_MORPH_MS: number;
  export const MATERIAL_POINTS: number;
  export const MATERIAL_STRETCH_START_MS: number;
  export function createPigmentMesh(particles: import('./observation-paint.ts').PigmentParticle[]): {
    ids: string[];
    frame(age: number, time?: number, shift?: { x: number; y: number }): import('./observation-paint.ts').PigmentParticle[];
  } | null;
}
