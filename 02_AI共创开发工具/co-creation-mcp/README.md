# AI 共创计划与日志 MCP

AI 共创计划与日志 0.2.0 用于不同软件项目，提供共创模式、项目计划、开发日志、本地 Git 版本、所选文件快照和按需验收。已吸收原 `web-app-co-creation` 的功能。

开始改代码时，Codex 先把本次涉及的源码存成起点。以后每完成并测好一项改动，就用本机 Git 提交，并在共创日志记下完整提交号、改动说明和通过的检查。例如，放大回听按钮和调整字幕可以分别保存，之后能找到按钮的那一次提交并单独撤回。已有起点直接复用。提交和补登方法见[本地 Git 版本](skills/co-creation-workflow/references/git-versions.md)。

## 默认流程 v4：计划指路，日志记账，验收按需

实施前按[共创技能](skills/co-creation-workflow/SKILL.md#follow-the-projects-current-technical-direction)读取目标项目的 AGENTS、长期技术指导和相关有效决定，核对实际源码、公共组件/契约、锁定依赖与交付检查。旧方案、回退入口和历史 UI 资源不决定当前技术栈；“最新”指已选定的项目方向，不自动升级依赖或另起框架。项目专属技术选择保留在项目文档，插件本身保持通用。

新目标在登记用户实际授权范围后直接实施，UI0–UI3均没有固定人工门禁。不必先批准文字设计、Demo或最终成果，才允许下一步修改。UI等级仍决定测试深度；原始数据、外发、收费、发布和权限边界不因此取消。

目标按**完整功能、用户旅程或可交付成果**组织，内部包含设计、实现、集成、测试和关联修正。例如“完整导入与校验功能”，不拆成“画页面、写解析、加报错、跑测试”四个目标。内部阶段用清单和日志跟踪。真正独立的成果、授权边界或外部依赖才另拆目标；不为做大目标而扩大授权。

`define_goal`的`authorization.userMessage`记录实际授权原话，不产生虚构人类决定。`record_progress`按有意义的阶段批量登记项目计划、已完成、进行中、待解决与下一步。项目计划存于`project.plan`，每个目标有追加式`progressLog`；换任务先读短状态，实施前读当前工作上下文并补齐续读，之后才能复用contextHash。计划是路线，不是自动执行所有后续事项的许可。

- `CHECKPOINT`：记录进度，可同时更新有依赖和完成标准的项目计划。
- `REVISE`：继续同一目标的修改，保留历史，使旧证据和待验收页过期。相关新增范围可通过`scopeChange`附实际授权更新，不强迫另建小目标。
- `COMPLETE`：校验全部必需检查、交付文件和证据哈希后标记`DELIVERED`（技术已交付），不会标记`ACCEPTED`。无需先验收就可推进另一个已授权目标。
- `DEFER`：如实暂停，保留历史。

只有用户明确要求才创建`GOAL_ACCEPTANCE`页面；待验收不锁修改，旧页面不得接受新版本。只有页面实际提交的决定才是用户验收。已交付/已验收的当前目标可以继续修订；归档历史不自动重开或合并。旧目标和草稿仍按原策略，不自动迁移。

自动检查不再是逐阶段放行申请。v4可以直接测试实际产品，不强制单独Mock Demo；通过项必须登记证据和受测文件`dependencyRefs`，技术完成和验收前重新核对哈希。若没有专门检查项，UI0仍至少需要一个带证据的CUSTOM检查。真机、后端、持久化等证据规则保留。使用可选Mock Demo时仍遵守原有隔离契约。

## 多项目使用

在目标项目文件夹中新开任务并说“开启共创模式”。每次工具调用传当前项目的绝对`projectRoot`；先读`get_workflow_state`，核对返回的`project.root`并使用其`project.id`及revision。插件不使用全局“上一个项目”，也不把安装目录当成项目。

新项目首次读取时自动建立项目内的`共创/`文件夹；目标、状态、备份和证据都留在本项目，日志和设计附件也优先放入该文件夹。已有`共创/`或`.co-creation/`原地沿用，保留原项目ID和目标策略。两个目录同时存在时拒绝猜测，不自动合并。复制整个目标目录到别处不等于迁移工作流，需另行处理根目录身份。

同名目录和中文项目名使用路径指纹区分。所有十三个工具均按项目根目录和ID校验，验收页各自绑定项目服务，状态缓存也包含根目录。每个项目各自保持一个当前功能目标。后端/命令行项目使用UI0，不自动继承KDL的录音、手机测试或额度约束。

工具路由是防误操作措施，不是操作系统权限沙箱；只能传入用户授权的项目。新任务加载新版工具，仍运行中的旧任务不会热切换。`projectRoot`参数缺失的旧工具不得用于另一项目。

## UI资源库调用

已启用共创的 UI 任务先确定页面职责、操作归属与状态、项目已有风格，再按需查绑定的“静态 UI / 动态效果”索引并适配选中资源；实现后检查实际渲染、主任务和相关页面的一致性。UI0 和单纯状态查询不查库。用户本次要求和已确认设计优先，资源不足时正常设计，不增加门禁、MCP 工具或零碎目标；局部修改按影响范围检查，不强制两版草图或独立设计文档。

配置保存在项目现有 `共创/ui-resources.json` 或 `.co-creation/ui-resources.json`；插件不内置 KDL 资源路径，也不自动给其他项目绑定。版本及索引/来源清单指纹固定，原资源只读，跨项目库和品牌使用分别控制。资源升级不会自动替换既有页面或旧目标设计。

随 Skill 打包的 `skills/co-creation-workflow/scripts/ui-resources.mjs` 提供 `design / search / resolve / export / record`，全部显式传 `--project-root`。可选 `designGuidance` 配置以 `co-creation-ui-design-guidance/v1` 指定项目内 `rulesRef` 和 `examplesRefs`；`design` 只读返回规则／案例路径、标题和当前哈希等元数据，调用方按需读内容及其认可状态。`search` 附短设计提示和引用，规则字节变化会使查询缓存失效。无配置或规则不可用不阻塞既有资源使用，用户否定实例不能作为认可模式。

查询可复用 contextHash；导出只到新的项目目录；实际复用后生成追加式来源记录，并在下一次现有 `record_progress` 中引用。指纹一致只表示所指资料一致，不代表页面层级、美观、跨页风格或用户验收通过。

设计与验证方法见 [UI设计参考](skills/co-creation-workflow/references/ui-design.md)，完整配置、调用与日志示例见 [UI资源调用规范](skills/co-creation-workflow/references/ui-resources.md)。没有配置、库不存在或无匹配项时不初始化工作流、不自动安装资源，继续可独立完成的工作。安装更新后请新开对话加载规则。

## 核心边界

- 每个项目保持一个当前完整功能目标，目标内可有多个执行步骤。
- AI 负责理解需求、提出 UI 等级、做设计、写代码和解释反馈。
- MCP 负责revision、计划与状态日志、范围记录、验证证据和按需验收；既有目标保留阶段门禁兼容。
- 新建目标保存v4，所有UI等级无固定人工门禁。已有v1/v2/v3目标和草稿不升级。
- 旧目标（包括旧草稿）没有策略版本时按v1处理，保留原来的设计来源、设计确认和Demo验收。重启、草稿修订、反馈与重试均不迁移策略。
- 登记为Mock Demo的材料必须无后端、使用虚构数据并复用正式前端代码；v4实际产品验证不要求单独Demo。
- 浏览器 Demo 通过不等于后端、录音、持久化、安卓真机或 iPhone 真机通过。
- 独立的 `PERSISTENCE` 验证可以使用真实桌面浏览器存储环境，例如实际 IndexedDB 的刷新和重开恢复；纯内存 UI、浏览器设备模拟或标记为模拟的环境不能登记为持久化通过。
- 没有任何模型可调用的 `accept_goal` / `record_user_acceptance` 工具。

## MCP 工具

1. `get_workflow_state`：读取当前目标、阻塞项和 revision。
2. `define_goal`：定义当前完整功能目标，记录范围、完成标准和实际授权。
3. `update_ui_context`：登记 AI 提议的 UI 等级、手稿、设计和基线引用。
4. `register_frontend_demo`：登记纯前端 Demo 清单。
5. `record_verification`：追加验证尝试、证据、环境和限制。优先用`verifications`数组按阶段批量提交，一次事务/一次revision；失败整批回滚，单项`verification`仍兼容。
6. `apply_feedback_route`：只路由用户明确提出的已确认行为/设计变更、范围扩张或暂缓；普通实现修正不得调用。
7. `request_gate`：检查条件并创建一次性本机用户确认页；它本身不会批准任何事项。
8. `record_progress`：登记计划与进度、继续修改、技术交付或暂停；不代替用户验收。
9. `record_decision`：追加实际用户需求决定或明确标注的AI建议，保存完整原话、来源、范围和替代关系；不代替签名验收。
10. `get_decision_index`：按范围分页读取有效决定、原始历史、反馈和计划；按需检查本地链接或导出当前页Markdown，不覆盖人工说明。
11. `record_version_snapshot`：保存明确选择的源码、设计、证据字节，关联目标/迭代及可用Git元数据；不自动提交Git。
12. `get_version_snapshots`：默认核验清单和保存内容，报告所选文件可恢复范围及损坏情况。
13. `restore_version_snapshot`：核验后恢复到项目之外的全新目录，保护当前源码、共创状态和Git。
14. `record_git_version` 核对本地 Git 已提交的版本，登记起点或已测改动。使用 `get_decision_index(view="git_versions", scope="project")` 查看项目的版本日志。

## 分层读取与上下文完整性

- `get_workflow_state(detail="summary")` 是默认短状态，适用于咨询和写入回执；不自动加载要求全文。
- `detail="working"` 返回所选目标的要求、授权、全部已登记反馈、当前设计和Demo引用、相关计划及有效决定。`full` 兼容为同一工作投影，不再表示整个项目历史。
- `maxChars` 默认48,000，范围1,000–64,000，约束记录正文；少量状态元数据和续读指令另计。超长内容转为 `pendingReads`，只有 `contextComplete=true` 才可直接复用 `reusableContextHash`。如手动补齐全部分页和分片且上下文仍在，可使用该轮 `contextHash`。
- 历史使用 `get_decision_index` 的 `view` 和 `scope`：默认 `effective/current`；`decisions`、`human_decisions`、`progress`、`feedback`、`definitions`、`events`、`goals` 保留原始记录。`plan/project` 读取完整路线图，`candidates/project` 读取候选目标。指定 `goalId` 可读取旧目标。
- 页用 `nextCursor`/`nextRead` 继续；单条过大用 `recordRef.readRequest`，依序拼接 `recordContent.content` 并核验SHA-256。游标绑定项目、目标、视图和revision；原文变化时旧分片校验失败，需重新读取。
- 当前目标的反馈没有自动失效语义，不能只保留最后一条。最新进度仅为检查点，不能当作全部问题的关闭清单。阶段、候选目标及下一步提示都不产生授权。
- 默认只返回JSON；`format="markdown"` 才额外生成当前页Markdown。`validateLinks=true` 校验整个所选范围中的登记决定（含历史），返回 `validationScope`，不是仅校验这一页。

读取不迁移、不裁剪保存数据。旧服务/CLI未指定 `detail`/`view` 时保留原有完整导出行为。读取参数和操作示例见 [Skill读取说明](skills/co-creation-workflow/references/reading-state.md)，本次验证见 [升级记录](docs/上下文分层读取升级-20261010.md)。

## 决定与版本追溯

Git 版本记录写入 `project.gitVersions`。产品改动传当前目标 ID，独立维护传 `goalId: null`。每条记录含完整提交号、父提交、项目在仓库中的位置、说明以及实际验证。Git 写入成功后，若共创日志遇到版本冲突，用原提交号补登即可。已录入的相同请求返回原记录。开发用 CLI 同样支持 `record-git-version --project-root <绝对路径> --input <JSON文件>`。

决定存于`project.decisionRecords`，沿用revision、事件哈希链和原子备份。必须提供实际来源、完整原话和项目/目标范围；新决定通过`supersedes`替代同范围旧决定，旧记录不修改。AI建议单独登记和显示，不能替代用户决定；由AI登记的需求决定不是签名人工验收。插件只能校验声明结构，不能独立证明聊天来源，所以不得编造原话和引用。派生索引与详细人工文档分开保存，既有记录不自动迁移。

版本快照保存**明确选择的文件字节**，上限为2,000个文件、128 MiB，存于既有`共创/`或`.co-creation/`下的`snapshots/`。登记关联目标、迭代、设计、证据及Git提交信息；Git信息只读，不等于已备份完整仓库。交付时应选择能支撑承诺恢复范围的文件，并注明未包含的依赖。默认查询核验保存内容；仅`SELECTED_FILES_RECOVERABLE`表示所选文件可恢复，未核验或损坏时不作承诺。快照不收集密钥、原始音频、名单、课堂账本或业务数据库，不能替代独立备份。

恢复只写入项目外的全新目录，拒绝已存在目录及路径重定向，不覆盖当前工作树、不重置Git、不迁移共创身份。缺失的旧版本不能用当前文件冒充。两项功能均不增加人工门禁，不影响旧签名事件和验收策略。

源码端维护CLI使用同一服务与revision检查，不依赖当前对话已加载的旧MCP进程：

```powershell
node scripts/traceability.mjs record-decision --project-root "D:\projects\example" --input "D:\work\decision.json"
node scripts/traceability.mjs decision-index --project-root "D:\projects\example" --output "D:\projects\example\共创\决定索引-自动生成.md"
node scripts/traceability.mjs snapshot --project-root "D:\projects\example" --input "D:\work\snapshot.json"
node scripts/traceability.mjs versions --project-root "D:\projects\example"
node scripts/traceability.mjs restore --project-root "D:\projects\example" --input "D:\work\restore.json"
```

决定JSON包含`kind`、`summary`、完整`userMessage`、`source: {type, ref}`、`scope: {type, goalId?}`、`supersedes`及`artifactRefs`。快照JSON包含`label`与实际`sourceRefs`、`designRefs`、`evidenceRefs`，可指定`goalId`；恢复JSON包含`snapshotId`和项目外全新`targetDirectory`。每条命令可显式传`--project-id`、`--goal-id`；写命令可传`--expected-revision`，省略时读当前revision后执行。CLI不凭空取得业务授权。

`decision-index`默认只输出结果；显式`--output`要求绝对`.md`路径，只能新建文件或更新带插件自动生成标记的文件，手工索引不会被覆盖。生成索引不直接更改`AGENTS.md`、目标日志或人工说明。完整规则见[记录规范](skills/co-creation-workflow/references/records.md)。

## 低 Token 状态输出

默认 `get_workflow_state` 返回短状态，写工具返回短回执；工作要求用 `detail: "working"` 读取，`full` 仅为兼容别名。工作投影包含当前要求、反馈与相关有效决定，历史日志按索引另读；超过预算时按 `pendingReads` 补齐。项目计划位于 `structuredContent.data.project.plan`，决定索引和版本查询读取各自结构化字段。

短状态保留目标指纹、迭代、阶段、验证状态及下一步。完整读取工作要求并补齐续读后，才可在上下文仍保留时复用 `knownContextHash`；不能缓存未读全的短摘要。上下文丢失或相关要求变化时重新读 working；普通验证 revision 不强制重发未变要求。验收前仍核对当前 revision 与条件。

当前展示协议为 `summaryVersion: 3`；依赖旧完整返回字段的客户端应显式使用工作读取并检查结构化结果与续读信息。源码、注册源和实际安装包需分别核对；安装更新不热替换当前对话已经加载的 Skill/MCP。新对话加载新版，当前对话需显式重读变更后的技能，不能声称现有进程已自动更新。

完整目标、事件、签名、门禁依据和文件哈希仍保存在项目内的审计状态中，但不会在每次 MCP 调用时原样返回给模型。`get_workflow_state` 和所有写工具只返回完成下一步所需的精简状态、中文说明和写入回执；`includeEvents=true` 也只提供最近 20 条事件的元数据，不返回事件正文。这样不会改变 revision、哈希链、签名或人工确认规则。

服务器公共说明保持简短，完整流程规则由随附Skill按需提供，避免同一长段说明随十三个工具重复进入上下文。

`apply_feedback_route`不是修改日志。调用方必须提交与分类相匹配的`intentChangeBasis`；缺失或错配会在写入前返回`FEEDBACK_ROUTE_NOT_APPLICABLE`。修Bug、测试失败、Mock或测试数据调整、重构、验证修正，以及为了满足既有目标/设计/验收条件所做的实现调整，均直接处理，不创建反馈事件、不增加迭代、不使旧证据失效。

## 旧目标 v1–v3 的兼容流程

以下历史流程只适用于已保存的旧目标。本节“新策略UI1/UI2”分别指当时的v2/v3，不适用于当前默认v4；新目标遵循上文的计划日志流程。

所有适用人工节点统一采用：先展示可体验成果 → 用户可直接要求修改 → 用户明确索要本次验收页时才调用`request_gate` → 用户在页面上决定。展示成果不创建token、不锁进门禁，也不反复询问是否验收。内部检查不询问、不生成页面。

未明确索要前不创建验收页面、令牌或验收链接，不持续查询确认状态。可体验的Demo/产品入口不受此限制。“继续”“好的”、沉默、其他阶段请求及修改流程的要求不能替代本次明确索要；失效页重发也遵循本规则。

工具新增必填`pageRequest: { explicit: true, userMessage: "用户实际原话" }`；缺失时不会生成页面或写入事件。原话保存在创建/重发事件的门禁记录中，短回执不回显。原话由AI提供，工具只能检查声明结构，不能独立验证聊天来源或判断所有自然语言是否明确授权；真实原话与语义判断由Skill约束。页面创建请求不代表用户接受成果，正式验收仍通过本机页面完成。

```text
读取状态
  ↓
定义当前小目标 → 用户确认目标
  ↓
UI 0级：直接实现和验证
新策略UI 1级：自动采用AI自主设计
  → 登记设计方案和已接受基线
  → DESIGN_REVIEW内部检查通过
  → Demo实现与内部验证
  → 正式实现和所有适用验证
  → 用户最终验收小目标
新策略UI 2级：
  设计来源随目标确认（有手稿则登记，否则默认AI设计）
  → 登记设计与轻量原型、内部UI检查
  → 用户一次确认DESIGN_DIRECTION
  → 自主实现与验证 → 用户最终验收
旧策略UI 1/2级及UI 3级：
  询问“用户提供原始手稿”或“AI自主设计”；已有和稍后绘制的手稿都在后续对话中直接拖入
  → 登记设计方案
  → 用户确认设计
  → 实现
  → 登记纯前端Demo
  → 完成当前等级的验证
  → 用户在浏览器运行并验收Demo
  → 用户验收小目标
  → 3级再单独决定是否升级正式UI基线
```

验证深度随UI影响等级递增：

- 1级：Demo可启动、无后端依赖、受影响状态、视觉一致性。
- 2级：在1级上增加交互流程、响应式布局和基础可访问性。
- 3级：在2级上增加代表性页面回归，且候选UI基线必须另行获得用户批准。

已存在正式UI基线时，1、2级设计必须引用当前基线的同一份内容哈希；否则设计确认门禁不会放行。

新策略1级另要求`DESIGN_REVIEW`验证，使用`record_verification`登记自检证据。只有方案和基线齐全、检查通过后才进入实施；自检绑定当前迭代及设计资料哈希。Demo仍须共享正式组件、使用虚构数据、无外网，并保留当前等级和目标显式要求的全部检查。通过后继续正式实现与功能验证，再提交最终验收。

短状态和完整详情都返回`gatePolicy`，明确显示设计来源、设计/Demo检查方式和人工门禁清单。内部检查保持`designApproved=false`和`demo.accepted=false`，不伪造用户签名或决定。目标首次建立时冻结`gatePolicyVersion`；旧字段缺失时按v1解释，修改旧草稿也不写入新策略。新目标草稿修订沿用其版本，并按重新确认的UI等级选择对应流程。策略字段纳入新目标指纹与确认依据，旧目标指纹保持兼容。

设计、Demo变更默认使旧检查失效。v3的Demo替换可附`changeImpact`：只复用已有依赖文件与证据哈希均未变化的通过项，且禁止复用UI与设计检查；没有影响证据或依赖清单则全量重验。UI2普通修改保留已确认方向，明确REDESIGN才重新确认方向。缺少真机证据不冒称通过，但其他独立工作可继续；最终验收仍需全部必需项通过。

## 统一模式与记录

`hooks/hooks.json`只调用短模式路由，不注入第二套工作流；模式按项目路径和会话隔离。默认自主静默，明确开启时进入共创；旧会话模式可从旧插件数据目录只读导入，现有workflow继续作为目标权威。关闭旧插件不是退出项目模式，不删除其文件/会话记录。状态查询和普通继续不重复输出模式卡。

统一Skill包含原插件的目标组织、设计输入、原图保留、用户决定与AI建议分离、实现/验证/版本记录规范。记录模板按需读取，遵循项目已有索引结构。`node scripts/render-workflow-summary.mjs --project-root <绝对路径>`只读生成短快照，不修改状态或历史日志。模式钩子数据保存在插件数据目录，不写产品workflow。

安装包的`.mcp.json`使用插件相对工作目录启动自包含`dist/server.mjs --multi-project`，不再含任何KDL绝对路径。安装时无需在各项目下载依赖；源码开发依赖在构建时打包。

3级目标的最终规范有时需要在多轮Demo修改并完成成果验收后，才能依据最终实现整理完成。此时 `update_ui_context` 只允许在正式基线决定之前补登一项新的 `candidateBaselineRef`；不能同时修改手稿、设计方案、UI等级、受影响页面或既有验收证据。补登只更新候选引用，正式基线仍必须经过独立的 `BASELINE_PROMOTION` 人工确认。

## 状态文件

MCP 运行后的流程状态只在目标项目内写入：

```text
共创/                   # 老项目继续使用已有 .co-creation/
├─ workflow.json
├─ workflow.json.bak
├─ workflow.lock        # 仅在极短写事务期间存在
├─ evidence/
└─ snapshots/           # 显式选择的文件内容与清单；独立备份仍需保存
```

`workflow.json` 同时包含当前投影和逻辑只追加事件。每次写入都有整数 revision、事件哈希链、临时文件、fsync、原子替换和备份。工具引用的原项目文件只读；版本快照写入插件自己的保存目录，恢复仅写项目外的全新目录。

确认页的HMAC密钥单独保存在项目外的本机用户数据目录，不会写进项目状态或显示在页面中。

## 用户确认页

`request_gate` 会返回一个仅绑定 `127.0.0.1` 的一次性 URL。页面显示目标、范围、UI影响等级、验收条件、验证环境与限制、Demo/设计哈希和“这次验收不证明什么”。Demo门禁还会显示已登记的HTML入口证据、启动说明、待测状态和目标屏幕。最后由用户点击接受、退回修改或暂缓。决定使用项目外本机密钥做 HMAC 签名。

这能阻止普通 MCP 工具直接冒充用户验收，但不是 Windows 账号级安全系统：拥有同一账号任意代码执行权的恶意程序仍可能攻击本地进程。

## 源码运行与验证

源码修改后先构建自包含运行文件，再测试、更新安装。新版本需要在新任务中加载，当前任务不会热切换已经启动的MCP进程。

```powershell
npm test
npm run check
node dist/server.mjs --multi-project
# 兼容已有固定项目配置（不得传另一个项目的projectRoot）：
node src/server.mjs --project-root "D:\projects\example" --project-id "example"
```

这些命令用于开发调试STDIO；正常由已安装插件启动。`npm test`先重新打包；发布包包括`dist/server.mjs`，不依赖开发机的node_modules。源码测试与独立安装包验证不能替代新Codex任务的实际加载。

## 明确不做

- 不修改 `AGENTS.md`、项目计划或 `AI共创开发日志.md`。
- 本地提交由 Codex 通过宿主的 Git 命令执行；MCP 服务负责核对提交对象并登记。测试、远端推送及部署使用各自的项目入口和授权。
- 不自动判断 UI 是否美观。
- 不读取音频、课堂账本或分析结果。
- 不参与 KDL 课堂现场采集。
- 不做云同步、账号体系、多人并发合并或跨项目看板。
