const assert = require("node:assert/strict");
const fs = require("node:fs");
const { mkdir, mkdtemp, readFile, rmdir } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const options = new Set(process.argv.slice(2));
const mode = options.has("--flows-only") ? "flows" : options.has("--layouts-only") ? "layouts" : "all";
const entry = path.resolve(process.env.KDL_DEMO_ENTRY || path.join(__dirname, "..", "教师端交互Demo.html"));
const entryUrl = pathToFileURL(entry).href;
const defaultRuntime = path.join(os.homedir(), ".cache", "codex-runtimes", "codex-primary-runtime",
  "dependencies", "node", "node_modules", "playwright");
const localPlaywright = [process.env.KDL_PLAYWRIGHT_MODULE, defaultRuntime].find(candidate => candidate && fs.existsSync(candidate));
const { chromium } = require(localPlaywright || "playwright");
const chrome = [
  process.env.KDL_CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe"
].find(candidate => candidate && fs.existsSync(candidate));

const viewportSizes = [[320, 740], [390, 844], [430, 932]];
const demoCohort = "junior";
const homeTabs = [["#home", "工作台"], ["#classes", "班级"], ["#assessments", "测评"], ["#archive", "档案"]];
const stats = { pages: 0, layouts: 0, navigationChecks: 0, homeNavigationChecks: 0,
  navigationProblems: [], historyJourneys: [], motions: [], workflows: [], errors: [], network: [] };
const navigationFindings = new Map();
const sample = {
  lesson: "验证课：篮球传球后空位接应",
  task: "三人传接 · 5 次接应",
  observation: "许一诺在三次传球后主动跑到空位接应。",
  feedback: "下次传球后先看边线空位，再移动到接应点。",
  draft: "还在编辑，尚未发布的建议。",
  clip: "3 / 5",
  student: "许一诺",
  otherStudent: "林宇辰",
  index: 3,
  otherIndex: 1
};

function screen(page) {
  return page.locator(".screen");
}

function field(page, name) {
  return screen(page).locator(`[data-field="${name}"]`);
}

function route(page, name) {
  return page.locator(`.screen[data-page="${name}"]`).waitFor({ timeout: 5_000 });
}

async function show(page, name, cohort) {
  await page.goto(`${entryUrl}?screen=1${cohort ? `&sample=${cohort}` : ""}#${name}`);
  await route(page, name);
}

async function named(page, role, name, next) {
  await screen(page).getByRole(role, { name, exact: true }).click();
  if (next) await route(page, next);
}

async function openRunningAnalysis(page) {
  await screen(page).getByRole("link", { name: /^查看本课分析/ }).click();
  await route(page, "analysis");
}

async function openObservationRecord(page) {
  await named(page, "link", "界面目录", "menu");
  await named(page, "link", "观察记录", "record");
}

async function text(page, value) {
  const match = screen(page).getByText(value, { exact: false });
  await match.first().waitFor({ timeout: 5_000 });
}

async function archivedText(page, value) {
  const group=screen(page).locator("details[data-archive-group]").filter({
    has:page.locator(".archive-record").filter({hasText:value})
  }).first();
  await group.waitFor({state:"visible"});
  if(!await group.evaluate(node=>node.open))await group.locator("summary").click();
  await group.locator(".archive-record").filter({hasText:value}).first().waitFor({state:"visible"});
}

async function without(page, value, message = `Unexpected text: ${value}`) {
  const whole=screen(page);
  const content=["archive","student"].includes(await whole.getAttribute("data-page"))?await whole.textContent():await whole.innerText();
  assert.ok(!content.includes(value), message);
}

async function showsIndicator(page, selector, label) {
  const indicator = screen(page).locator(selector).first();
  await indicator.waitFor({ state: "visible" });
  assert.ok((await indicator.innerText()).replace(/\s+/g, " ").includes(label),
    `预期显示论文指标 ${label}`);
}

async function action(page, name, value, next) {
  let selector = `[data-action="${name}"]`;
  if (value !== undefined) selector += `[data-value="${value}"]`;
  await screen(page).locator(selector).click();
  if (next) await route(page, next);
}

async function getModel(page, key = demoCohort) {
  return page.evaluate(cohort => JSON.parse(JSON.stringify(demo.cohort(cohort))), key);
}

async function chooseCard(page, index) {
  const button = screen(page).locator(`[data-action="person"][data-value="${index}"]`);
  if (await button.getAttribute("aria-pressed") === "true") return;
  await button.scrollIntoViewIfNeeded();
  const point = await button.evaluate(node => {
    const card = node.getBoundingClientRect();
    // The fan layout overlaps cards. Click the exposed part of the requested card.
    for (let vertical = 0.2; vertical < 0.95; vertical += 0.08) {
      for (let horizontal = 0.2; horizontal < 0.95; horizontal += 0.08) {
        const x = card.left + card.width * horizontal;
        const y = card.top + card.height * vertical;
        if (node.contains(document.elementFromPoint(x, y))) return { x, y };
      }
    }
    return null;
  });
  assert.ok(point, `学生卡片 ${index} 没有可点区域`);
  await page.mouse.click(point.x, point.y);
  assert.equal(await button.getAttribute("aria-pressed"), "true");
}

function matching(data, type, person, value) {
  return data[type].filter(record => record.person === person && Object.values(record).includes(value));
}

function noteNavigationProblem(page, issue, detail, state) {
  const key = JSON.stringify({ page, issue, detail });
  const existing = navigationFindings.get(key);
  if (existing) {
    if (!existing.states.includes(state)) existing.states.push(state);
    return;
  }
  const finding = { page, issue, detail, states: [state] };
  navigationFindings.set(key, finding);
  stats.navigationProblems.push(finding);
}

async function inspectNavigation(page, state) {
  const actual = await screen(page).evaluate(whole => {
    const location = node => {
      if (node.closest(".tabs")) return "底栏";
      if (node.closest(".topbar")) return "顶栏";
      if (node.closest(".utility")) return "工具栏";
      if (node.closest(".foot,.capture-foot")) return "操作区";
      return "正文";
    };
    const label = node => (node.getAttribute("aria-label") || node.innerText || node.title || "")
      .replace(/\s+/g, " ").trim();
    const visible = node => node.getClientRects().length > 0 && getComputedStyle(node).visibility === "visible";
    const anchors = [...whole.querySelectorAll('a[href^="#"]')].filter(visible)
      .map(node => ({ target: node.hash, label: label(node), location: location(node) }));
    const commands = [...whole.querySelectorAll("button[data-action]")].filter(visible)
      .filter(node => ["go", "person", "student"].includes(node.dataset.action)).map(node => ({
        target: node.dataset.action === "go" ? `#${node.dataset.value}` : `${node.dataset.action}:${node.dataset.value}`,
        label: label(node), location: location(node)
      }));
    const all = [...anchors, ...commands];
    const targets = [...new Set(all.map(entry => entry.target))];
    const duplicates = targets.map(target => ({ target, entries: all.filter(entry => entry.target === target) }))
      .filter(group => group.entries.length > 1);
    return { name: whole.dataset.page, duplicates,
      tabs: anchors.filter(entry => entry.location === "底栏").map(({ target, label }) => [target, label]),
      bodyTargets: all.filter(entry => entry.location === "正文"),
      activeTabs: whole.querySelectorAll('.tabs a[aria-current="page"]').length
    };
  });
  stats.navigationChecks++;
  for (const duplicate of actual.duplicates) {
    noteNavigationProblem(actual.name, "重复入口", duplicate, state);
  }
  if (actual.name !== "home") return;
  stats.homeNavigationChecks++;
  if (JSON.stringify(actual.tabs) !== JSON.stringify(homeTabs) || actual.activeTabs !== 1) {
    noteNavigationProblem("home", "首页底栏分工", { tabs: actual.tabs, activeTabs: actual.activeTabs }, state);
  }
  const roots = new Set(homeTabs.map(([target]) => target));
  const bodyShortcuts = actual.bodyTargets.filter(({ target }) => roots.has(target));
  if (bodyShortcuts.length) noteNavigationProblem("home", "首页正文重复主板块入口", bodyShortcuts, state);
}

