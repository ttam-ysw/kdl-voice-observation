const observationCountCharacters = "0-9零〇一二两三四五六七八九十百千万";
const observationNumber = `(?<![${observationCountCharacters}.])([${observationCountCharacters}]+)\\s*次`;
const observationCountLabels = {
  opportunities: "(?:可判断(?:的)?|可判定(?:的)?|有效(?:的)?)?(?:接应|观察|传球|移动)?机会",
  successes: "(?:已)?做到(?:了)?",
  independent: "独立(?:做到|完成)?",
  prompted: "(?:经)?提示后(?:做到|完成)?",
  missed: "(?:未|没|没有|尚未|都没|均未|都未|都没有)做到"
};

function parseObservationNumber(token) {
  if (/^[0-9]+$/.test(token)) {
    const value = Number(token);
    return Number.isSafeInteger(value) ? value : null;
  }
  const digits = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  if (Object.hasOwn(digits, token)) return digits[token];
  const tens = token.match(/^([一二三四五六七八九]?)十([一二三四五六七八九]?)$/);
  if (tens) return (digits[tens[1]] || 1) * 10 + (digits[tens[2]] || 0);
  const hundreds = token.match(/^([一二两三四五六七八九])百(?:(?:零|〇)([一二三四五六七八九])|([一二三四五六七八九])十([一二三四五六七八九]?))?$/);
  if (!hundreds) return null;
  return digits[hundreds[1]] * 100 + (hundreds[2] ? digits[hundreds[2]] :
    (digits[hundreds[3]] || 0) * 10 + (digits[hundreds[4]] || 0));
}

function extractObservationCount(text, label) {
  const suffix = new RegExp(observationNumber + "\\s*" + label, "gu");
  const prefix = new RegExp(
    "(?:^|[,.;。、;\\n])\\s*(?:其中\\s*)?(?:本组|这组|该组)?\\s*" + label +
      "\\s*(?:[:为有共]\\s*)?" + observationNumber,
    "gu"
  );
  const matches = [...text.matchAll(suffix), ...text.matchAll(prefix)];
  return matches.map(match => ({
    value: parseObservationNumber(match[1]),
    index: match.index,
    length: match[0].length
  }));
}

function draftObservationNote(text) {
  const evidence = typeof text === "string" ? text : "";
  const undecided = { evidence, opportunities: null, successes: null, independent: null, prompted: null };
  const input = evidence.normalize("NFKC").trim();
  const uncertain = /大概|大约|约莫|约有|差不多|左右|上下|将近|近似|估计|可能|不确定|记不清|[没未]看[清全]|看不清|无法判断|不能判断|不止|不到|没到|尚不到|不少于|不超过|少于|多于|至少|至多|超过|不是|计划有|预计有|假设有/u;
  const nonStatement = /[?？]|如果|假[如设]|拿不准|说不准|其实|说错了|改口|更正为|应为|做到了吗|目标|要求|计划|预计|安排|才算|就算|[没未]看到/u;
  const approximateQuantity = /(?:^|[^事])约\s*[0-9零〇一二两三四五六七八九十百千]|[0-9零〇一二两三四五六七八九十百千]\s*(?:到|至|或|～|~|[-–])\s*[0-9零〇一二两三四五六七八九十百千]/u;
  const groupOrdinal = /第\s*[0-9零〇一二两三四五六七八九十]+\s*组/gu;
  const groupOrdinals = [...input.matchAll(groupOrdinal)];
  const severalGroups = /(?:前一|后一|上一|下一|另一|其他|多|各|每|分别|不同|两|二|三|四|五|六|七|八|九|十|[2-9]|[0-9]{2,})\s*组|小组\s*(?:[A-Z]\b|[0-9])/iu;
  if (!input || uncertain.test(input) || nonStatement.test(input) || approximateQuantity.test(input) ||
      groupOrdinals.length > 1 || severalGroups.test(input.replace(groupOrdinal, " "))) return undecided;

  const { opportunities, successes, independent, prompted, missed } = observationCountLabels;
  const qualified = [independent, prompted, missed].map(label => extractObservationCount(input, label));
  if (qualified.some(counts => counts.length > 1 || counts.some(count => count.value === null))) return undecided;
  const [alone, afterPrompt, unsuccessful] = qualified.map(counts => counts[0]?.value ?? null);
  const groupSizes = extractObservationCount(input, opportunities);
  const qualifiedSpans = qualified.flat();
  const overlaps = (one, other) => one.index < other.index + other.length && other.index < one.index + one.length;
  const successCounts = extractObservationCount(input, successes)
    .filter(count => !qualifiedSpans.some(span => overlaps(span, count)));
  if (groupSizes.length !== 1 || successCounts.length !== 1) return undecided;
  if (overlaps(groupSizes[0], successCounts[0]) || qualifiedSpans.some(span => overlaps(span, groupSizes[0]))) return undecided;
  const opportunitiesValue = groupSizes[0].value;
  const successesValue = successCounts[0].value;
  if (opportunitiesValue === null || successesValue === null || opportunitiesValue < 1 ||
      successesValue > opportunitiesValue || (alone ?? 0) + (afterPrompt ?? 0) > successesValue ||
      (unsuccessful !== null && unsuccessful + successesValue !== opportunitiesValue)) return undecided;
  return {
    evidence,
    opportunities: opportunitiesValue,
    successes: successesValue,
    independent: alone,
    prompted: afterPrompt
  };
}

function analyzeSpokenObservation(note) {
  const { opportunities, successes, independent, prompted } = draftObservationNote(note);
  const counted = opportunities !== null;
  const support = [
    independent === null ? "" : "独立 " + independent + " 次",
    prompted === null ? "" : "提示后 " + prompted + " 次"
  ].filter(Boolean).join(" · ");
  return {
    mode: counted ? "planned" : "typical",
    outcome: counted ? (successes > 0 ? "done" : "notDone") : null,
    status: "confirmed",
    opportunities, successes, independent, prompted, support,
    recordMethod: "口述汇总"
  };
}
