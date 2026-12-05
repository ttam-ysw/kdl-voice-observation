import { sourceRefValid } from '../evidence.ts';
import type { EvidenceSource, EvidenceUnit } from '../evidence.ts';
import { guidanceCatalog } from '../../../fusion/guidance-catalog.mjs';
export const domainTones = { '运动能力':'blue', '健康行为':'green', '体育品德':'red' } as const;
export type HighlightTone = typeof domainTones[keyof typeof domainTones];
export interface HighlightPiece { text:string; units:EvidenceUnit[]; tones:HighlightTone[] }
/** Only exact, current source refs may paint text. Overlaps preserve every
 * matching unit instead of silently discarding a second dimension. */
export function interviewHighlights(source:EvidenceSource, units:readonly EvidenceUnit[]):HighlightPiece[]{
  const points=Array.from(source.text), valid=units.filter(unit=>unit.status!=='rejected'&&unit.source_refs.length>0&&unit.source_refs.every(ref=>sourceRefValid(source,ref)));
  const edges=[...new Set([0,points.length,...valid.flatMap(unit=>unit.source_refs.flatMap(ref=>[ref.start,ref.end]))])].sort((a,b)=>a-b);
  return edges.slice(0,-1).map((start,index)=>{
    const end=edges[index+1]!, matching=valid.filter(unit=>unit.source_refs.some(ref=>ref.start<=start&&ref.end>=end));
    const tones=[...new Set(matching.flatMap(unit=>unit.indicatorIds.flatMap(id=>{
      const domain=guidanceCatalog.indicators.find(item=>item.id===id)?.domain;
      return domain&&domain in domainTones?[domainTones[domain as keyof typeof domainTones]]:[];
    })))];
    return{text:points.slice(start,end).join(''),units:tones.length?matching:[],tones};
  });
}
