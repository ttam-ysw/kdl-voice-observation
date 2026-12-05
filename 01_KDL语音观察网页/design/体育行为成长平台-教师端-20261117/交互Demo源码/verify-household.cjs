const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const runtime = path.join(os.homedir(), ".cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright");
const {chromium} = require(process.env.KDL_PLAYWRIGHT_MODULE || (fs.existsSync(runtime) ? runtime : "playwright"));
const chrome = [process.env.KDL_CHROME_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe"].find(p => p && fs.existsSync(p));
const folder = path.resolve(__dirname, "..");
const entry = (label, route = "home") => pathToFileURL(path.join(folder, label + "端交互Demo.html")).href + "?screen=1#" + route;
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jh1sAAAAASUVORK5CYII=", "base64");
const weekDate = "2025-05-13";
const checks = [];
const screen = page => page.locator("#phone > .screen");
const link = (page, text) => screen(page).getByRole("link", {name:text, exact:true});
const field = (page, name) => page.locator('#house-form [name="'+name+'"]');
const titles = {parent:"家长", student:"学生", teacher:"教师"};

async function open(page, role, address = "home") {
  await page.goto(entry(titles[role], address));
  await screen(page).waitFor();
  await page.waitForFunction(() => householdStore.loaded());
  if (role !== "teacher") await page.waitForFunction(() => !document.querySelector("#phone").innerText.includes("正在读取成长记录"));
}
async function saved(page) {
  await page.locator('button[form="house-form"]').click();
  await page.waitForFunction(() => location.hash.startsWith("#detail/"));
  return decodeURIComponent(new URL(page.url()).hash.slice("#detail/".length));
}
async function tab(page, text) {
  await screen(page).locator("nav").getByRole("link",{name:text,exact:true}).click();
}
async function back(page, expected) {
  await link(page,"返回上一级").click();
  await page.waitForURL(url => url.hash === "#" + expected);
}
async function has(page, phrase) {
  await page.waitForFunction(value=>document.querySelector("#phone > .screen")?.innerText.includes(value), phrase);
}
async function excludes(page, ...phrases) {
  const body = await screen(page).textContent();
  for (const phrase of phrases) assert.ok(!body.includes(phrase), phrase);
}
async function dimension(page, index, indicator, note) {
  const group = page.locator("details[data-dimension]").nth(index);
  if (!await group.evaluate(el => el.open)) await group.locator("summary").click();
  if (indicator) await field(page, "indicator-"+index).selectOption(indicator);
  await field(page, "dimension-"+index).fill(note);
}
async function verifyAttachment(page) {
  await page.waitForFunction(()=>document.querySelector('[data-file-content] img')?.naturalWidth===1);
  const download = page.waitForEvent("download");
  await link(page,"下载原件").click();
  const result = await download;
  assert.equal(result.suggestedFilename(),"锻炼截图.png");
  assert.deepEqual(await fs.promises.readFile(await result.path()),png);
}
async function competitionArchive(context){
  const [student,parent,teacher]=await Promise.all([context.newPage(),context.newPage(),context.newPage()]);
  await Promise.all([open(student,"student","archive"),open(parent,"parent","archive"),open(teacher,"teacher","match")]);
  const competition=page=>screen(page).locator("details").filter({has:page.getByText("体育竞赛",{exact:true})});
  for(const page of [parent,student]){
    assert.deepEqual(await screen(page).locator(".archive-group-name strong").allTextContents(),["体育学习","体育锻炼","体育竞赛"]);
    const group=competition(page);
    assert.equal(await group.locator(".archive-count").innerText(),"0 条");
    await group.locator("summary").click();
    await has(page,"暂时没有体育竞赛记录。");
  }
  const originalTotal=Number.parseInt(await screen(student).locator(".house-count").innerText());
  await teacher.locator('[data-field="role"]').selectOption("裁判");
  await teacher.locator('[data-field="occasion"]').selectOption("已安排，尚未轮到");
  await teacher.locator('[data-field="roleNote"]').fill("");
  await teacher.getByRole("button",{name:"保存比赛记录",exact:true}).click();
  for(const page of [parent,student]){
    const group=competition(page);
    await group.locator(".house-row").waitFor();
    assert.equal(await group.locator(".archive-count").innerText(),"1 条");
    await group.locator(".house-row").click();
    await has(page,"已安排，尚未轮到");
    await has(page,"裁判");
    await back(page,"archive");
    assert.equal(await group.evaluate(el=>el.open),true);
  }
  const uncertain=await teacher.evaluate(()=>{
    Object.assign(lesson(),{taskTitle:"赛场控制",task:{title:"赛场控制",goal:"站稳位置",criterion:"",indicatorId:"c2-3"}});
    demo.add("junior","feedback",{person:1,status:"published",visibility:"学生及已绑定家长",focusIndicatorId:"c2-3",text:"其他学生的竞赛反馈"});
    const uncertain=demo.add("junior","records",{person:2,status:"confirmed",mode:"typical",note:"今天没看清。",focusIndicatorId:"c1-3"});
    return uncertain.id;
  });
  const feedback=[];
  for(const [task,text] of [["赛场控制","下次执裁时先站稳位置。"],["三人传接 · 5 次接应","传球后记得抬头。"]]){
    await open(teacher,"teacher","feedback");
    await teacher.locator('[data-field="feedbackTask"]').selectOption(task);
    await teacher.locator('[data-field="feedbackText"]').fill(text);
    await teacher.getByRole("button",{name:"发布反馈",exact:true}).click();
    feedback.push(await teacher.evaluate(()=>demo.cohort("junior").feedback.at(-1).id));
  }
  for(const page of [parent,student]){
    const group=competition(page);
    await group.locator('a[href="#detail/feedback-'+feedback[0]+'"]').waitFor();
    const learning=screen(page).locator("details").filter({has:page.getByText("体育学习",{exact:true})});
    await learning.locator('a[href="#detail/feedback-'+feedback[1]+'"]').waitFor({state:"attached"});
    assert.equal(await group.locator(".archive-count").innerText(),"2 条");
    assert.equal(await screen(page).locator('.archive-group a[href="#detail/feedback-'+feedback[0]+'"]').count(),1);
    assert.equal(await group.locator('a[href="#detail/school-'+uncertain+'"]').count(),0);
    const other=screen(page).locator("details").filter({has:page.getByText("其他记录",{exact:true})});
    assert.equal(await other.locator('a[href="#detail/school-'+uncertain+'"]').count(),1);
    assert.equal(Number.parseInt(await screen(page).locator(".house-count").innerText()),originalTotal+4);
    await excludes(page,"其他学生的竞赛反馈");
  }
  checks.push("学生和家长档案固定显示三项，零条可展开；比赛轮换和竞赛任务反馈归类，其他记录单列");
}
async function flow(context) {
  const [student,parent,teacher] = await Promise.all([context.newPage(),context.newPage(),context.newPage()]);
  await Promise.all([open(student,"student"),open(parent,"parent"),open(teacher,"teacher","feedback")]);
  assert.deepEqual(await student.locator("nav.tabs a").allTextContents(),["今天","锻炼","反思自评","档案"]);
  assert.deepEqual(await parent.locator("nav.tabs a").allTextContents(),["近况","锻炼","周回顾","档案"]);
  await has(parent,"方予禾"); await has(student,"16号");

  const teacherRows=await teacher.evaluate(()=>{
    function observation(person,status,note){return demo.add("junior","records",{person,status,note,mode:"typical",taskTitle:"七年级篮球",lessonTitle:"篮球传接",focusIndicatorId:"a3-2"});}
    const own=observation(2,"confirmed","出球后主动跑向边线，伸手接应。");
    const other=observation(1,"confirmed","其他同学的独立观察");
    observation(2,"pending","未确认的课堂原稿");
    const privateTip=demo.add("junior","feedback",{person:2,status:"published",visibility:"仅教师留存",text:"仅教师保留的备注"});
    demo.add("junior","feedback",{person:2,status:"draft",visibility:"学生及已绑定家长",text:"还在拟写的建议"});
    return {own:own.id,other:other.id,privateTip:privateTip.id};
  });
  await teacher.locator('[data-field="feedbackEvidence"]').fill("第三轮在传球后主动跑动。");
  await teacher.locator('[data-field="feedbackText"]').fill("下次接球前先看看队友的位置。");
  await teacher.getByRole("button",{name:"发布反馈",exact:true}).click();
  await has(student,"下次接球前先看看队友的位置。");
  await link(parent,"看孩子的课堂表现").click();
  await has(parent,"出球后主动跑向边线"); await has(parent,"下次接球前");
  await excludes(parent,"其他同学的独立观察","未确认的课堂原稿","仅教师保留的备注","还在拟写的建议");
  for(const key of ["school-"+teacherRows.other,"feedback-"+teacherRows.privateTip]){
    await open(student,"student","detail/"+key);
    await has(student,"这条记录不在当前孩子的档案里");
  }
  await open(student,"student");
  checks.push("两个独立入口、本人课堂观察、教师发布反馈、草稿及其他学生隔离");

  await back(parent,"home");await tab(parent,"锻炼");
  await link(student,"记一次锻炼").click();
  await field(student,"sport").fill("左手上篮");
  await field(student,"date").fill(weekDate);
  await field(student,"minutes").fill("0");
  await student.locator('button[form]').click();await has(student,"整数分钟");
  await field(student,"minutes").fill("18");
  await field(student,"note").fill("练了两组，第二组开始用左手。");
  await student.locator('[data-house-group="workout-result"] summary').click();
  await field(student,"resultType").selectOption("tries");
  await field(student,"hits").fill("13");await field(student,"tries").fill("12");
  await student.locator('button[form]').click();await has(student,"命中次数应小于或等于尝试次数");
  await field(student,"hits").fill("7");
  await field(student,"company").selectOption("和家人");
  await field(student,"effort").selectOption("有点累");
  await field(student,"file").setInputFiles({name:"练习.png",mimeType:"image/png",buffer:Buffer.from("video bytes")});
  await student.locator('button[form]').click();await has(student,"请选择 JPG");
  assert.equal(await field(student,"sport").inputValue(),"左手上篮");
  await field(student,"file").setInputFiles({name:"锻炼截图.png",mimeType:"image/png",buffer:png});
  const exercise=await saved(student);
  await verifyAttachment(student);await student.reload();await has(student,"18 分钟");await verifyAttachment(student);
  await parent.locator('.house-row[href="#detail/'+exercise+'"]').click();
  await has(parent,"第二组开始用左手");await verifyAttachment(parent);
  await has(parent,"尝试 12 次，命中 7 次");
  assert.equal(await link(parent,"修改我的记录").count(),0);
  checks.push("锻炼时长与命中/尝试、非法数据及附件拦截、原文件下载、刷新和跨标签查看");

  await link(parent,"补充这次表现").click();
  assert.equal(await field(parent,"ref").inputValue(),exercise);
  await field(parent,"basis").selectOption("我亲眼看到");
  await dimension(parent,0,"a2-4","给同伴示范手型。");
  await dimension(parent,1,"b3-2","一起练了两组，中间自己提出休息。");
  await dimension(parent,2,"c1-3","练习赛中主动传球给队友。");
  const rating=await saved(parent);
  for(const value of ["体育学习 · 同伴互助","体育锻炼 · 家庭亲子锻炼","体育竞赛 · 团队配合","我亲眼看到"]) await has(parent,value);
  await has(student,"这次活动的补充");
  await student.locator('.house-row[href="#detail/'+rating+'"]').click();await has(student,"主动传球给队友");
  assert.equal(await link(student,"修改我的记录").count(),0);
  await back(student,"detail/"+exercise);
  await link(student,"写这次的反思").click();
  await student.locator('button[form]').click();await has(student,"请写下");
  await field(student,"note").fill("我用左手的时候，最后一步容易迈错。");
  await field(student,"next").fill("下次先慢走练脚步。");
  const reflection=await saved(student);
  await back(student,"detail/"+exercise);await has(student,"练习后的反思");
  await open(student,"student","journal");
  await link(student,"做自评").click();
  const indicatorCount=await student.locator('select[name^="indicator-"] optgroup option').count();
  assert.equal(indicatorCount,49);
  await dimension(student,0,"a2-2","我能听完建议再试一次。");
  await dimension(student,1,null,"练到后面还记得换手。");
  const self=await saved(student);await has(student,"练到后面还记得换手");
  await open(parent,"parent","detail/"+self);await has(parent,"我能听完建议");
  await open(parent,"parent","detail/"+reflection);await has(parent,"下次先慢走练脚步");
  await open(student,"student","edit/"+rating);await has(student,"只能修改自己留下的记录。");
  checks.push("49项可选择、跨三个维度一次评价、关联反思、独立自评、只能编辑本端原话");

  await open(parent,"parent","week");
  await parent.locator("[data-house-week]").fill(weekDate);
  await has(parent,"已记 1 次，共 18 分钟");
  await link(parent,"写这周的回顾").click();
  await field(parent,"completeness").selectOption("确认本周没有锻炼");
  await parent.locator('button[form]').click();await has(parent,"这一周已有锻炼记录");
  await field(parent,"completeness").selectOption("只记得一部分");
  await field(parent,"note").fill("周二陪孩子到球场练了，周末的情况待补。");
  const weekly=await saved(parent);await has(parent,"已记 1 次，共 18 分钟");
  await link(parent,"修改我的记录").click();
  await field(parent,"note").fill("周二陪孩子练了球，已回顾本周。");
  assert.equal(await saved(parent),weekly);
  await open(parent,"parent","workouts");await link(parent,"补记一次活动").click();
  await field(parent,"sport").fill("晚饭后散步");await field(parent,"date").fill(weekDate);
  await parent.locator('[data-house-group="workout-result"] summary').click();await field(parent,"resultType").selectOption("metres");
  await field(parent,"metres").fill("800");await saved(parent);await has(parent,"800 米");
  await open(parent,"parent","detail/"+weekly);await has(parent,"已记 2 次，其中 1 次有计时，共 18 分钟");
  await open(student,"student","archive");
  assert.equal(await student.locator("details[open]").count(),0);
  const matchGroup=screen(student).locator("details").filter({has:student.getByText("体育竞赛",{exact:true})});
  assert.equal(await matchGroup.locator('a[href="#detail/'+rating+'"]').count(),1);
  const active=student.locator('details').filter({has: student.locator("summary strong",{hasText:"体育锻炼"})});
  await active.locator("summary").click();
  await active.locator('a[href="#detail/'+reflection+'"]').click();await has(student,"下次先慢走");
  await back(student,"archive");assert.equal(await active.evaluate(el=>el.open),true);
  checks.push("家庭周回顾、按周去重、未计时单列、家长随时补记、折叠档案返回复位");

  await open(teacher,"teacher","review/pending");
  await teacher.locator('[href="#reflection/'+exercise+'"]').click();
  await verifyAttachment(teacher);await has(teacher,"18 分钟");await has(teacher,"尝试 12 次，命中 7 次");
  await teacher.getByRole("button",{name:"标为已看",exact:true}).click();
  await teacher.waitForURL(u=>u.hash==="#review/pending");
  assert.equal(await teacher.locator('[href="#reflection/'+exercise+'"]').count(),0);
  await teacher.locator('[href="#family/'+rating+'"]').click();await has(teacher,"一起练了两组");
  await open(teacher,"teacher","student");
  assert.equal(await teacher.locator('[data-archive-group="houseExercise"] [data-record-id="'+exercise+'"]').count(),1);
  assert.equal(await teacher.locator('[data-archive-group="houseSelf"] [data-record-id="'+self+'"]').count(),1);
  await open(teacher,"teacher","review/pending");
  await open(student,"student","detail/"+exercise);await link(student,"修改我的记录").click();
  const second=await context.newPage();await open(second,"student","edit/"+exercise);
  await field(second,"note").fill("同一份记录的旧草稿。");
  await field(student,"minutes").fill("20");assert.equal(await saved(student),exercise);
  await verifyAttachment(student);
  await second.reload();await field(second,"note").waitFor();assert.equal(await field(second,"note").inputValue(),"同一份记录的旧草稿。");
  await second.locator('button[form]').click();await has(second,"这条记录已在另一处更新");
  assert.equal(await field(second,"note").inputValue(),"同一份记录的旧草稿。");
  await second.close();
  await teacher.locator('[href="#reflection/'+exercise+'"]').waitFor();await has(parent,"共 20 分钟");
  assert.equal(await student.evaluate(()=>householdStore.rows().filter(r=>r.kind==="week").length),1);
  await open(teacher,"teacher","roster");
  await screen(teacher).getByRole("button",{name:/林宇辰/}).click();
  assert.equal(await teacher.locator('[data-record-id="'+exercise+'"]').count(),0);
  checks.push("教师待看与个人档案、已读回执随修订更新、家长周时长更新、并发编辑与其他学生隔离");
}

async function layout(context,preview) {
  const page=await context.newPage();
  const routes={parent:["home","school","workouts","week","archive","workout","rate","weekly","detail/example-exercise"],
    student:["home","school","workouts","journal","archive","workout","reflect","rate","detail/example-exercise"]};
  const shots=[];
  for(const width of [320,390,430]){
    await page.setViewportSize({width,height:width===390?844:740});
    for(const [role,routesForRole] of Object.entries(routes))for(const route of routesForRole){
      await open(page,role,route);
      const metrics=await page.evaluate(()=>{
        const scroll=document.querySelector("#phone .scroll"),foot=document.querySelector("#phone .foot,#phone .tabs");
        return {overflow:scroll.scrollWidth-scroll.clientWidth,body:document.documentElement.scrollWidth-innerWidth,
          bottom:foot?foot.getBoundingClientRect().bottom-innerHeight:0,
          hidden:Array.from(document.querySelectorAll('#phone button[form],#phone nav a')).some(el=>el.getBoundingClientRect().height<40)};
      });
      assert.ok(metrics.overflow<=1&&metrics.body<=1&&metrics.bottom<=1&&!metrics.hidden,role+"/"+route+" @"+width+" "+JSON.stringify(metrics));
      if(preview&&width===390&&route==="home")shots.push(await page.screenshot());
    }
  }
  await page.emulateMedia({reducedMotion:"no-preference"});await open(page,"parent");
  const kind=await page.evaluate(()=>{document.querySelector('nav a[href="#workouts"]').click();return document.querySelector(".screen").dataset.teacherTransition;});
  assert.equal(kind,"stagger");
  const slide=await page.evaluate(()=>{document.querySelector('.lesson-entry').click();return document.querySelector(".screen").dataset.teacherTransition;});
  assert.equal(slide,"left");await back(page,"workouts");
  if(preview){
    await page.setViewportSize({width:804,height:844});
    await page.setContent('<body style="margin:0;background:#e5e8ed;display:flex;justify-content:space-between">'+
      shots.map(image=>'<img width="390" height="844" src="data:image/png;base64,'+image.toString("base64")+'">').join("")+'</body>');
    await page.locator("img").last().waitFor();await page.screenshot({path:path.join(folder,"家长与学生端实屏.png")});
  }
  checks.push("两端18个界面、320/390/430像素宽度、底栏动效和逐级返回");
}

async function main(){
  const scratch=path.resolve(__dirname,"../../../..",".tmp");
  await fs.promises.mkdir(scratch,{recursive:true});
  const downloads=await fs.promises.mkdtemp(path.join(scratch,"kdl-household-downloads-"));
  const browser=await chromium.launch({headless:true,downloadsPath:downloads,...(chrome?{executablePath:chrome}:{}),
    args:["--disable-background-networking","--disable-component-update"]});
  const errors=[],network=[];
  try{
    for(const run of [competitionArchive,flow,layout]){
      const context=await browser.newContext({viewport:{width:390,height:844},reducedMotion:"reduce",acceptDownloads:true});
      context.setDefaultTimeout(5500);
      context.on("page",page=>page.on("pageerror",e=>errors.push(e.message)));
      await context.route(/^https?:/,route=>{network.push(route.request().url());return route.abort();});
      try{await run(context,process.argv.includes("--preview"));}finally{await context.close();}
    }
    assert.deepEqual(errors,[]);assert.deepEqual(network,[]);
    console.log(JSON.stringify({checks,errors,network},null,2));
  }finally{
    await browser.close();
    await fs.promises.rmdir(downloads).catch(e=>{if(e.code!=="ENOTEMPTY"&&e.code!=="ENOENT")throw e;});
  }
}
main().catch(err=>{console.error(err,checks);process.exitCode=1;});
