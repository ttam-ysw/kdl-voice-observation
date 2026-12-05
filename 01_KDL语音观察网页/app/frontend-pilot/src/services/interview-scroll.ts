/** Keep a reader's visible utterance stationary when older backfill is inserted. */
export function preserveInterviewScroll(element:HTMLElement|null|undefined):()=>void{
  if(!element)return()=>{};
  const top=element.getBoundingClientRect().top;
  const rows = element.querySelector('[data-turn]') ? '[data-turn]' : ':scope > article';
  const anchor=[...element.querySelectorAll<HTMLElement>(rows)].find(row=>row.getBoundingClientRect().bottom>top);
  if(!anchor)return()=>{};const offset=anchor.getBoundingClientRect().top-top;
  return () => {
    if (!element.isConnected) return;
    const id = anchor.dataset.turn;
    const row = element.contains(anchor) ? anchor : id ? element.querySelector<HTMLElement>('[data-turn="'+CSS.escape(id)+'"]') : null;
    if (row) element.scrollTop += row.getBoundingClientRect().top-element.getBoundingClientRect().top-offset;
  };
}