async function inspectLayout(page, name, width, height) {
  const actual = await page.evaluate(() => {
    const whole = document.querySelector(".screen");
    const main = whole.querySelector(".scroll");
    const footer = whole.querySelector(".foot,.tabs");
    const { left, right, bottom } = whole.getBoundingClientRect();
    const link = [...whole.querySelectorAll('a[href^="#"]')]
      .map(node => node.hash.slice(1).split(/[/?]/)[0])
      .find(id => !Object.hasOwn(routes, id));
    const family = getComputedStyle(document.body).fontFamily;
    const fontOutlier = [...whole.querySelectorAll("*")].find(el =>
      el instanceof HTMLElement && el.getClientRects().length &&
      (el.matches("input,textarea,select") || [...el.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim())) &&
      getComputedStyle(el).fontFamily !== family);
    return {
      left, right, bottom, footerEnd: footer?.getBoundingClientRect().bottom ?? bottom,
      extraWidth: main.scrollWidth - main.clientWidth,
      contentHeight: main.clientHeight, brokenRoute: link,
      fontFamily: family,
      fontOutlier: fontOutlier ? fontOutlier.tagName + "." + fontOutlier.className + " " + getComputedStyle(fontOutlier).fontFamily : null,
      stage: document.querySelector("#stage-path")?.textContent
    };
  });
  assert.ok(actual.left >= -1 && actual.right <= width + 1 && actual.bottom <= height + 1
    && actual.footerEnd <= height + 1 && actual.extraWidth <= 1 && actual.contentHeight > 0
    && actual.brokenRoute === undefined
    && actual.stage?.includes("七年级篮球"),
  `Layout problem at ${name}, 初中, ${width}×${height}: ${JSON.stringify(actual)}`);
  assert.match(actual.fontFamily, /sans-serif$/i);
  assert.equal(actual.fontOutlier, null, `${name} ${width}×${height} 页面文字和控件应使用同一字体`);
  stats.layouts++;
  await inspectNavigation(page, `初中 ${width}×${height}`);
}

async function layouts(page) {
  await show(page, "home");
  const names = await page.evaluate(() => Object.keys(routes));
  assert.ok(names.length >= 35, `Expected all teacher screens, found ${names.length}`);
  stats.pages = names.length;
  for (const [width, height] of viewportSizes) {
    await page.setViewportSize({ width, height });
    for (const name of names) {
      await show(page, name);
      await inspectLayout(page, name, width, height);
    }
  }
}

async function fixedJunior(page) {
  await show(page, "home", "primary");
  await text(page, "七年级");
  await without(page, "四年级");
  assert.equal(await page.locator('[data-action="cohort"]').count(), 0);
  const modeText = await page.locator("#stage-path").innerText().catch(() => "");
  assert.ok(!modeText.includes("小学"));
  stats.workflows.push("固定初中示例，旧学段参数也不会切到小学");
}

async function checkScheduleAndTaskCard(page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(entryUrl + "#home");
  await route(page, "home");
  const whole=screen(page);
  await text(page,"10:10–10:50");
  await text(page,"七年级（1）班 · 篮球");
  await text(page,"今天留意：传完球，学生有没有主动跑到空位接应？");
  assert.equal(await whole.locator(".play-diagram,.coverage-marks,.hero,.card,a[href='#menu']").count(),0);
  assert.equal(await page.getByRole("navigation",{name:"教师端界面目录"}).count(),0);
  assert.equal(await page.locator(".catalog").isVisible(),false);
  assert.equal(await whole.locator(".schedule-inbox").innerText(),"2 份家长和学生记录待看");
  const style=await whole.evaluate(node=>{
    const css=selector=>getComputedStyle(node.querySelector(selector));
    return {time:parseFloat(css(".schedule-time").fontSize),subject:parseFloat(css(".today-lesson h2").fontSize),
      heading:parseFloat(css(".heading h1").fontSize),button:css(".lesson-entry").backgroundColor,radius:parseFloat(css(".lesson-entry").borderTopLeftRadius)};
  });
  assert.ok(style.time>style.subject&&style.subject>style.heading);
  assert.equal(style.button,"rgb(21, 94, 239)");
  assert.ok(style.radius>=14);
  const frame=await page.locator("#phone").boundingBox();
  await named(page,"link","课前准备","setup");
  assert.equal((await page.locator("#phone").boundingBox()).x,frame.x,"展开电脑目录时手机位置稳定");
  await whole.getByText("查看与调整任务卡",{exact:true}).click();
  const canvas = whole.getByRole("img", { name: /三人传接示意/ });
  await canvas.waitFor();
  const courtColors = await canvas.evaluate(el => {
    const rgba = el.getContext("2d").getImageData(0, 0, el.width, el.height).data;
    const opaqueColors = new Set();
    for (let i = 0; i < rgba.length; i += 4) {
      if (rgba[i + 3] === 255) opaqueColors.add(rgba[i] * 65536 + rgba[i + 1] * 256 + rgba[i + 2]);
    }
    return { bluePass: opaqueColors.has(0x155eef), redRun: opaqueColors.has(0xc93430) };
  });
  assert.deepEqual(courtColors, { bluePass: true, redRun: true }, "实绘传球与跑位线使用 KDL 蓝和红");
  const originalGoal=await field(page,"setupGoal").inputValue();
  await field(page,"setupGoal").fill("看学生是否有序轮换");
  assert.equal(await canvas.isVisible(),false);
  await field(page,"setupGoal").fill(originalGoal);
  await canvas.waitFor();
  await field(page,"unit").selectOption({label:"基本动作与安全"});
  assert.equal(await canvas.isVisible(),false);
  await field(page,"unit").selectOption({label:"篮球 · 传球与接应"});
  await canvas.waitFor();
  const radius = selector => page.locator(selector).evaluate(el => parseFloat(getComputedStyle(el).borderTopLeftRadius));
  const catalog = page.locator("#catalog-nav");
  assert.equal(await catalog.locator("details").count(), 4);
  const classes = catalog.locator('details[data-group="班级"]');
  if(await classes.evaluate(el=>el.open))await classes.locator("summary").click();
  assert.equal(await classes.locator('a[href="#live"]').isVisible(), false);
  await classes.locator("summary").click();
  await classes.getByRole("link",{name:"任务卡",exact:true}).click();
  await route(page,"task");
  await canvas.waitFor();
  await classes.getByRole("link", { name: "课堂观察", exact: true }).click();
  await route(page, "live");
  const recordColor = await screen(page).locator(".kdl-hold-voice-surface").evaluate(el => getComputedStyle(el).backgroundColor);
  assert.equal(recordColor, "rgb(201, 52, 48)", "录音键使用 KDL 红");
  assert.ok(await radius(".task-prompt") >= 20, "课中任务卡使用大圆角");
  assert.ok(await radius(".kdl-hold-voice-surface") >= 18, "录音按钮使用大圆角");
  assert.equal(await radius(".kdl-hold-voice-surface"), await radius(".live-capture-row a"), "录音和访谈按钮采用同一圆角");
  assert.equal(await catalog.locator('a[aria-current="page"]').getAttribute("href"), "#live");
  await whole.locator(".task-prompt summary").click();
  await canvas.waitFor();
  await stepBack(page,"task",false);
  await stepBack(page,"setup",false);
  await canvas.waitFor();
  await stepBack(page, "home", false);
  assert.equal(await canvas.count(),0);
  await page.setViewportSize({ width: 390, height: 844 });
  stats.workflows.push("首页课时与班级优先，战术图在匹配的任务卡中绘制，切换与逐级返回正常");
}

