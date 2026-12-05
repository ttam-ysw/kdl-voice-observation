declare module '*fusion/online-evidence.mjs' {
  export function evidenceAvailability(materials:unknown,bundles:unknown):{complete:number;pending:number;failed:number;stale:number;unknown:number;unavailable:number};
  export function validateUnits(units:unknown,options:unknown):unknown;
  export function playbackRange(unit:unknown,durationMs:number):{startMs:number;endMs:number}|null;
}
