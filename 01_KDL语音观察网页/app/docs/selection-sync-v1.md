# 在线选卡实时同步协议 v1

2026-10-18，M028 iteration66。与原 `kdl.online.v1` 命令并存；新协议仅传播已提交的选卡视图，不提交领取、不生成操作号、不启动录音或收费任务。公共类型在 `contracts/selection-sync-contracts.ts`。UI/卡牌完成情况与整批证据见[组件统一实施记录](../../docs/fusion-plan/M028-组件统一与观察助手实施-20261018.md)。

## 身份、入口与流式装配

原 workspace 能力新增可选 `capabilities.selectionSync: true`。同一原课堂 Store 具备快照和日志读取时才声明；此前服务/测试端口不增加 `false` 字段。原业务请求、Cookie、`x-kdl-request: 1`、同源/原始头校验与写入 CSRF 不变。

| 方法与路径 | 输入 | 输出 |
|---|---|---|
| GET `/api/online/classes/:classId/selection-sync/snapshot` | 无 query/请求体 | 一致快照，`protocol: kdl.online.selection-sync.v1` |
| GET `/api/online/classes/:classId/selection-sync/events?generation=:streamGeneration&after=:cursor` | 两个精确顺序的非敏感参数，无请求体 | `text/event-stream; charset=utf-8` |

classId 沿原 1–160 位字母数字/下划线/连字符规则；generation 为 1–100 位字母数字/下划线/连字符，cursor 为非负安全整数。拒绝重复/额外 query、片段及编码旁路。参数不是权限，快照和每批流读取都重新核对当前成员有效性、角色和该课访问权；公共课堂也不向尚未加入的观察员公开名单。

客户端使用 Fetch 流读取 SSE，以保留原 `x-kdl-request` 安全边界。此实现不使用不能设置该头的原生 EventSource，不新增令牌 query，也不依靠浏览器自动保存的 Last-Event-ID。每次重连明确携带已通过运行时校验并应用到 Pinia 的 cursor。

旧 HTTPS 入口及实际 Nitro handler 调用同一个 `executeSelectionStream`。可信端口由原宿主绑定该请求，拥有 `begin/write/end/onClose/assertAdmitted`；依旧使用原唯一 Store，Nitro 不另开监听器、数据库或执行器。

## 快照、增量与游标

共同字段：`protocol`、`classId`、`streamGeneration`、`cursor`、`selectionRevision`、`workspaceRevision`。后者保留原命令版本意义，选卡版本不替换 expectedRevision。

快照还含 `calibration: journal | legacy` 与 `view`。view 仅有 `classroom` 信息、`students`、`members`、`assignments`、`handoffs`、成员展示 `profiles`；不含原音、首文、供应商资料、邀请及 captureLeases。现有详情中的采集租约由原路径管理，不被新投影清空。

| SSE event | 语义 |
|---|---|
| `ready` | 当前高水位/心跳；追平之前状态仍为“正在补齐”，不提前声称已同步 |
| `selection.patch` | 一个已提交操作的原子增量；id 为 `streamGeneration:cursor` |
| `reset-required` | 代次、过旧/非法游标、日志缺口、维护或不可用；关闭流并核对快照 |
| `access-lost` | 原身份或本课权限失效；关闭流、清除本课可见状态，停止普通重连 |

patch 增加 `baseSelectionRevision` 和 `changes`。changes 仅允许课堂信息替换，以及 students/members/assignments/handoffs/profiles 的 `{upsert, remove}`。集合键分别为 student.id、member.memberId、assignment.studentId、handoff.id、profile.id。前端校验来源、当前代次、连续 cursor/版本、允许字段、唯一键和跨集合引用后，一次发布整个视图。重复 cursor 忽略，断层/错误不能提前推进已应用 cursor。事件不能证明某笔丢失 HTTP 回执的请求成功，原命令仍沿原 operationId 核对。

## 原库事务、恢复与停写

原 `online_state` 表、JSON、回执和原接口语义不变。原 `online-classrooms.sqlite` 增加 `online_selection_heads`、`online_selection_events` 两附属表；原业务写入、事件、头版本和保留清理在同一个已准入 BEGIN IMMEDIATE 中提交。失败整笔回滚，原成功回执重投不再发布成功事件。每课保留 4096 条事件，每次发送最多 32 条，越界/缺口明确 reset。