async function createLesson(page) {
  await show(page, "home");
  await named(page, "link", "课前准备", "setup");
  await showsIndicator(page, "[data-task-indicator]", "a3-2 战术配合");
  await field(page, "lessonTitle").fill(sample.lesson);
  await field(page, "start").fill("09:05");
  await field(page, "end").fill("09:45");
  await action(page, "saveLesson", undefined, "pick");
  await text(page, sample.lesson);
  await chooseCard(page, sample.index);
  await named(page, "button", "开始观察", "live");
  await text(page, sample.task);
  const state = await getModel(page);
  assert.equal(state.lesson.taskTitle, sample.task);
  assert.equal(state.lesson.task.indicatorId, "a3-2");
  assert.equal(state.lesson.title, sample.lesson);
  assert.equal(state.lesson.start, "09:05");
  assert.equal(state.lesson.end, "09:45");
  assert.equal(state.lesson.status, "active");
  assert.ok(state.lesson.selected.includes(sample.index));
  stats.workflows.push("备课并开课");
}

async function checkScheduleActions(page){
  await show(page,"home");
  const whole=screen(page),pending=whole.locator(".schedule-inbox"),primary=whole.locator(".lesson-entry");
  await pending.click();
  await route(page,"review");
  assert.equal(new URL(page.url()).hash,"#review/pending");
  assert.deepEqual(await whole.locator(".scroll .item").evaluateAll(links=>links.map(link=>link.hash)),["#family","#reflection"]);
  await whole.locator('a[href="#family"]').click();
  await action(page,"approve","family","review");
  assert.equal(new URL(page.url()).hash,"#review/pending");
  assert.equal(await whole.locator(".scroll .item").count(),1);
  await stepBack(page,"home",false);
  assert.equal(await pending.innerText(),"1 份学生记录待看");
  await pending.click();
  await whole.locator('a[href="#reflection"]').click();
  await action(page,"approve","reflection","review");
  await text(page,"都看完了。");
  await stepBack(page,"home",true);
  assert.equal(await pending.count(),0,"已看完的材料无需留出首页栏目");

  await named(page,"link","课前准备","setup");
  await field(page,"start").fill("13:20");
  await field(page,"end").fill("14:00");
  await field(page,"unit").selectOption({label:"基本动作与安全"});
  await whole.getByText("查看与调整任务卡",{exact:true}).click();
  const customGoal="同伴摔倒时，谁会停下来帮忙？";
  await field(page,"setupGoal").fill(customGoal);
  await action(page,"saveLesson",undefined,"pick");
  const id=(await getModel(page)).lesson.id;
  await stepBack(page,"setup",false);
  await stepBack(page,"home",false);
  await text(page,"13:20–14:00");
  await text(page,"七年级（1）班 · 基本动作与安全");
  await text(page,customGoal);
  assert.equal(await primary.innerText(),"课前准备");
  await primary.click();
  await action(page,"saveLesson",undefined,"pick");
  await named(page,"button","开始观察","live");
  const note="16号，主动帮同伴捡球。";
  await speakExample(page,note);
  await show(page,"home");
  assert.equal(await primary.innerText(),"继续观察");
  await primary.click();
  await route(page,"live");
  await text(page,note);
  assert.equal((await getModel(page)).lesson.id,id);
  await show(page,"camera");
  await named(page,"button","模拟拍摄","clip");
  await show(page,"home");
  assert.equal(await pending.innerText(),"1 条动作记录待核对");
  await pending.click();
  await whole.locator(".scroll .item").click();
  await route(page,"clip");
  await action(page,"confirmClip");
  await stepBack(page,"review/pending",false);
  await text(page,"都看完了。");
  await stepBack(page,"home",false);
  await primary.click();
  await action(page,"finishLesson",undefined,"analysis");
  await show(page,"home");
  await page.reload();
  await route(page,"home");
  assert.equal(await primary.innerText(),"看本课记录");
  await primary.click();
  await route(page,"live");
  assert.equal(await whole.getByRole("heading",{level:1}).innerText(),"本课记录");
  assert.equal(await whole.locator("[data-kdl-hold-voice],.capture-extras,[data-action=finishLesson]").count(),0);
  await text(page,note);
  await stepBack(page,"home",false);
  assert.equal((await getModel(page)).lesson.id,id);
  assert.equal(await pending.count(),0);
  stats.workflows.push("课前、课中、课后从同一按钮进入对应课次；待看材料逐份打开，处理后从首页消失");
}

async function createObservation(page) {
  await openObservationRecord(page);
  await field(page, "recordKind").selectOption({ label: "计划观察" });
  await field(page, "status").selectOption({ label: "已观察并做到" });
  await field(page, "opportunity").fill("4");
  await field(page, "observation").fill(sample.observation);
  await field(page, "success").fill("5");
  await action(page, "saveRecord");
  await route(page, "record");
  assert.equal(matching(await getModel(page), "records", sample.index, sample.observation).length, 0);
  await field(page, "success").fill("3");
  await action(page, "saveRecord", undefined, "menu");
  await stepBack(page, "live", false);
  await text(page, sample.observation);
  await inspectNavigation(page, "课堂记录保存后");
  const state = await getModel(page);
  const candidates = matching(state, "records", sample.index, sample.observation);
  assert.equal(candidates.length, 1);
  const observation = candidates[0];
  assert.equal(observation.lessonId, state.lesson.id);
  assert.equal(observation.indicatorId, "a3-2");
  assert.equal(observation.outcome, "done");
  assert.equal(observation.status, "confirmed");
  assert.equal(observation.opportunities, 4);
  assert.equal(observation.successes, 3);
  assert.ok(observation.id);
  stats.workflows.push("界面目录的已有观察记录自动归档，原机会次数经过校验");
  return observation.id;
}

async function assertCoverage(page, expected) {
  const metric = screen(page).locator(".metric").filter({ hasText: /可判断记录|已核对的学生|本课已核对/ }).first();
  await metric.waitFor({ timeout: 5_000 });
  assert.equal(await metric.locator("strong").innerText(), String(expected),
    "班级档案应展示当前课堂的已观察人数");
}

async function inspectObservation(page, id) {
  await openRunningAnalysis(page);
  await screen(page).locator(`a[href="#evidence/${id}"]`).click();
  await route(page, "evidence");
  await text(page, sample.student);
  await text(page, sample.observation);
  await showsIndicator(page, "[data-evidence-indicator]", "a3-2 战术配合");
  assert.equal(await field(page, "indicator").count(), 0, "应显示任务绑定的指标");
  await without(page, "确认并归档");
  await stepBack(page, "analysis", false);
  await stepBack(page, "live", false);
  await show(page, "student");
  await text(page, sample.student);
  await archivedText(page, sample.observation);
  await inspectNavigation(page, "学生档案含自动归档的补记");
  await show(page, "archive");
  await assertCoverage(page, 1);
  await inspectNavigation(page, "班级档案含自动归档的补记");
  stats.workflows.push("课堂补记能立即查看分析、证据、个人时间线和班级覆盖");
}

async function confirmClip(page) {
  await show(page, "assessments");
  await screen(page).locator('a[href="#camera"]').click();
  await route(page, "camera");
  await named(page, "button", "模拟拍摄", "clip");
  await field(page, "clipQuality").selectOption({ label: "可判断" });
  await field(page, "clipResult").fill(sample.clip);
  await action(page, "confirmClip");
  assert.ok(matching(await getModel(page), "clips", sample.index, sample.clip)
    .some(item => item.status === "confirmed"), "核对后的动作值应按学生保存");
  await show(page, "student");
  await archivedText(page, sample.clip);
  stats.workflows.push("动作短片改值并归档");
}

async function publishFeedback(page) {
  await named(page, "link", "给学生反馈", "feedback");
  await field(page, "feedbackText").fill(sample.draft);
  await action(page, "saveFeedback", "draft");
  await show(page, "student");
  await without(page, sample.draft, "草稿不应出现在学生档案");
  await named(page, "link", "给学生反馈", "feedback");
  assert.equal(await field(page, "feedbackText").inputValue(), sample.draft);
  await field(page, "feedbackText").fill(sample.feedback);
  await action(page, "saveFeedback", "publish", "student");
  await archivedText(page, sample.feedback);
  await without(page, sample.draft);
  await named(page, "link", "给学生反馈", "feedback");
  await field(page, "feedbackText").fill(sample.draft);
  await action(page, "saveFeedback", "draft");
  await show(page, "student");
  await archivedText(page, sample.feedback);
  await without(page, sample.draft, "后续草稿不应覆盖已发布反馈");
  stats.workflows.push("反馈草稿与发布分开显示");
}

