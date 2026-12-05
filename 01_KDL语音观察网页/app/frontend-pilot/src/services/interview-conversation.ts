export interface ConversationTurn {
  id:string; speakerLabel:string; effectiveText:string; version:number; identityVersion:number;
  identity:{kind:string;id?:string;name?:string}|null;
  audio:{startMs:number;endMs:number}|null;
}
/** Display projection only. Keep provider text, source offsets and receipts intact.
 * Do not use length or a language allowlist: short replies and numbers are speech.
 */
export function hasConversationContent(text:string|undefined):boolean {
  return typeof text==='string' && /[^\p{P}\p{Z}\p{Cc}\p{Cf}\s]/u.test(text);
}
export function isReviewableVoice(label: string, singleSegment: boolean): boolean {
  return !!label && !/待确认|未知/.test(label) && (singleSegment || /^.+:role:[^:]+$/.test(label));
}
export function conversationGroups<T extends ConversationTurn>(turns:readonly T[], singleSegment = true) {
  const groups:{id:string;key:string;turns:T[]}[]=[];
  for(const turn of turns){
    // Ignore non-speech text before speaker grouping, so a punctuation-only role
    // cannot split the surrounding person's otherwise continuous conversation.
    if(!hasConversationContent(turn.effectiveText))continue;
    // Provider role labels include their connection scope. Never merge unknown
    // roles or unrelated people merely because the displayed names match.
    const voice = turn.speakerLabel;
    const knownVoice = isReviewableVoice(voice, singleSegment);
    const kind = turn.identity?.kind;
    const key = turn.identity?.id && kind !== 'unrelated' ? `${kind}:${turn.identity.id}`
      : knownVoice ? `${kind === 'unrelated' ? 'unrelated' : 'voice'}:${voice}` : `turn:${turn.id}`;
    const last=groups.at(-1);
    if(last?.key===key)last.turns.push(turn);else groups.push({id:turn.id,key,turns:[turn]});
  }
  return groups;
}
