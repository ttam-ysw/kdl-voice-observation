import { reviewWorkbook } from './services/review-export.ts';
import type { LocalController } from './local-contracts.ts';
import type { LocalExportSurfaces } from './services/local-export-surfaces.ts';

/** Export the current reviewed snapshot through the TypeScript workbook service. */
export async function downloadLocalReview(controller: LocalController, valid: () => boolean): Promise<void> {
  await controller.refresh();
  if (!valid()) return;
  const bytes = reviewWorkbook(controller.snapshot());
  const blob = new Blob([new Uint8Array(bytes).buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob), link = document.createElement('a');
  link.href = url; link.download = 'KDL-观察复核与拆分.xlsx';
  document.body.append(link);
  try { link.click(); }
  finally { link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 60_000); }
}

/** The existing application owns the full page and its original controller. */
export function mountOriginalLocalExports(controller: LocalController, host: HTMLElement, onReturn: () => void, surfaces: LocalExportSurfaces, options: { trigger?: HTMLElement; isCurrent?(): boolean } = {}): { destroy(): void } {
  return surfaces.open({ controller, host, onReturn, ...options });
}