async function csv(page, reportType) {
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 9_000 }),
    action(page, "export")
  ]);
  assert.equal(await download.failure(), null);
  assert.ok(download.suggestedFilename().includes(reportType));
  return readFile(await download.path(), "utf8");
}

async function reportAndIsolation(page) {
  await action(page, "reportType", "个人报告", "report");
  await inspectNavigation(page, "个人报告含新记录和已发布反馈");
  const individual = await csv(page, "个人报告");
  for (const item of [sample.student, sample.task, sample.observation, sample.clip, sample.feedback]) {
    assert.ok(individual.includes(item), `个人报告 CSV 缺少 ${item}`);
  }
  assert.ok(!individual.includes(sample.draft), "报告不应包含草稿");
  await action(page, "reportTypeHere", "班级报告");
  const classroom = await csv(page, "班级报告");
  for (const item of [sample.lesson, sample.task, sample.student, sample.observation]) {
    assert.ok(classroom.includes(item), `班级报告 CSV 缺少 ${item}`);
  }
  stats.workflows.push("个人和班级 CSV 包含操作产生的数据");
  await show(page, "roster");
  await action(page, "student", sample.otherIndex, "student");
  await text(page, sample.otherStudent);
  await without(page, sample.observation);
  await without(page, sample.feedback);
  await show(page, "roster");
  await action(page, "student", sample.index, "student");
  await archivedText(page, sample.observation);
  await archivedText(page, sample.feedback);
  stats.workflows.push("班内学生记录和反馈隔离");
  await page.reload();
  await route(page, "student");
  // Fresh loads may default to the seeded student. Select the same student from the roster again.
  if (!(await screen(page).innerText()).includes(sample.observation)) {
    await show(page, "roster");
    await action(page, "student", sample.index, "student");
  }
  await archivedText(page, sample.observation);
  await archivedText(page, sample.feedback);
  await archivedText(page, sample.clip);
  assert.equal((await getModel(page)).lesson.title, sample.lesson);
  stats.workflows.push("同一地址刷新后仍能查看课堂、动作和反馈");
}

async function finishAndBeginAnotherLesson(page) {
  const priorLesson = (await getModel(page)).lesson;
  await show(page, "live");
  await action(page, "finishLesson", undefined, "analysis");
  assert.equal(await page.getByRole("dialog").count(), 0);
  assert.equal((await getModel(page)).lesson.status, "done");
  await inspectNavigation(page, "课后分析含已结束课堂");
  await show(page, "setup");
  await field(page, "lessonTitle").fill("验证课：下周再次练习");
  await action(page, "saveLesson", undefined, "pick");
  await chooseCard(page, sample.index);
  await named(page, "button", "开始观察", "live");
  assert.notEqual((await getModel(page)).lesson.id, priorLesson.id);
  await without(page, sample.observation, "新课课堂现场不应列出旧课已归档观察");
  await show(page, "archive");
  await assertCoverage(page, 0);
  await show(page, "roster");
  await action(page, "student", sample.index, "student");
  await archivedText(page, sample.observation);
  await archivedText(page, sample.feedback);
  stats.workflows.push("结束课堂并开始新课，班级覆盖重新计算，学生历史留存");
}

async function workflows(page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await fixedJunior(page);
  await createLesson(page);
  await inspectObservation(page, await createObservation(page));
  await confirmClip(page);
  await publishFeedback(page);
  await reportAndIsolation(page);
  await finishAndBeginAnotherLesson(page);
}

async function holdVoice(page) {
  const control = screen(page).locator("[data-kdl-hold-voice]");
  await control.scrollIntoViewIfNeeded();
  const bounds = await control.boundingBox();
  assert.ok(bounds, "课堂上应能直接按住说话");
  const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  const obstruction = await control.evaluate((node, { x, y }) => {
    const hit = document.elementFromPoint(x, y);
    return node.contains(hit) ? null : hit?.className ?? "超出屏幕";
  }, center);
  assert.equal(obstruction, null, "操作提示不能挡住下一次按住说话");
  await page.mouse.move(center.x, center.y);
  await page.mouse.down();
  assert.equal(await control.getAttribute("data-hold-state"), "holding", "按住过程中控件应进入录音状态");
  await page.waitForTimeout(430);
  await page.mouse.up();
  await route(page, "live");
}

async function speakExample(page, note) {
  const input = screen(page).locator("[data-spoken-transcript]");
  if (!(await input.isVisible())) {
    await screen(page).getByText("其他采集", { exact: true }).click();
  }
  await input.fill(note);
  await holdVoice(page);
}

