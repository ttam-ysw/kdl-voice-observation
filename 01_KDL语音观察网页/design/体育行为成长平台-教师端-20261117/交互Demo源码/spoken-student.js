const studentNumberCharacters = "0-9零〇一二两三四五六七八九十百千万";
const studentNumberToken = "(?:[0-9]+|[零〇一二两三四五六七八九十百千万]+)";
const studentNumberDigits = { 零:0, 〇:0, 一:1, 二:2, 两:2, 三:3, 四:4, 五:5, 六:6, 七:7, 八:8, 九:9 };

function parseSpokenStudentNumber(token) {
  if (/^[0-9]+$/u.test(token)) {
    const number = Number(token);
    return Number.isSafeInteger(number) && number > 0 ? number : null;
  }
  const digits = token.replace(/^[零〇]+/u, "");
  if (/^[一二两三四五六七八九][零〇一二两三四五六七八九]?$/u.test(digits)) {
    return Number([...digits].map(character => studentNumberDigits[character]).join(""));
  }
  const tens = /^([一二两三四五六七八九]?)十([一二三四五六七八九]?)$/u.exec(digits);
  return tens ? (studentNumberDigits[tens[1]] ?? 1) * 10 + (studentNumberDigits[tens[2]] ?? 0) : null;
}

function identifySpokenStudent(text, roster) {
  const date = new RegExp(studentNumberToken + "月\\s*" + studentNumberToken + "\\s*[号日]", "gu");
  const calendarCue = new RegExp(
    "(?:(?:日期\\s*[:是为]?|今天是|明天是|昨天是)\\s*" + studentNumberToken + "\\s*号|" +
    "(?:今天|明天|昨天)\\s*" + studentNumberToken + "\\s*号(?=\\s*(?:[、，。,.]|$|星期|周[一二三四五六日天])))",
    "gu"
  );
  const transcript = (typeof text === "string" ? text.normalize("NFKC") : "")
    .replaceAll("號", "号").replace(date, " ").replace(calendarCue, " ");
  const identifier = new RegExp(
    "(?<![" + studentNumberCharacters + "])(?:(学号|编号|号码)\\s*(?:[:是为]\\s*)?)?" +
    "(" + studentNumberToken + ")(?![" + studentNumberCharacters + "])\\s*(号)?",
    "gu"
  );
  const coordinatedNumber = new RegExp(
    "(?<![" + studentNumberCharacters + "])(" + studentNumberToken + ")\\s*(?:[、和与或跟]|以及|还有)\\s*$", "u"
  );
  const candidates = new Set();
  let uncertain = false;
  for (const match of transcript.matchAll(identifier)) {
    const [, explicit, token, suffix] = match;
    if (!explicit && !suffix) continue;
    const before = transcript.slice(0, match.index);
    const after = transcript.slice(match.index + match[0].length).trimStart();
    if (suffix && /^(?:球场|篮架|球架|场(?!上|下|中|边|内|外)|号|组|球衣|车|路线|楼|馆|队(?!员|友)|位|题|星期|周[一二三四五六日天])/u.test(after)) continue;
    if (!suffix && /^[次个年月日分秒]/u.test(after)) continue;
    if (/(?:疑似|大概|可能|应该|好像|不确定|不知道|没听清|是不|是不是|不是)\s*(?:是|说的)?\s*$/u.test(before)) uncertain = true;
    candidates.add(parseSpokenStudentNumber(token));
    const other = coordinatedNumber.exec(before);
    if (other) candidates.add(parseSpokenStudentNumber(other[1]));
  }
  if (!candidates.size) return { person:null, status:"missing", number:null };
  if (uncertain || candidates.size > 1) return { person:null, status:"ambiguous", number:null };
  const [number] = candidates;
  const students = new Set(Array.isArray(roster) ? roster
    .filter(student => student?.number === number && Number.isInteger(student.person) && student.person >= 0)
    .map(student => student.person) : []);
  if (number === null || !students.size) return { person:null, status:"unknown", number };
  if (students.size > 1) return { person:null, status:"ambiguous", number };
  const [person] = students;
  return { person, status:"matched", number };
}