快照和日志读取各在同一 SQLite 一致读事务内；GET 不修复表或写入历史。首次接入或未改造旧写者导致当前视图与记录不符时，返回带 legacy 代次的当前快照；下一笔合法业务写入才建立新代次。进程内通知只加速，1 秒日志核对覆盖跨进程和丢失唤醒，5 秒 ready 心跳不写业务、不代表设备已停写。

普通进程重启保留代次并补发。流代次同时绑定库位置的不可逆摘要和正式恢复回执中的 `selectionStreamGeneration`；完整恢复流程每次生成新的 UUID，并在独立恢复校验中核验。即使同路径回退后再次写到相同数字 cursor，也不能沿用旧分支代次。此前无此字段的恢复回执按原回执摘要兼容；新的正式恢复必须保留新回执及原永久隔离标记。任意外部人员自行替换库且删除/复用恢复身份不属于受控恢复，不能据此宣称全系统恢复安全。

两表随原 SQLite 一起进入已有一致备份与冷恢复，数据库 payload 不因恢复身份被改写；已核验的原库内容、费用绑定、未知任务保持。恢复身份只使旧游标失效，不解除隔离、不授权启动或生产接管。首写、事件清理均受原 withCollectionWrite 管理；维护停止新连接，并在下一次流核验终止已有连接。

## 客户端与资源界限

`createSelectionSync(store)` 由工作台拥有一个实例，弹窗开关不创建连接；退出调用 destroy。账号/角色/课堂代次变化取消旧读流，晚回调不能回填。选卡弹窗临时选择、分组和卡色属于独立草稿，流不修改已保存命令 payload/expectedRevision。

当前账号的 profile 增量同时更新工作台真实身份；角色变化立即使原角色操作与连接代次失效，不等待下一次完整工作台读取。首次快照早于完整课堂详情返回时，合并保留原名册版本、邀请和采集租约；较晚同版本详情不会撤销已应用选卡增量。

正常事件直接更新 Pinia，不以每个通知全量读取课堂为通常路径。稳定流每 30 秒快照校准，回前台/恢复网络立即核对；异常按 1/2/4/8/15 秒退避，只读快照可用时原窗口继续核对。只有快照路由明确 `404/NOT_FOUND` 且原课堂读取成功才切换 5 秒旧服务轮询。401/403、业务 404、错误 JSON 不能伪装成旧服务兼容。

原宿主最多 32 条选卡流、每身份 4 条；发送前检查 256 KiB socket 待写量，单帧最多 2 MiB，写入回压时关闭以便从已应用游标恢复。浏览器增量解码有单帧 2 MiB/累计缓冲 4 MiB 上限。关闭时释放订阅、定时器、reader 和请求。正式代理/移动网络性能、实体 Android/iOS 与用户体验验收须单独记录，不由回环自动检查替代。

## 本机验证入口

`tests/selection-sync.test.mjs` 覆盖原子日志、并发冲突、权限、跨实例、保留缺口、旧写者、冷恢复/同路径分支、背压与解码；`tests/frontend-selection-sync.test.mjs` 覆盖唯一订阅、迟到隔离、完整追平与旧详情防回填。`tests/nuxt-classroom-nitro.test.mjs` 在真实隔离 HTTPS/Nitro/SQLite 检查三身份、独立进程提交、重连/进程重启、撤权/维护及默认入口。既有一致备份/旧业务/命令日志检查继续参与，使用虚构资料及禁止供应商回调。实际本批运行结果以 evidence/ui-components-20261018 中保留日志与最终整批报告为准。

`tests/selection-sync-browser.test.mjs` 使用当前配对 Nuxt/Nitro 及三个独立 Chrome 身份，检查真实弹窗内并发领取、保留未失效选择、卡牌节点/分组不重建、断线及只读快照兜底、三个屏宽和连续交接逐行排队。默认必须当前源码配对；显式诊断旧产物的报告标记 `EXISTING_ARTIFACT_DIAGNOSTIC_ONLY`，不能充当最终源码验收。

`tests/collection-system-backup.test.mjs` 另以真实访谈 Store、原 ASR 管理器/日志和假供应商建立原任务与首文确认，验证全有限清单系统备份/隔离恢复同时包含访谈原块、独立 WAV、不可变首文、后改文字、原票据、原操作号和 ACK；损坏首文/WAV或缺 ACK 均保持阻断。这里只核验虚构资料的受控清单恢复，未放行生产、任意未知写者或真实费用。