async function checkVoiceAndInterview(page) {
  await createLesson(page);
  const { lesson } = await getModel(page);
  const guide = screen(page).locator(".live-guide");
  await guide.waitFor({ state: "visible" });
  await without(page, "a3-2 战术配合", "收起任务提示时应优先显示具体课堂动作");
  await guide.getByText("传球后及时移动，给队友一个接应点", { exact: true }).waitFor();
  await guide.locator("summary").click();
  await guide.getByText("判定", { exact: true }).waitFor({ state: "visible" });
  await showsIndicator(page, "[data-task-indicator]", "a3-2 战术配合");

  const notes = [
    "8号，本组有 5 次可判断机会，3 次做到，其中 2 次独立、1 次提示后做到。",
    "8号，传球后听到提醒，移动到了边线的空位。"
  ];
  const getRecord = async id => (await getModel(page)).records.find(record => record.id === id);
  const savedRecords = [];
  for (const [index, note] of notes.entries()) {
    const before = (await getModel(page)).records.length;
    await speakExample(page, note);
    const data = await getModel(page);
    assert.equal(data.records.length, before + 1, "一次按住说话只应新增一条短录音");
    const matches = matching(data, "records", sample.index, note);
    assert.equal(matches.length, 1, `短录音原话与学生归属应匹配：${JSON.stringify(data.records.map(({ person, note }) => ({ person, note })))}`);
    await text(page, note);
    const [record] = matches;
    assert.equal(record.captureKind, "short-audio");
    assert.ok(record.durationMs >= 300);
    assert.equal(record.source, "短录音 · 示例转写");
    assert.equal(record.originalNote, note);
    assert.equal(record.lessonId, lesson.id);
    assert.equal(record.lessonTitle, sample.lesson);
    assert.equal(record.taskTitle, sample.task);
    assert.equal(record.taskGoal, lesson.task.goal);
    assert.equal(record.taskCriterion, lesson.task.criterion);
    assert.equal(record.indicatorId, "a3-2");
    assert.equal(record.status, "confirmed", "保存短录音应立即完成分析");
    assert.equal(record.opportunities, index === 0 ? 5 : null);
    assert.equal(record.successes, index === 0 ? 3 : null);
    assert.equal(record.mode, index === 0 ? "planned" : "typical");
    savedRecords.push(record);
  }
  assert.equal(await guide.locator("details").getAttribute("open"), "", "保存短录音应保留展开的任务提示");
  const [counted, narrative] = savedRecords;
  const evidenceLink = id => screen(page).locator(`a[href="#evidence/${id}"]`);
  const assertNoConfirmation = async () => {
    await without(page, "生成归纳草稿");
    await without(page, "更新归纳草稿");
    await without(page, "确认并归档");
    assert.equal(await screen(page).locator("[data-apply-counts]").count(), 0);
  };

  await openRunningAnalysis(page);
  assert.equal((await getModel(page)).lesson.status, "active");
  await assertNoConfirmation();
  await evidenceLink(narrative.id).waitFor({ state: "visible" });
  assert.match(await evidenceLink(counted.id).innerText(), /3\s*\/\s*5|5 次机会.*3 次做到/);
  await stepBack(page, "live", false);

  const beforeInterview = await getModel(page);
  await named(page, "link", "访谈", "interview");
  await named(page, "button", "开始访谈");
  await text(page, "录音中");
  await named(page, "button", "结束访谈", "live");
  await text(page, "课堂访谈");
  const afterInterview = await getModel(page);
  assert.equal(afterInterview.interviews.length, beforeInterview.interviews.length + 1);
  assert.equal(afterInterview.records.length, beforeInterview.records.length);
  const interview = afterInterview.interviews.find(item => item.lessonId === lesson.id && item.person === sample.index);
  assert.ok(interview, "学生访谈应独立存到当前课次和学生");
  const logTargets = await screen(page).locator(".lesson-log .log-line a[href]").evaluateAll(
    links => links.map(link => link.hash)
  );
  assert.deepEqual(logTargets, ["#interview/" + interview.id, "#evidence/" + narrative.id, "#evidence/" + counted.id],
    "新的访谈与短录音按时间合并，逐条回到各自原始记录");
  assert.equal(interview.source, "访谈演示 · 学生自述");
  assert.equal(interview.indicatorId, "a3-2");
  assert.deepEqual(interview.interviewSegments.map(segment => segment.role), ["teacher", "student"]);
  assert.equal(interview.interviewSegments[1].person, sample.index);
  assert.equal(interview.originalNote, interview.interviewSegments[1].text);

  await action(page, "finishLesson", undefined, "analysis");
  assert.equal(await page.getByRole("dialog").count(), 0, "结束课堂应一次到达本课小结");
  assert.equal((await getModel(page)).lesson.status, "done");
  await assertNoConfirmation();
  await text(page, "2 条观察 · 1 段访谈");
  await text(page, "学生自述");
  await text(page, interview.note);

  await evidenceLink(narrative.id).click();
  await route(page, "evidence");
  await text(page, narrative.originalNote);
  await assertNoConfirmation();
  assert.equal((await getRecord(narrative.id)).opportunities, null);
  assert.equal((await getRecord(narrative.id)).successes, null);
  await stepBack(page, "analysis", false);

  await evidenceLink(counted.id).click();
  await route(page, "evidence");
  await showsIndicator(page, "[data-evidence-indicator]", "a3-2 战术配合");
  await assertNoConfirmation();
  const updatedNote = "8号，本组有 6 次可判断机会，4 次做到，其中 3 次独立、1 次提示后做到。";
  for (const [correction, opportunities, successes] of [
    ["8号，这一组没有看全，次数不确定。", null, null],
    ["8号，这组有 5 次机会，目标是 3 次做到。", null, null],
    [updatedNote, 6, 4]
  ]) {
    await named(page, "link", "修订文字", "record");
    await field(page, "observation").fill(correction);
    await action(page, "saveRecord", undefined, "evidence");
    await text(page, correction);
    const revised = await getRecord(counted.id);
    assert.equal(revised.status, "confirmed");
    assert.equal(revised.opportunities, opportunities);
    assert.equal(revised.successes, successes);
    assert.equal(revised.originalNote, counted.originalNote);
    assert.equal(revised.source, counted.source);
    assert.equal(revised.person, sample.index);
    assert.equal(revised.lessonId, lesson.id);
    assert.equal(revised.focusIndicatorId, "a3-2");
    assert.equal(revised.indicatorId, opportunities===null?null:"a3-2");
  }
  await stepBack(page, "analysis", false);
  assert.match(await evidenceLink(counted.id).innerText(), /4\s*\/\s*6|6 次机会.*4 次做到/);

  const beforeRefresh = await getModel(page);
  assert.equal(beforeRefresh.records.length, afterInterview.records.length);
  assert.deepEqual(beforeRefresh.interviews, afterInterview.interviews);
  await page.reload();
  await route(page, "analysis");
  await text(page, "2 条观察 · 1 段访谈");
  assert.deepEqual(await getModel(page), beforeRefresh, "刷新应保留自动分析、修订后的次数和学生访谈");
  await show(page, "archive");
  await assertCoverage(page, 1);
  await archivedText(page, updatedNote);
  await without(page, interview.note, "访谈学生自述不进入班级教师观察记录");
  stats.workflows.push("长按保存即分析、访谈独立汇总、结束一键出结果、可修订重算、刷新留存");
}

async function checkSpokenAttribution(page) {
  await createLesson(page);
  const roster = screen(page).locator('[aria-label="观察对象"]');
  const tags = roster.locator("[data-observation-person][data-student-number]");
  async function inspectTags(expected) {
    const items = await tags.evaluateAll(nodes => nodes.map(node => ({
      number: node.dataset.studentNumber, label: node.textContent.trim(),
      interactive: node.localName !== "span" || node.hasAttribute("tabindex") ||
        Boolean(node.closest("a,button,[role=button],[data-action],[aria-pressed]"))
    })));
    assert.deepEqual(items.map(item => item.number).sort(), expected.map(String).sort());
    for (const item of items) {
      assert.equal(item.interactive, false);
      assert.ok(item.label.includes(item.number), "标签展示可口述的学生编号");
    }
    return items;
  }
  const initial = await inspectTags([8, 16]);
  assert.match(initial.find(item => item.number === "8").label, /许一诺/);
  assert.match(initial.find(item => item.number === "16").label, /方予禾/);
  await without(page, "补记");
  const finish = screen(page).locator('header [data-action="finishLesson"]');
  assert.equal(await finish.count(), 1, "结束课堂迁移到顶部工具区");
  assert.equal(await screen(page).locator('[data-action="finishLesson"]').count(), 1);
  assert.ok(await finish.evaluate(node => {
    const button = node.getBoundingClientRect();
    const header = node.closest("header").getBoundingClientRect();
    return button.left + button.width / 2 > header.left + header.width / 2;
  }), "结束课堂位于顶栏右边");
  assert.equal(await screen(page).locator('a[href="#record"]').count(), 0);

  await holdVoice(page);
  await holdVoice(page);
  const defaults = (await getModel(page)).records;
  assert.equal(defaults.length, 2);
  assert.deepEqual(defaults.map(record => String(record.spokenNumber)).sort(), ["16", "8"]);
  assert.deepEqual(defaults.map(record => record.person).sort(), [2, 3]);

  const examples = [
    ["8号，本组有 5 次可判断机会，3 次做到。", sample.index, 8, "matched"],
    ["十六号，本组有 4 次可判断机会，2 次做到。", 2, 16, "matched"],
    ["六号，本组有 3 次可判断机会，1 次做到。", sample.otherIndex, 6, "matched"],
    ["这一组有 7 次可判断机会，6 次做到。", null, null, "missing"],
    ["8号和16号，本组有 6 次可判断机会，5 次做到。", null, null, "ambiguous"],
    ["99号，本组有 5 次可判断机会，4 次做到。", null, 99, "unknown"],
    ["11月16号，2号球场，本组有 4 次可判断机会，3 次做到。", null, null, "missing"]
  ];
  for (const [note, person, number, status] of examples) {
    await speakExample(page, note);
    const record = (await getModel(page)).records.at(-1);
    await text(page, note);
    assert.equal(record.originalNote, note);
    assert.equal(record.person, person, "按口述编号归属，无法唯一确定时保留未归属");
    assert.equal(record.spokenStudentStatus, status);
    assert.equal(record.spokenNumber, number);
  }
  await inspectTags([6, 8, 16]);
  await openRunningAnalysis(page);
  await text(page, "未归属");
  for (const [note] of examples.slice(3)) await text(page, note);
  await show(page, "archive");
  await assertCoverage(page, 3);
  const [missingNote] = examples[3];
  const missing = (await getModel(page)).records.find(record => record.originalNote === missingNote);
  await show(page, "analysis");
  await screen(page).locator(`a[href="#evidence/${missing.id}"]`).click();
  await route(page, "evidence");
  await named(page, "link", "修订文字", "record");
  await field(page, "observation").fill("6号，本组有 7 次可判断机会，6 次做到。");
  await action(page, "saveRecord", undefined, "evidence");
  await text(page, sample.otherStudent);
  const repaired = (await getModel(page)).records.find(record => record.id === missing.id);
  assert.equal(repaired.person, sample.otherIndex);
  assert.equal(repaired.originalNote, missingNote);
  assert.equal(repaired.opportunities, 7);
  assert.equal(repaired.successes, 6);
  const updated = await getModel(page);
  await page.reload();
  await route(page, "evidence");
  assert.deepEqual(await getModel(page), updated);
  stats.workflows.push("只读编号、按全班号码归属、无法识别原话单独保留、修订可重归属");
}

