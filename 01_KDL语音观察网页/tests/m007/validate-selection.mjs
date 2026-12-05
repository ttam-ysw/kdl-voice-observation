import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(here, "..", "..", "..");
const casesPath = path.join(here, "asr-selection-cases.json");
const recordPath = path.join(
  projectRoot,
  "01_KDL语音观察网页",
  "docs",
  "M007-国产语音识别服务选型记录.md",
);

const cases = JSON.parse(await readFile(casesPath, "utf8"));
const record = await readFile(recordPath, "utf8");

assert.equal(cases.goalId, "M007");
assert.equal(cases.dataClass, "fictitious_test_scripts_only");
assert.equal(cases.containsRealClassroomData, false);
assert.equal(cases.audioFilesGenerated, false);
assert.equal(cases.externalApiCallsPerformed, false);
assert.equal(cases.acousticProfiles.length, 3);
assert.equal(cases.cases.length, 24);
assert.equal(cases.acousticProfiles.length * cases.cases.length, 72);

const ids = new Set(cases.cases.map((item) => item.id));
assert.equal(ids.size, cases.cases.length);

const actualCategories = new Set(cases.cases.map((item) => item.category));
for (const category of cases.requiredCategories) {
  assert.ok(actualCategories.has(category), `missing category: ${category}`);
}

for (const item of cases.cases) {
  assert.match(item.id, /^M007-C\d{2}$/);
  assert.ok(item.text.length > 0);
  assert.ok(item.criticalTokens.length > 0);
  assert.ok(item.criticalTokens.every((token) => item.text.includes(token)));
}

assert.equal(cases.evaluation.criticalSemanticErrorsAllowed, 0);
assert.equal(cases.evaluation.clearClipP95LatencyMs, 5000);
assert.equal(cases.evaluation.firstAttemptSuccessRateMinimum, 0.99);

const requiredRecordText = [
  "主服务决定",
  "qwen-audio-3.0-asr-flash",
  "备用服务决定",
  "华为云 SIS 一句话识别",
  "腾讯云极速文件识别",
  "重试、去重与迟到结果规则",
  "不能覆盖 `rawText`",
  "没有调用任何真实语音接口",
];
for (const text of requiredRecordText) {
  assert.ok(record.includes(text), `selection record missing: ${text}`);
}

const officialDomains = [
  "help.aliyun.com",
  "support.huaweicloud.com",
  "cloud.tencent.com",
  "volcengine.com",
  "xfyun.cn",
  "cloud.baidu.com",
];
for (const domain of officialDomains) {
  assert.ok(record.includes(domain), `official source missing: ${domain}`);
}

console.log("M007 static validation passed: 24 fictitious scripts x 3 acoustic profiles = 72 planned clips.");
