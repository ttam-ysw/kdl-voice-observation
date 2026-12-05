import { object } from './contracts.ts';
import type { LocalController } from './local-contracts.ts';
export type LocalExportKind = import('./services/export-controller.ts').ExportKind;
export type LocalExportCard = import('./services/export-controller.ts').ExportCard;
export interface LocalExportSnapshot { ended:boolean; context:{observer:string;target:string}; exports:Record<LocalExportKind,LocalExportCard> }
export interface LocalExportController { snapshot():LocalExportSnapshot; subscribe(fn:(state:LocalExportSnapshot)=>void):()=>void; exportAction(id:LocalExportKind):Promise<unknown>; prepareCleanup():boolean; idle():Promise<void> }
export function localExportController(controller:LocalController):LocalExportController {
  const value=controller.exportController;
  if(typeof value.snapshot!=='function'||typeof value.subscribe!=='function'||typeof value.exportAction!=='function'||typeof value.prepareCleanup!=='function')throw Error('原导出服务未就绪，账本和原音保持。');
  const adapted=value as unknown as LocalExportController;
  validateLocalExport(adapted.snapshot());return adapted;
}
export function validateLocalExport(value:unknown):LocalExportSnapshot {
  if(!object(value)||typeof value.ended!=='boolean'||!object(value.context)||typeof value.context.observer!=='string'||typeof value.context.target!=='string'||!object(value.exports))throw Error('导出状态尚待核对。');
  for(const id of ['ledger','audio','confirm','cleanup']){const card=value.exports[id];if(!object(card)||['phase','status','detail','label'].some(key=>typeof card[key]!=='string')||typeof card.disabled!=='boolean')throw Error('导出步骤状态无法核对。');}
  return value as unknown as LocalExportSnapshot;
}