async function checkIndicatorCatalogue(page) {
  await show(page, "library");
  const codes = new Set();
  for (const [category, prefix, count] of [
    ["体育学习", "a", 20], ["体育锻炼", "b", 10], ["体育竞赛", "c", 15]
  ]) {
    await named(page, "button", category);
    const entries = await screen(page).locator("[data-indicator-group] a[data-indicator-id]").evaluateAll(links =>
      links.map(link => ({ id: link.dataset.indicatorId, href: link.hash, label: link.textContent.trim() })));
    assert.equal(entries.length, count, `${category}应呈现教师可观察条目`);
    for (const { id, href, label } of entries) {
      assert.match(id, new RegExp(`^${prefix}\\d+-\\d+$`));
      assert.equal(href, `#task/${id}`);
      assert.ok(label.includes(id), `指标卡应保留论文代码 ${id}`);
      assert.ok(!codes.has(id), `重复论文指标 ${id}`);
      codes.add(id);
    }
  }
  assert.equal(codes.size, 45);
  for (const id of ["b1-3", "b3-2", "b3-4", "b4-2"]) {
    assert.ok(!codes.has(id), `${id}不作为首轮教师直接观察项`);
  }

  const indicatorLink = 'a[data-indicator-id="c2-2"]';
  const group = screen(page).locator("details[data-indicator-group]").filter({ has: page.locator(indicatorLink) });
  const link = group.locator(indicatorLink);
  if (await group.getAttribute("open") === null) {
    assert.equal(await link.isVisible(), false, "未展开的小类应收起指标列表");
    await group.locator("summary").click();
  }
  assert.match(await link.innerText(), /规范判罚/);
  await link.click();
  await route(page, "task");
  await showsIndicator(page, "[data-task-indicator]", "c2-2 规范判罚");
  await field(page, "criterion").fill("对照已讲规则，判罚正确且手势清楚，记为一次做到。");
  await named(page, "button", "用于本课", "setup");
  await showsIndicator(page, "[data-task-indicator]", "c2-2 规范判罚");
  await field(page, "lessonTitle").fill("验证课：轮值裁判");
  await action(page, "saveLesson", undefined, "pick");
  await named(page, "button", "开始观察", "live");
  const guide = screen(page).locator(".live-guide");
  await guide.locator("summary").click();
  await showsIndicator(page, "[data-task-indicator]", "c2-2 规范判罚");
  await holdVoice(page);
  await named(page, "link", "访谈", "interview");
  await named(page, "button", "开始访谈");
  await named(page, "button", "结束访谈", "live");

  const data = await getModel(page);
  assert.equal(data.lesson.task.indicatorId, "c2-2");
  assert.equal(data.records.length, 1);
  assert.equal(data.records[0].indicatorId, "c2-2");
  assert.equal(data.records[0].lessonId, data.lesson.id);
  assert.equal(data.records[0].person, 2, "默认示例口述 16 号时归到方予禾");
  assert.equal(data.records[0].mode, "typical");
  assert.equal(data.records[0].opportunities, null, "定性示例应保留原话，不能补出次数");
  assert.equal(data.interviews.length, 1);
  assert.equal(data.interviews[0].indicatorId, "c2-2");
  assert.equal(data.interviews[0].lessonId, data.lesson.id);
  await page.reload();
  await route(page, "live");
  assert.deepEqual(await getModel(page), data, "刷新应保存新指标、观察原话及访谈关联");
  await show(page, "home");
  assert.equal(await screen(page).locator(".play-diagram").count(), 0, "轮值裁判课不应显示传接球示意图");
  await text(page,data.lesson.task.goal);
  await show(page,"task");
  assert.equal(await screen(page).locator(".play-diagram").count(),0,"裁判任务卡不给传球跑位图");
  await show(page,"archive");
  await assertCoverage(page,0);
  stats.workflows.push("查阅45项教师观察指标并以规范判罚开始课堂，语音和访谈继承指标代码");
}

async function checkSingleSuccessGroup(page) {
  await createLesson(page);
  await openObservationRecord(page);
  await field(page, "recordKind").selectOption({ label: "计划观察" });
  await field(page, "status").selectOption({ label: "已观察并做到" });
  await field(page, "opportunity").fill("5");
  await field(page, "success").fill("1");
  await field(page, "observation").fill("这一组有五次机会，观察到一次跑位接应。");
  await action(page, "saveRecord", undefined, "menu");
  await stepBack(page, "live", false);
  const [record] = (await getModel(page)).records;
  assert.equal(record.opportunities, 5);
  assert.equal(record.successes, 1);
  assert.equal(record.status, "confirmed");
  await show(page, "archive");
  await assertCoverage(page, 1);
  await text(page, "至少一次做到");
  await archivedText(page, "1 / 5");
  await without(page, "本次做到：5 次可判断机会中至少做到 3 次");
  await without(page, "分组达标");
  stats.workflows.push("1/5 保持有效观察和原计数，班级档案只表述至少一次做到");
}

