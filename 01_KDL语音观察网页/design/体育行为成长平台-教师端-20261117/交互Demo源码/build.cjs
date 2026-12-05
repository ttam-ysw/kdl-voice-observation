const { readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

const read = name => readFileSync(join(__dirname, name), "utf8");
const logo = readFileSync(join(__dirname, "../../../app/frontend/assets/kdl-logo.png"));
const kdlTokens = read("../../../app/frontend-pilot/src/ui/tokens.css");
const bundled = read("shell.html")
  .replaceAll("__LOGO__", () => "data:image/png;base64," + logo.toString("base64"))
  .replace("__CSS__", () => [kdlTokens, ...["style.css","deck.css","motion.css","hold-voice.css","household.css"].map(read)].join("\n"))
  .replace("__MODEL__", () => read("model.js"))
  .replace("__MODULES__", () => ["deck.js","motion.js","navigation.js","hold-voice.js","observation-draft.js","teacher-indicators.js","indicator-classification.js","spoken-student.js","passing-play.js","household-store.js","household-records.js","household-forms.js","household-app.js"].map(read).join("\n"))
  .replace("__SCRIPT__", () => read("app.js"));
writeFileSync(join(__dirname, "../教师端交互Demo.html"), bundled, "utf8");
// 三个入口均打开同一份应用，直接双击本机文件也能共用档案和照片。
for(const [role,label] of [["parent","家长端"],["student","学生端"]]){
  const destination="教师端交互Demo.html?role="+role;
  const launcher='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+label+
    ' · 体育行为成长</title></head><body><a href="'+destination+'">进入'+label+'</a><script>const dest=new URL("'+destination+
    '",location.href);if(new URLSearchParams(location.search).has("screen"))dest.searchParams.set("screen","1");dest.hash=location.hash||"home";location.replace(dest.href);</script></body></html>';
  writeFileSync(join(__dirname,"../"+label+"交互Demo.html"),launcher,"utf8");
}
