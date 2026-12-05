import type { InterviewIdentity } from '../interview-types.ts';
import { isReviewableVoice, type ConversationTurn } from './interview-conversation.ts';

export interface SpeakerChoice { key: string; label: string; primary: boolean; identity: InterviewIdentity }
export type SpeakerTarget = Pick<ConversationTurn, 'id' | 'version' | 'identityVersion'>;
export type SaveSpeaker = (turns: SpeakerTarget[], identity: InterviewIdentity) => Promise<void>;

export function speakerChoices(
  members: readonly { id: string; name: string }[], self: string,
  students: readonly { id: string; name: string; number?: number | string }[], assigned?: readonly string[], interviewer = self,
): SpeakerChoice[] {
  const choices: SpeakerChoice[] = members.map(member => ({
    key: 'member:' + member.id, label: (member.id === self ? '我' : member.name)
      + (member.id === interviewer ? '（访谈老师）' : '（同课观察员）'),
    primary: member.id === interviewer, identity: { kind: 'member', id: member.id },
  }));
  for (const student of students) {
    const number = String(student.number ?? '').trim();
    const prefix = number ? (/^\d+$/.test(number) ? number.padStart(2, '0') : number) + '号 ' : '';
    choices.push({ key: 'student:' + student.id, label: prefix + student.name, primary: !assigned || assigned.includes(student.id),
      identity: { kind: 'student', id: student.id } });
  }
  choices.push({key:'unrelated', label:'无关人员（仅本访谈）', primary:false, identity:{ kind:'unrelated' }});
  choices.push({key:'unknown', label:'恢复为待确认', primary:false, identity:null});
  return choices;
}

export function speakerIdentity(turn: ConversationTurn): InterviewIdentity {
  const person = turn.identity;
  if (!person) return null;
  if (person.kind === 'unrelated') return { kind: 'unrelated' };
  if ((person.kind === 'member' || person.kind === 'student') && person.id) return { kind: person.kind, id: person.id };
  throw Error('发言人资料不完整，请重新打开核对。');
}

export function sameVoice(first: ConversationTurn, other: ConversationTurn, singleSegment: boolean) {
  const label = first.speakerLabel;
  return label === other.speakerLabel && isReviewableVoice(label, singleSegment);
}