async function checkFoldedArchives(page){
  const groups=()=>screen(page).locator("details[data-archive-group]");
  const group=id=>screen(page).locator('details[data-archive-group="'+id+'"]');
  const row=(id,recordId)=>group(id).locator('[data-record-id="'+recordId+'"]');
  const open=async id=>{
    if(!await group(id).evaluate(node=>node.open))await group(id).locator("summary").click();
  };
  const opened=()=>groups().evaluateAll(nodes=>nodes.filter(node=>node.open).map(node=>node.dataset.archiveGroup));
  await show(page,"archive");
  assert.deepEqual(await opened(),[]);
  assert.deepEqual(await groups().evaluateAll(nodes=>nodes.map(node=>node.dataset.archiveGroup)),["a3-2","a2-4","a2-5"]);
  await open("a2-4");
  assert.ok(await row("a2-4","sample-help").isVisible());
  await row("a2-4","sample-help").click();
  await route(page,"evidence");
  await text(page,"主动帮同伴调整手型");
  await showsIndicator(page,"[data-evidence-indicator]","a2-4 同伴互助");
  await stepBack(page,"archive",false);
  assert.deepEqual(await opened(),["a2-4"]);
  await open("a2-5");
  assert.deepEqual(await opened(),["a2-5"]);
  await action(page,"archiveFocus","本学期");
  assert.deepEqual(await opened(),[]);

  await createLesson(page);
  const notes=["8号，本组有5次接应机会，3次做到。",
    "8号，主动帮同伴调整手型，又提醒队友保持安全间距。",
    "6号，练习前检查了器材，本组有4次可判断机会，3次做到。",
    "8号，这次表现不错。"];
  for(const note of notes)await speakExample(page,note);
  const data=await getModel(page);
  const [focus,mixed,outside,vague]=data.records;
  assert.equal(data.records.length,4);
  assert.deepEqual(data.records.map(x=>x.focusIndicatorId),Array(4).fill("a3-2"));
  assert.deepEqual(data.records.map(x=>x.indicatorIds),[["a3-2"],["a2-4","a2-5"],["a2-5"],[]]);
  assert.deepEqual(data.records.map(x=>x.countIndicatorId),["a3-2",null,"a2-5",null]);
  assert.equal(outside.successes,3);
  await openRunningAnalysis(page);
  assert.equal(await screen(page).locator('a[href="#evidence/'+mixed.id+'"]').count(),1);
  assert.match(await screen(page).locator('a[href="#evidence/'+mixed.id+'"]').innerText(),/同伴互助.*安全自护/);
  await show(page,"archive");
  await action(page,"archiveFocus","本单元");
  await assertCoverage(page,1);
  assert.deepEqual(await opened(),[]);
  assert.match(await screen(page).locator(".archive-heading").innerText(),/4 条记录/);
  for(const [id,record] of [["a3-2",focus],["a2-4",mixed],["a2-5",mixed],["a2-5",outside],["unclassified",vague]]){
    await open(id);
    assert.ok(await row(id,record.id).isVisible());
  }
  const safetyIds=await group("a2-5").locator(".archive-record").evaluateAll(nodes=>nodes.map(node=>node.dataset.recordId));
  assert.ok(safetyIds.indexOf(outside.id)<safetyIds.indexOf(mixed.id),"组内最新观察在前");
  await action(page,"archiveFocus","本学期");
  await open("a2-4");
  await row("a2-4",mixed.id).click();
  await route(page,"evidence");
  await showsIndicator(page,"[data-evidence-indicator]","a2-5 安全自护");
  await stepBack(page,"archive",true);
  assert.deepEqual(await opened(),["a2-4"]);
  assert.equal(await screen(page).locator('[data-value="本学期"]').getAttribute("aria-pressed"),"true");
  await row("a2-4",mixed.id).click();
  await route(page,"evidence");
  await named(page,"link","修订文字","record");
  const corrected="8号，练习结束后把篮球放回器材筐。";
  await field(page,"observation").fill(corrected);
  await action(page,"saveRecord",undefined,"evidence");
  await showsIndicator(page,"[data-evidence-indicator]","a2-3 器材运用");
  await stepBack(page,"archive",false);
  assert.equal(await row("a2-4",mixed.id).count(),0);
  assert.equal(await row("a2-5",mixed.id).count(),0);
  await open("a2-3");
  assert.match(await row("a2-3",mixed.id).innerText(),/把篮球放回器材筐/);
  const revised=await getModel(page);
  assert.equal(revised.records.length,4);
  assert.equal(revised.records.find(x=>x.id===mixed.id).originalNote,notes[1]);
  await show(page,"roster");
  await action(page,"student",sample.index,"student");
  assert.deepEqual(await opened(),[]);
  await archivedText(page,corrected);
  assert.equal(await screen(page).locator('[data-record-id="'+outside.id+'"]').count(),0);
  await stepBack(page,"roster",false);
  await action(page,"student",sample.otherIndex,"student");
  assert.deepEqual(await opened(),[]);
  await archivedText(page,notes[2]);
  assert.equal(await screen(page).locator('[data-record-id="'+mixed.id+'"]').count(),0);
  stats.workflows.push("班级、个人档案按指标折叠，原话返回保留分组；跨指标记录只计一次，修订后迁组，计数按本课重点与学生隔离");

  await show(page,"match");
  const matchNote="教学赛中，传出球后跑位接应。";
  await field(page,"roleNote").fill(matchNote);
  await action(page,"saveRole",undefined,"live");
  const [match]=(await getModel(page)).roles;
  assert.deepEqual(match.indicatorIds,["c1-3"]);
  await openRunningAnalysis(page);
  await screen(page).locator('a[href="#match/'+match.id+'"]').click();
  await route(page,"match");
  await showsIndicator(page,"[data-evidence-indicator]","c1-3 团队配合");
  assert.equal(await screen(page).locator('[data-action="saveRole"]').count(),0);
  await stepBack(page,"analysis",false);
  await show(page,"archive");
  await archivedText(page,matchNote);
  await row("c1-3",match.id).click();
  await route(page,"match");
  await text(page,matchNote);
  await stepBack(page,"archive",false);
  assert.deepEqual(await opened(),["c1-3"]);
  await show(page,"report");
  await action(page,"reportTypeHere","班级报告");
  const report=await csv(page,"班级报告");
  assert.ok(report.includes("a2-3 器材运用")&&report.includes("c1-3 团队配合"));
  assert.equal(report.split(corrected).length-1,1);
  await show(page,"live");
  await action(page,"finishLesson",undefined,"analysis");
  await show(page,"setup");
  await field(page,"unit").selectOption({label:"基本动作与安全"});
  await field(page,"lessonTitle").fill("安全距离练习");
  await action(page,"saveLesson",undefined,"pick");
  await named(page,"button","开始观察","live");
  const nextNote="8号，练习前检查了器材。";
  await speakExample(page,nextNote);
  await show(page,"archive");
  await action(page,"archiveFocus","本单元");
  await archivedText(page,nextNote);
  await without(page,corrected);
  await without(page,matchNote);
  await action(page,"archiveFocus","本学期");
  await archivedText(page,corrected);
  await archivedText(page,matchNote);
  assert.equal(await row("a2-5",(await getModel(page)).records.at(-1).id).count(),1);
  stats.workflows.push("比赛中的接应归入竞赛指标；单元筛选和学期档案保留各课记录，CSV每条事实导出一次");
}

async function checkExistingObservationMigration(page) {
  await show(page, "analysis");
  const lesson = { id: "legacy-lesson", title: "已有篮球课堂", taskTitle: sample.task, selected: [sample.index], status: "done" };
  const base = {
    lessonId: lesson.id, lessonTitle: lesson.title, taskTitle: sample.task, indicatorId: "a3-2",
    person: sample.index, createdAt: "2026-11-17T01:12:00.000Z"
  };
  const oldVoice = {
    ...base, id: "legacy-voice", mode: "typical", status: "pending", captureKind: "short-audio",
    note: "本组有 5 次可判断机会，3 次做到。", originalNote: "转写后曾修改",
    opportunities: null, successes: null,
    analysisCandidate: { evidence: "旧草稿", opportunities: 9, successes: 8 }
  };
  const oldManual = {
    ...base, id: "legacy-manual", mode: "planned", status: "pending", note: "旧手工录入",
    opportunities: 4, successes: 2, outcome: "done", support: "独立完成"
  };
  const oldConfirmed = {
    ...base, id: "legacy-confirmed", mode: "typical", status: "confirmed", captureKind: "short-audio",
    note: "有 5 次机会，3 次做到。", originalNote: "有 5 次机会，3 次做到。",
    opportunities: null, successes: null
  };
  const oldClip = { ...base, id: "legacy-clip", status: "pending", candidate: "3 / 5" };
  await page.evaluate(({ lesson, records, oldClip }) => {
    localStorage.setItem("kdl-sports-growth-teacher-demo-v1", JSON.stringify({
      junior: { lesson, records, clips: [oldClip], reviewed: ["legacy-confirmed"] }
    }));
  }, { lesson, records: [oldVoice, oldManual, oldConfirmed], oldClip });
  await page.reload();
  await route(page, "analysis");
  const current = await getModel(page);
  const [voice, manual, confirmed] = current.records;
  assert.equal(voice.id, oldVoice.id);
  assert.equal(voice.person, oldVoice.person, "旧录音保留已有学生归属");
  assert.equal(voice.originalNote, oldVoice.originalNote);
  assert.equal(voice.status, "confirmed");
  assert.equal(voice.opportunities, 5);
  assert.equal(voice.successes, 3);
  assert.equal(voice.analysisCandidate, undefined);
  assert.deepEqual(manual, { ...oldManual, status: "confirmed" });
  assert.deepEqual(confirmed, oldConfirmed);
  assert.deepEqual(current.clips, [oldClip]);
  assert.deepEqual(current.reviewed, [oldConfirmed.id]);
  assert.match(await screen(page).locator('a[href="#evidence/legacy-voice"]').innerText(), /3\s*\/\s*5/);
  await page.reload();
  await route(page, "analysis");
  assert.deepEqual(await getModel(page), current, "处理旧记录不重复改写归档或生成第二条记录");
  stats.workflows.push("已有待整理观察自动纳入，保留原话、已确认记录和动作短片的核对状态");
}

async function stepBack(page, next, native) {
  if (native) {
    await page.goBack();
  } else {
    const link = screen(page).locator("a[data-nav-back]");
    assert.equal(await link.getAttribute("href"), `#${next}`, "顶栏返回应指向真实来路");
    await link.click();
  }
  await route(page, next.split("/")[0]);
  assert.equal(new URL(page.url()).hash,"#"+next);
}

