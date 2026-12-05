# 跨标签页关课状态回退诊断

2026-10-30，使用独立 Chrome 上下文和虚构课堂。旧公开地址 `feature-trim-refined-20261030-a7c9` 保留不覆盖；修正另发 `feature-trim-refined-20261030-b2f6`。

## 原因

这是演示状态被回写覆盖，不是按钮更新稍慢。旧 `DemoClassroom.vue` 对 `data.candidates` 做深度监听；接收其他标签页的整份状态时，即使候选内容完全相同，对象引用也被替换。该监听异步触发，无条件重建未开始的本地课堂 `students` 和 `selected`。执行时 `demo-state.ts` 的同步 `applying` 保护已经解除，因此这两次赋值又把当时的整份状态写回 localStorage。

开始观察会依次写出 `state=observing`、`started=true` 和开始日志。对端收到较早的中间状态后产生无意义回写，随后两个标签页互相接收这些旧快照，可能把 `started` 和日志改回旧值。关闭课堂后，`writable` 正确地依据已被破坏的 `started=false` 禁止收尾，所以等待不会自行恢复。

## 公网旧版证据

固定目录：[cross-tab-diagnostic-2026-10-30T11-39-00-149Z](evidence/cross-tab-diagnostic-2026-10-30T11-39-00-149Z/summary.json)。三次独立上下文重复均保存两页的写入值、storage 事件、各阶段可见按钮状态与 localStorage 投影。

|轮次|关课后的观察员状态|按钮|其他丢失|最终写入调用数，管理员/观察员|
|---|---|---|---|---|
|1|observing / started=false|持续禁用|开始日志|31 / 31|
|2|observing / started=true|可用|开始日志|43 / 45|
|3|observing / started=false|持续禁用|开始日志|47 / 51|

每次关课后均在 0、50、累计 300、累计 1300、累计 4300ms 附近记录状态。第 1、3 次仍禁用；不是增加等待能修好的瞬时 DOM 检查。以上次数只描述本次三轮复现，不推算实际发生率。

第 1 次[事件链](evidence/cross-tab-diagnostic-2026-10-30T11-39-00-149Z/event-chain-run-1.json)显示（相对首次 observing 写入）：

|时间|来源|事件|
|---|---|---|
|0ms|观察员|写入 observing / started=false 中间状态。|
|1ms|观察员|随后写入 started=true 和开始日志。|
|3–4ms|管理员|接收中间状态后，连续回写 started=false。|
|15ms|观察员|收到管理员回写的旧状态。|
|17–37ms|两页|来回写入已有的 true/false 快照，最终留下 false 和旧日志。|

这一整段事件链中的候选列表 JSON 完全相同，说明候选内容未发生业务变化。截图与事件原件均保留，不改写失败现场。

## 修正

只调整 `DemoClassroom.vue` 的候选同步监听：以候选内容序列化结果作为监听值；学生内容相同不赋值；筛除结果未减少时不重写 selected。这样接收同内容对象替换不会启动本地派生写入。没有加入等待来掩盖错误。

父流程为新发布使用独立 slug 和 `kdl-design:feature-trim-refined-20261030-b2f6:v1` 存储键，避免旧 a7c9 页面继续对新演示状态回写。旧版产物、原失败证据保留。

这项修正阻止已证实的无意义同步回声；演示仍是同一浏览器 localStorage 状态模型，不因此声称具备真实多用户服务端事务或并发冲突保证。

## 修正后复验

最终 b2f6 本机静态产物三次独立上下文复验 **3/3 通过**，无页面错误。沿用同样的两页流程和事件记录，检查关课前后 `started=true`、`state=observing` 和开始日志保持；静置约 4.3 秒无回声写入；每轮管理员关课后观察员均成功保存 1 条模拟记录，再确认完成为 `completed`，完成后不能继续观察。

每轮关课静置结束时，管理员仅 3 次写入调用、观察员 7 次；补录和确认完成后分别为 3 次 / 11 次。这些对应真实动作，候选内容相同的 storage 接收不再引发额外写入。

证据见 [b2f6 三轮汇总](evidence/cross-tab-diagnostic-2026-10-30T11-43-07-769Z/summary.json)，每轮详细事件在同目录 `run-1.json`—`run-3.json`。

已实际打开查看[最终关课收尾图](evidence/cross-tab-diagnostic-2026-10-30T11-43-07-769Z/run-3-closure-wrapup.png)：关课提示仍在、补录记录已显示，模拟记录及确认完成可用；截图保留保存成功的临时提示。另有同轮 [补录前关课页](evidence/cross-tab-diagnostic-2026-10-30T11-43-07-769Z/run-3-observer.png)。

以上为本机最终包定向验证；新 b2f6 公网发布及公开旅程由父流程单独记录。旧 a7c9 的失败不会被改记为通过。

本文件仅为技术诊断和演示流程验证，不作为用户验收或真实课堂数据验证。
