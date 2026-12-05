// Conservative grammar hints, not inferred facts. Teachers confirm every split.
export const grammarKinds = {
  independent_clauses: '各有主谓宾的分句',
  parallel_subjects: '并列主语，共用谓语',
  omitted_subject: '后续分句省略主语',
};
export const recordNumber = value => '#' + String(value).padStart(3, '0');
const numberCharacters = '0-9０-９零〇一二两兩三四五六七八九十百千';
const teamCharacters = '绿綠蓝藍红紅黄黃白黑橙紫';
const numberedPrefix = new RegExp(`^(?:([${teamCharacters}])(?:队|隊)?\\s*)?([${numberCharacters}]+)(\\s*号|\\s*號)?`, 'u');
const numberBefore = new RegExp(`[${numberCharacters}${teamCharacters}队隊A-Za-z]$`, 'u');
const quantityAfter = /^(?:次|人|个|個|名|米|分|秒|分钟|分鐘|厘米|组|組|轮|輪|球|步|圈|遍|成|%|％|\.\d)/u;
const digitValues = { 零:0, 〇:0, 一:1, 二:2, 两:2, 兩:2, 三:3, 四:4, 五:5, 六:6, 七:7, 八:8, 九:9 };
const chineseUnits = { 十:10, 百:100, 千:1000 };
function numberValue(value) {
  value = value.replace(/[０-９]/gu, c => String(c.charCodeAt(0) - 0xff10));
  if (/^\d+$/u.test(value)) return value.replace(/^0+(?=\d)/u, '');
  if (/^[零〇一二两兩三四五六七八九]+$/u.test(value))
    return [...value].map(c => digitValues[c]).join('').replace(/^0+(?=\d)/u, '');
  if (!/^[零〇一二两兩三四五六七八九十百千]+$/u.test(value)) return null;
  let total = 0, digit = null, previousUnit = 10000;
  for (const c of value) {
    if (c in digitValues) {
      // Allow a zero between place values, but reject malformed "七八十".
      if (digit !== null && digit !== 0) return null;
      digit = digitValues[c];
    } else {
      const unit = chineseUnits[c];
      if (unit >= previousUnit || digit === 0 || (digit === null && !(unit === 10 && total === 0))) return null;
      total += (digit ?? 1) * unit; digit = null; previousUnit = unit;
    }
  }
  return String(total + (digit ?? 0));
}
function numberedToken(text) {
  const match = String(text).match(numberedPrefix); if (!match) return null;
  const number = numberValue(match[2]); if (number === null) return null;
  if (!match[3] && quantityAfter.test(text.slice(match[0].length))) return null;
  const team = (match[1] ?? '').replace('綠','绿').replace('藍','蓝').replace('紅','红').replace('黃','黄');
  return { number, team, text:match[0], length:match[0].length };
}
function subjectNumber(subject) {
  const name = String(subject.name ?? '').trim(), token = numberedToken(name);
  return token && token.length === name.length ? token : null;
}
// Names/IDs are preserved. Number aliases are only used to match evidence.
// A bare number shared by team-qualified candidates remains ambiguous.
export function matchSubjectPrefix(text, subjects = []) {
  text = String(text ?? '');
  const names = subjects.filter(s => typeof s.name === 'string' && s.name.trim());
  const token = numberedToken(text);
  if (token) {
    const candidates = names.filter(s => {
      const number = subjectNumber(s);
      return number && number.number === token.number && (!token.team || number.team === token.team);
    });
    if (candidates.length) return { subject:candidates.length === 1 ? candidates[0] : null,
      text:token.text, length:token.length, ambiguous:candidates.length > 1, candidates };
  }
  const exact = names.filter(s => !subjectNumber(s) && text.startsWith(s.name)).sort((a,b) => b.name.length-a.name.length);
  if (!exact.length) return null;
  const candidates = exact.filter(s => s.name.length === exact[0].name.length);
  return { subject:candidates.length === 1 ? candidates[0] : null, text:exact[0].name,
    length:exact[0].name.length, ambiguous:candidates.length > 1, candidates };
}
export function findSubjectMentions(text, subjects = []) {
  text = String(text ?? '');
  const matches = [];
  for (let offset = 0; offset < text.length; offset++) {
    const match = matchSubjectPrefix(text.slice(offset), subjects);
    if (!match) continue;
    if (numberedToken(match.text) && numberBefore.test(text.slice(0,offset))) continue;
    matches.push({ ...match, offset }); offset += match.length - 1;
  }
  return matches;
}
export function inspectRecord(text, subjects = []) {
  text = String(text ?? '').trim();
  // A scene before the actor is not a missing actor. Retain the scene in
  // every derived unit; never treat an unknown numbered actor as scenery.
  let prefix = '';
  while (true) {
    const scene = text.match(/^((?:在[^，,；;。]+|[^，,；;。]{1,24}(?:后|时|期间))[，,]\s*)/u);
    if (!scene || /[0-9０-９零〇一二两三四五六七八九十]+号/u.test(scene[0])) break;
    prefix += scene[0]; text = text.slice(scene[0].length);
  }
  const head = clause => matchSubjectPrefix(clause, subjects);
  const clauses = text.split(/[，,；;。！!？?\n]+/u).map(t => t.trim()).filter(Boolean);
  const first = head(clauses[0] ?? '');
  const mentions = findSubjectMentions(text, subjects), ambiguities = mentions.filter(m => m.ambiguous);
  const mentioned = [...new Set(mentions.filter(m => m.subject).map(m => m.subject.id))];
  const checks = { missingSubject: !first?.subject, suspectedAsrError: /[�]|\[听不清\]|（听不清）|([\p{Script=Han}]{2,6})\1{2,}/u.test(text), multipleSubjects: false };
  let kind = 'independent_clauses', units = [];
  // Only split a subject list at the beginning, never an object after a verb.
  let rest = text, parallel = [], unclearParallel = false;
  while (true) {
    const match = head(rest); if (!match?.subject) break;
    parallel.push(match); rest = rest.slice(match.length);
    const join = rest.match(/^\s*(?:、|和|与|及|还有)\s*/u);
    if (!join) break;
    if (!head(rest.slice(join[0].length))?.subject) { unclearParallel = true; break; }
    rest = rest.slice(join[0].length);
  }
  if (parallel.length > 1) {
    kind = 'parallel_subjects'; checks.multipleSubjects = new Set(parallel.map(m => m.subject.id)).size > 1;
    // Reciprocal/group actions cannot be distributed to each student without review.
    if (checks.multipleSubjects && !unclearParallel && !ambiguities.length && rest.trim()
      && !clauses.slice(1).some(c => head(c) || numberedToken(c))
      && !/互相|相互|彼此|一起|共同|之间|分别|配合|合作|合力|轮流|交替|合计|总共|一共/u.test(rest))
      units = parallel.map(m => ({ subjectId: m.subject.id, text: m.text + rest.replace(/^\s*(?:都|均)/u,'') }));
  } else if (!ambiguities.length && clauses.length > 1 && clauses.every(c => head(c)?.subject)) {
    units = clauses.map(c => ({ subjectId: head(c).subject.id, text: c }));
    checks.multipleSubjects = new Set(units.map(u => u.subjectId)).size > 1;
    if (!checks.multipleSubjects) units = [];
  } else if (first?.subject && clauses.length > 1 && clauses.some(c => !head(c)?.subject)) {
    kind = 'omitted_subject';
    // Do not resolve pronouns or distribute predicates across unclear clauses.
  }
  // Explicit actors in later clauses must agree; object mentions after a
  // verb do not become actors. Unknown actors or pronouns require review.
  const later = clauses.slice(1);
  const unresolved = later.some(c => {
    const m = head(c);
    return m ? !m.subject || m.subject.id !== first?.subject?.id
      : !!numberedToken(c) || /^(?:他|她|他们|她们|对方|同伴|队友|另一个)/u.test(c);
  });
  const subjectId = !checks.missingSubject && !checks.suspectedAsrError && !checks.multipleSubjects
    && !ambiguities.length && !unresolved && !unclearParallel ? first.subject.id : null;
  if (checks.suspectedAsrError) units = [];
  if (prefix && units.length) units = units.map(u => ({...u,text:prefix+u.text}));
  return { checks, kind, units, mentioned, subjectId,
    ambiguities: ambiguities.map(m => ({ text:m.text, candidateIds:m.candidates.map(s => s.id) })),
    note: ambiguities.length ? '同一号码对应多个所选对象，请核对队别或手动选择对象；未自动拆分。'
      : checks.missingSubject ? '未识别到明确且在本堂名单中的主体，请核对对象或转写。'
      : checks.multipleSubjects ? (units.length ? '已识别可拆分的多个主语，将自动分别归属；不合适可取消。' : '多人关系不能直接分配，请手动核对。')
      : subjectId ? '已按本条明确主体匹配观察对象。' : '主体关系尚不明确，请结合原文核对。' };
}