async function savePointByPoint(page, note, native) {
  await openObservationRecord(page);
  await named(page, "button", "逐次点选");
  await named(page, "button", "独立做到");
  await named(page, "button", "提示后做到");
  await named(page, "button", "尚未做到");
  await named(page, "button", "撤销上一次");
  await field(page, "observation").fill(note);
  await action(page, "saveRecord", undefined, "menu");
  await stepBack(page, "live", native);
  await text(page, note);
  const records = matching(await getModel(page), "records", sample.index, note);
  assert.equal(records.length, 1);
  assert.equal(records[0].opportunities, 2, "撤销应去掉最后一次机会");
  assert.equal(records[0].successes, 2);
}

async function checkHistoryJourney(page, native) {
  await show(page, "home");
  await named(page, "link", "课前准备", "setup");
  await field(page, "lessonTitle").fill(sample.lesson);
  await field(page, "start").fill("09:05");
  await field(page, "end").fill("09:45");
  await inspectNavigation(page, "课前准备填写中");
  await named(page, "button", "保存课堂并选学生", "pick");
  await text(page, sample.lesson);
  await chooseCard(page, sample.index);
  await named(page, "button", "开始观察", "live");
  await openObservationRecord(page);
  await stepBack(page, "menu", native);
  await stepBack(page, "live", native);
  const note = native ? "浏览器后退测试的篮球逐次记录。" : "页面返回测试的篮球逐次记录。";
  await savePointByPoint(page, note, native);
  // Returning from the directory restores the already-open classroom.
  await stepBack(page, "pick", native);
  assert.equal(await screen(page).locator(`[data-action="person"][data-value="${sample.index}"]`).getAttribute("aria-pressed"), "true");
  await stepBack(page, "setup", native);
  assert.equal(await field(page, "lessonTitle").inputValue(), sample.lesson);
  assert.equal(await field(page, "start").inputValue(), "09:05");
  assert.equal(await field(page, "end").inputValue(), "09:45");
  await stepBack(page, "home", native);
  await inspectNavigation(page, "从课堂链回到工作台");
  await named(page, "link", "继续观察", "live");
  await text(page, sample.lesson);
  await text(page, note);
  assert.equal((await getModel(page)).lesson.status, "active");
  assert.equal(await screen(page).getAttribute("data-teacher-transition"), null, "减少动态时不应播放页面动效");
  stats.historyJourneys.push(native ? "Chrome 后退逐级恢复并继续课堂" : "顶栏返回逐级恢复并继续课堂");
}

async function assertTransition(page, kind, property, label) {
  const target = page.locator(`.screen[data-teacher-transition="${kind}"]`);
  await target.waitFor({ state: "attached", timeout: 2_000 });
  const keyframes = await target.evaluate(node => node.getAnimations().flatMap(animation =>
    animation.effect?.getKeyframes() || []));
  assert.ok(keyframes.some(frame => property in frame), `${label} 应播放实际关键帧`);
  stats.motions.push(label);
}

async function checkMotions(page) {
  await show(page, "home");
  const tabBounds = await screen(page).locator(".tabs").boundingBox();
  const assertTabEntrance = async () => {
    const target = page.locator('.screen[data-teacher-transition="stagger"]');
    await target.waitFor({ state: "attached", timeout: 2_000 });
    const motion = await target.evaluate(node => ({
      page: node.getAnimations().length,
      tabs: node.querySelector(".tabs").getAnimations({ subtree: true }).length,
      stages: node.getAnimations({ subtree: true }).map(({ effect }) => ({
        delay: effect.getTiming().delay,
        frames: effect.getKeyframes().map(frame => frame.transform)
      }))
    }));
    assert.equal(motion.page, 0, "底栏切换时整页不横移");
    assert.equal(motion.tabs, 0, "底栏保持静止");
    assert.deepEqual(await screen(page).locator(".tabs").boundingBox(), tabBounds);
    assert.ok(new Set(motion.stages.map(stage => stage.delay)).size >= 2);
    assert.ok(motion.stages.every(stage => stage.frames.every(frame => frame?.startsWith("translateY("))));
  };
  for (const [label, next] of [["班级", "classes"], ["测评", "assessments"], ["档案", "archive"], ["工作台", "home"]]) {
    await named(page, "link", label, next);
    await assertTabEntrance();
  }
  await page.goBack();
  await assertTabEntrance();
  await page.goForward();
  await assertTabEntrance();
  stats.motions.push("四个底栏切换与浏览器前后退均使用依次入场，底栏固定");
  await named(page, "link", "课前准备", "setup");
  await assertTransition(page, "left", "transform", "进入课前准备向左进场");
  await named(page, "button", "保存课堂并选学生", "pick");
  await named(page, "button", "开始观察", "live");
  await assertTransition(page, "expand", "clipPath", "GO 从中间展开进入课堂");
  await openRunningAnalysis(page);
  await assertTransition(page, "left", "transform", "课中查看分析向左进场");
  assert.equal((await getModel(page)).lesson.status, "active");
  await stepBack(page, "live", false);
  await stepBack(page, "pick", false);
  await assertTransition(page, "right", "transform", "顶栏返回向右退出");
}

async function newPage(browser, reducedMotion = "reduce") {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, acceptDownloads: true, reducedMotion
  });
  await context.route(/^https?:/, request => {
    stats.network.push(request.request().url());
    return request.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(6_000);
  page.on("pageerror", error => stats.errors.push({ url: page.url(), message: error.message }));
  return { page, context };
}

async function main() {
  assert.ok(fs.existsSync(entry), `Demo file is missing: ${entry}`);
  const scratch = path.resolve(__dirname, "..", "..", "..", "..", ".tmp");
  await mkdir(scratch, { recursive: true });
  const downloads = await mkdtemp(path.join(scratch, "kdl-teacher-demo-verify-"));
  let browser;
  try {
    browser = await chromium.launch({
      headless: true, ...(chrome ? { executablePath: chrome } : {}), downloadsPath: downloads,
      args: ["--disable-background-networking", "--disable-component-update"]
    });
    if (mode !== "flows") {
      const { page, context } = await newPage(browser);
      try { await layouts(page); }
      finally { await context.close(); }
    }
    if (mode !== "layouts") {
      const { page, context } = await newPage(browser);
      try {
        await checkScheduleAndTaskCard(page);
        await workflows(page);
      }
      finally { await context.close(); }
      const schedule=await newPage(browser);
      try { await checkScheduleActions(schedule.page); }
      finally { await schedule.context.close(); }
      const voice = await newPage(browser);
      try { await checkVoiceAndInterview(voice.page); }
      finally { await voice.context.close(); }
      const attribution = await newPage(browser);
      try { await checkSpokenAttribution(attribution.page); }
      finally { await attribution.context.close(); }
      const indicators = await newPage(browser);
      try { await checkIndicatorCatalogue(indicators.page); }
      finally { await indicators.context.close(); }
      const counts = await newPage(browser);
      try { await checkSingleSuccessGroup(counts.page); }
      finally { await counts.context.close(); }
      const archives = await newPage(browser);
      try { await checkFoldedArchives(archives.page); }
      finally { await archives.context.close(); }
      const existing = await newPage(browser);
      try { await checkExistingObservationMigration(existing.page); }
      finally { await existing.context.close(); }
      for (const native of [false, true]) {
        const { page, context } = await newPage(browser);
        try { await checkHistoryJourney(page, native); }
        finally { await context.close(); }
      }
      const motion = await newPage(browser, "no-preference");
      try { await checkMotions(motion.page); }
      finally { await motion.context.close(); }
    }
    assert.deepEqual(stats.errors, []);
    assert.deepEqual(stats.network, []);
    assert.deepEqual(stats.navigationProblems, [], "手机页面存在重复导航或首页底栏分工异常");
    process.stdout.write(JSON.stringify({ mode, ...stats }, null, 2) + "\n");
  } finally {
    if (browser) await browser.close();
    await rmdir(downloads).catch(error => {
      if (error.code !== "ENOTEMPTY" && error.code !== "ENOENT") throw error;
    });
  }
}

main().catch(error => {
  console.error(error);
  console.error(JSON.stringify({ mode, ...stats }, null, 2));
  process.exitCode = 1;
});
