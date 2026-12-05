# 采集协作后端接口与恢复基线

## 2026-10-20：新增老师与账号密码登录

新增老师管理沿用同一成员 ID、角色、课堂和 TGMD 归属；不为 TGMD 另开账号体系。新凭据、会话和幂等回执位于原 `online-classrooms.sqlite` 三张附属表，原成员 JSON 不改写。公共 JSON 类型见 [teacher-account-contracts.ts](../contracts/teacher-account-contracts.ts)，协议为 `kdl.accounts.v1`。

| 方法与路径 | 输入与结果 |
| --- | --- |
| `POST /api/auth/login`，兼容别名 `/m025-login` | `{username,password}`；成功 `{ok:true}` 并设置原 `kdl_team` 的 Secure/HttpOnly/SameSite=Strict Cookie，不返回令牌或密码。失败统一不区分账号不存在、密码不正确或已撤销。 |
| `POST /api/auth/logout` | `{}`；须原有效会话、同源与 CSRF；撤销当前密码会话并清 Cookie，不删除本机业务资料。 |
| `GET /api/online/accounts` | 仅管理员；`{protocol,accounts:[{id,displayName,role,username}]}`，旧账号未设密码时 username 为 null。 |
| `POST /api/online/accounts/commands` | 仅管理员；`{operationId,command,payload}`。`createTeacher` 为 `{displayName,username,password}`，固定建立 observer，不接受 role；`setCredentials` 为 `{memberId,username,password}`，保留原身份/姓名/角色。结果 `{protocol,operationId,account}`，无凭据。 |
| `GET /api/online/accounts/operations/:operationId` | 当前管理员核对自己原操作；返回 `{protocol,operationId,outcome:'confirmed',account}` 或 `{protocol,operationId,outcome:'not_found'}`；只读，不重置密码或创建账号。 |

用户名 3–32 位，正则 `[A-Za-z0-9][A-Za-z0-9_.-]{2,31}`，trim 并小写后唯一；姓名 trim 后 1–80 字符；密码 8–128 字符、不截短、拒绝控制字符。新管理写请求保留 Cookie、CSRF、同源及原 HTTPS 请求头准入，最大 4096 字节；登录 JSON 最大 2048 字节，另有限速和有界密码计算并发。成功后才发送 Cookie。认证查询只读，不偷偷更新活跃时间或清理会话。

密码设置/重置提交后，该身份的旧密码会话和旧个人链接失效；未设置密码的旧账号入口继续。原 `/m025-connect` 仅交换旧成员凭据，不接受新密码会话令牌。纯兼容入口及独立停写核验使用只读 SQL 身份投影，不能绕过已停用旧链接或漏掉新老师。维护准入、提交前可信会话及管理员角色均在异步密码计算结束后重新核验。

创建账号、姓名/observer 身份、审计及回执同事务提交；设置密码也同事务增加凭据版本、撤销会话并保存回执。同 actor/operationId 重投需要原命令、原非敏感字段与原密码慢哈希一致，只返回原回执，不再次重置更晚的新密码。浏览器恢复只保存 actor/operationId/command/可选目标 ID，不保存姓名、用户名、密码或哈希。未知结果先核对；`not_found` 不表示迟到原包绝不会完成，重试仍须原号和服务器约束，不盲目换号创建。

新身份已纳入一致备份的资料所有者引用校验，凭据/会话/回执关系须有效；旧库无这三张表继续兼容。恢复包仍属于私有敏感备份，按原隔离/停写/接管流程处理，不自动发起登录、转写或收费。实施与验证记录见[本轮报告](../../docs/fusion-plan/新增老师与账号密码登录-实施-20261020.md)。

以下按原批次保留恢复说明；涉及登录方式时以上述增量规则为准。

2026-10-18 iteration75新增 `POST /api/online/commands/reconcile`（默认HTTPS与Nitro共用）：请求体为原始课堂命令的完整 `operationId/expectedRevision/command/payload`，沿用原账号Cookie、CSRF、同源和JSON准入，不接受客户端指定actor。返回 `kdl.online.command-resolution.v1`、可信actor、原operationId/command/payload与outcome。`confirmed`附原 `kdl.online.v1` response；仅查回执，不再次执行命令或调用访谈/提醒成功钩子。原账号权限和载荷签名必须匹配；管理员降权后不泄露原管理结果。原先捕获准入回执只证明历史接纳，不是再次录音许可。

`unknown`表示没有找到回执，不等于失败。只有完整合法且属于本人的 `reportPresence` 可在与执行命令相同的SQLite事务中封存缺失原请求，返回 `retired`。封存沿用原receipts数组，保存 `retiredPresence:true` 和 `retired-presence-v1:` 前缀签名，不伪造成功response、不改业务状态、不增加workspace revision。前缀与正常命令签名必不相等，实际保留的旧运行核心也会拒绝迟到旧包（409），不会经成功钩子调度任务。库表/schema版本及原回执不变；不得删除这类封存记录。新调用只在确认/封存已可靠写回浏览器日志后，才可用新操作号报告当前状态。

前端仍使用原journal/slot；核对先于载荷冲突判断，解决阶段切换与定时在线报告被旧请求相互堵塞。刷新后进入观察的正常报告自动核对原pending记录，消息内手动“读取当前状态”也会结清可确认记录。网络/权限/协议/持久确认失败、旧服务器没有此能力时保留原记录并阻断替换；不会通过清缓存、换ID绕过未知结果。除在线报告外，缺失回执继续unknown；未知录音/观察准入不自动重发，核对到历史成功也不得作为开麦授权。原普通命令仅沿既有显式恢复语义处理；收费任务政策不变。

2026-10-18组件与助手批新增[访谈分段转写与首文保存协议](interview-live-transcription.md)：同一麦克风原音保存、约8秒独立WAV、原ASR持久票据、原访谈命令与首文ACK。同一 `POST /api/online/interviews` 新增 `addAsrTurn`，ACK的来源核验扩展至访谈首文；下文早期批次关于首文入口和共享资料的说明保留其当时范围。`connect.durable`为增量能力字段；旧内存ASR继续支持原短观察，但不接受新的访谈分段收费请求。未连接时完整原音仍保存，不自动启用实际供应商或预算配置。

2026-10-18组件统一批新增[在线选卡实时同步协议 v1](selection-sync-v1.md)：两条只读快照/SSE接口、原课堂库两张同事务附属表、应用级增量订阅与明确旧服务兜底。原命令/operationId/预算规则保持；新增持久恢复身份只隔离旧游标，不解除维护或恢复权限。默认HTTPS与Nitro复用同一受认证流端口，原业务表与JSON不改写。

2026-10-18第6F批在独立维护 HTTPS 监听器增加浏览器认证停写，不改变本文件原业务路径、DTO、公共类型、原操作号、预算与收费重试规则。默认不启用控制跨源连接；私有宿主显式配置后仅允许同主机另端口的精确 HTTPS origin。浏览器继续使用原七库及两个恢复日志；独立身份/备份暂存与持久拒写标记不改变原库版本。

维护协议：POST `/maintenance/challenge` 仅收 `{participantId}`，同时核对原成员 Cookie、精确 Origin 与预登记配置档公钥；返回一次性挑战，绑定 controller、原 profile/member、原轮次/清单与命名空间。POST `/maintenance/hold` 接收 `{participantId,challenge,localEpoch,snapshotSha256,signature}`，签名覆盖完整挑战与原备份原字节 SHA，响应保持 NDJSON 活连接。首条 `HOLD_CONNECTED` 仅表示此浏览器已接入，不等于全清单通过。浏览器在连接前持久保存原备份及拒写，失联、刷新和重开监听器均不自动解锁。

原 supervisor 实际退出且恢复租约核验通过后，POST `/maintenance/recovery-challenge` 可返回 v2 挑战，增加旧 controller/轮次/清单、本地 epoch、原备份及 transition 摘要。客户端须显式核对新维护轮次，保留旧拒写链及原备份；普通 v1 重连不能悄悄换轮次。新轮次接管成功后仅由原活控制流发送 `RELEASE_AUTHORIZED`，绑定原资料、当前发布包和代次；客户端明确结束才解除拒写。保存的 JSON、旧回执、PID 或超时均不是解除权限。控制监听器不提供 ASR、业务写入或自动退休接口。具体字段与检查以 [发布流程](collection-release.md) 及 [第6F报告](../../docs/fusion-plan/M028-Nuxt第6F批停写备份接管与详情修复-20261018.md) 为准；本批没有切生产或新增真实费用。

2026-10-18第6D批接续[停写核验与阻断收尾](../../docs/fusion-plan/M028-Nuxt第6D批停写核验与阻断收尾-20261018.md)：不新增HTTP业务接口，不改原请求/响应、公共契约、schema、操作号或费用规则。维护中的Nuxt启动进入只读页面，保留原epoch、scope及未知参与者，不自动建立业务runtime、补传或重试ASR。私有CLI增加stop-status/stop-verify及完整脱敏名册输出；原实例ID与实际租约对应，外部SQL逐资源核验，未接协议旧页/离线设备/任意外部文件写者仍阻断。返回JSON仅为历史核验记录，不授予当前活权限，生产保持阻断。

2026-10-18第6C批接续[旧客户端、离线设备与外部写者纳管](../../docs/fusion-plan/M028-Nuxt第6C批旧客户端离线设备与外部写者纳管-20261017.md)。本批不增加HTTP业务接口；原首文ACK、原操作号、权限和费用规则保持。私有维护工具增加持久名册、只读预检和部分联合资料包；同轮名册/设备快照/后端原音首文/外部SQL副本分别核验，客户端JSON不授予服务器停写证明。未接协议的旧页面、离线设备或外部文件写者仍阻断全系统一致声明，生产选择仍阻断。

新版Nuxt启动与新加载旧入口会登记本浏览器档案，名册独立于原九库；原库版本/键/索引不变。维护意图跨重载保留、原保存继续收尾，未决不重开麦克风或重发收费。旧授权/旧部署入口命中已管理状态目录时返回本地错误`LEGACY_WRITER_MANAGED_NAMESPACE_UNSUPPORTED`，保留未管理原配置；不能绕过原准入继续写同一命名空间。这是显式维护状态下的拒绝，不修改日常业务响应格式。

2026-10-17第6B批新增[安全停写、首文确认与一致备份](../../docs/fusion-plan/M028-Nuxt第6B批安全停写首文确认与一致备份-20261017.md)。旧入口/业务API/库格式保持。显式初始化维护协议后，受控宿主、worker及Store持真实租约，先停新准入再结算原活动，排他锁持续到备份结束；新请求返回503 `COLLECTION_MAINTENANCE_BUSY`、`automaticRetry:false`。旧JS、其他设备与目录外共享预算未知时全来源证明阻断，生产选择仍阻断。

新增POST `/api/m014/ack`（同源、团队成员认证、正文上限metadataBytes+512）：`{operationId,ticket,metadata,materialId}`，metadata保原14字段。仅持久ASR+共享资料已配置时可用；当前成员须有原票据与材料权限。服务端交叉核对原ASR结果、原音BLOB/来源及原首文，持久回读返回`{ok:true,ack:{schema:'kdl.asr.first-text-ack.v1',scope:'server-material-saved',browserLocalSaved:false,…}}`。回执绑定原owner/operationId/ticket/materialId/classId及metadata/result/text/source/materialSource/firstTranscript哈希、字节数、MIME、材料版本和确认时间。重复原意图回原确认；改参数拒绝。无新quota/provider/派生/删除，不能凭客户端saved声明确认。外层HTTPS原权限/到期规则保持；新增确认不绕过旧到期规则。旧服务404保留未确认，原同步继续，不能reserve/upload绕过。浏览器原命令/首文保存证明与该服务器证明分开。

2026-10-17第6A批新增显式`KDL_ASR_DURABLE=1`团队运行模式，详见[转写持久恢复与安全停写](../../docs/fusion-plan/M028-Nuxt第6A批转写持久恢复与安全停写-20261017.md)。默认内存入口不变；新私有日志不改原业务库或浏览器格式。已持久化的原任务可在新实例通过原recover接口，凭当前成员、原ticket和完整原metadata只读核对；快照保原metadata.instanceId，新connect仍返回新实例及新nonce。旧nonce不恢复，恢复不reserve、upload或allow，不消费新次数。重启未决任务封存为not_sent/unknown，不自动重发供应商或退款；成功先持久回读才对外返回成功。停写在原次数预留前阻断新上传，在途处理及保存未完成时保留所有权，不将ASR静默扩大为全部写者静默或生产切版证明。

日期：2026-10-14。适用于现有Node原生HTTPS与SQLite采集协作后端，承接正在进行的Vue/TypeScript前端迁移。初版来源为用户“先做前3个吧，开始”；本次根据“逐步给采集协作后端引入TypeScript，保留现有运行入口，注意和正在迁移的前端保持兼容，Fastify先不引入”补齐共享约定。

本文件是前后端两个开发对话的共同入口。[请求、响应和命令详表](collection-backend-payloads-v1.md)记录具体字段；[公共类型](../contracts/collection-contracts.ts)供开发检查使用。本次文档修订和类型检查保留现有`kdl.online.v1`、`kdl.shared.v1`、`kdl.interview.v1`，不引入Fastify、不更换数据库，也不改变现有`.mjs`运行入口。

覆盖范围是采集协作接口，包含证据与课堂提醒，以及第4E批的ASR浏览器接口接入边界。ASR供应商协议、`/api/fusion/`网关及独立Python分析服务仍按各自协议；本文件不代表全系统接口已逐项核验。

## 与当前前端的关系

2026-10-17第5批增加[统一发布/回退工具](collection-release.md)，不增加或改写业务接口。新托管入口完整核验前端/API/worker包后启动，显式接入Nuxt stage；同一HTTPS宿主可切换兼容Nuxt发布快照，并保留旧页面资源，不重建ASR管理器或后台任务。`SELECTED`不代表`RUNNING`；生产自动静默证明尚未实现，选择入口明确阻断，不能把调用方布尔值当作全写者已停。

最小配对入口继续先GET `/api/fusion/session`；仅明确404/503不可用时GET `/api/online/session`。前者仍返回`{memberId,csrfToken}`，后者仍为`{protocol:'kdl.online.v1',member:{id,…},csrfToken}`；入口核对原DTO后只作内部投影。401/403、超时、网络错误、成功但非法响应不触发fallback；`/m025-connect` POST不自动重复。公共类型、原接口、数据库、操作号与费用规则保持。

2026-10-16：前端按Nuxt、Vue 3、TypeScript和Pinia统一迁移，Vite由Nuxt管理；工作台、路由与卡牌已接入，第2A批接入独立TS媒体和原观察库仓库，第2B批继续迁移录音界面、采集状态与分块恢复。实际进展以[MCP working及当前状态](../../../项目当前状态.md)为准；批次边界见[第2A批](../../docs/fusion-plan/M028-Nuxt第2A批短观察媒体与仓库迁移-20261016.md)与[第2B批](../../docs/fusion-plan/M028-Nuxt第2B批录音状态与分块恢复-20261016.md)。统一列表不等于将本地课堂转换为在线课堂；本地数据继续走原本机存储，在线请求保留课堂、作者和来源身份。

第2B批的短观察分块日志属于浏览器私有恢复资料，不是共享材料接口的新协议。只有正式原音保存、验证及回读通过后才进入原同步流程；恢复候选、取消意图和未知尾段不能当作已上传材料，也不能因为Nuxt导航或刷新自动重新提交收费转写。日志库独立，原七库格式与本文件的线上字段、来源身份、权限及幂等约定保持。

每批后端工作前读MCP working和前端最新进展；接口变更前核对新版[api.ts](../frontend-pilot/src/api.ts)、[contracts.ts](../frontend-pilot/src/contracts.ts)及旧版调用。检查入口保存受测文件哈希；前端并行修改导致哈希变化时，本次结果不能充当新文件通过。

2026-10-16第2C批已将短观察转写、任务恢复和首文存储服务迁为独立TypeScript，详见[本批范围与验证](../../docs/fusion-plan/M028-Nuxt第2C批转写与任务恢复-20261016.md)。任务仍在原`kdl-m014-tasks-v1`，首次文字仍在原观察库；两个库依靠原command/operationId与receipt恢复，不宣称跨库原子性。`/api/m014/connect`、`/api/m014/recover`与`/api/v1/asr/jobs`继续原协议，不并入在线资料JSON协议；未知发送只核对原ticket/原metadata，重新连接不生成新收费任务，恢复分块仍不自动ASR。公共线上类型、后端接口及包版本本批保持。

- 后端公共类型描述线上请求和数据；访谈响应本批只声明当前消费端所需的投影，尚未建模的供应商、证据和跟进字段保持unknown。前端`contracts.ts`也包含页面投影类型和运行时检查，不能直接当作完整服务器响应说明。公共类型仅通过`import type`复用，浏览器不导入后端Store、Node模块或密钥配置。
- 2026-10-16第3B批：Nuxt使用[统一同源传输](../frontend-pilot/src/services/http-transport.ts)。`ApiClient`仍区分JSON与`binary:true`读取，原音PUT由独立TS[短观察同步](../frontend-pilot/src/services/material-sync.ts)与[访谈同步](../frontend-pilot/src/services/interview-sync.ts)发送原字节，保留原MIME、哈希和来源校验。不能把Blob传入JSON body。旧入口继续默认旧工厂。
- 第3B批当时保留课堂提醒的旧DOM呈现；第3C批已改为同根Vue呈现，Nuxt继续注入[持久提醒命令](../frontend-pilot/src/services/guidance-commands.ts)，经同一个传输层，显式识别`schema:kdl.guidance.v1`并核对课堂、成员和当前上下文。ASR的page nonce、线上CSRF仍只在内存，由各自客户端提供，不能写入命令日志。
- 请求取消、超时或页面切换不能证明服务器未提交。页面清理过期读取，业务写入按回执核对与幂等规则处理；不得以自动重发替代核对。

### 第3C批页面与运行归属

2026-10-17：在线观察、完整访谈、提醒、设置及本地导出使用同一个Nuxt/Vue应用，独立TS运行和会话装配负责打开、恢复和关闭。后端继续由现有Node入口提供，原共享JSON、二进制原音、CSRF、版本、来源和权限协议保持；本批没有把业务API搬入Nitro，也没有引入Fastify或worker。

页面只调用已有唯一命令、转写、同步和导出服务，不在Vue挂载或导航时另建任务。销毁先中断并等待原音/任务收尾，再关闭属于该实例的仓库；相同本机会话重入等待原实例，不借用新登录的凭据。采集结束结果未知时保留原captureId/operationId；明确拒绝后，仅显式核对原占用再另起结束操作，不能重放录音准入。普通原话补传仍可能按后端既有规则调度派生，不承诺补传全免费。

接口类型和后端源码本批保持；技术检查与实际费用、真机、生产切版、用户验收分开记录。详见[第3C批报告](../../docs/fusion-plan/M028-Nuxt第3C批页面壳与运行装配迁移-20261017.md)。

### 第4A批课堂TS与Nitro接管

2026-10-17，M028 iteration54：会话、工作台、课堂详情及全部16种课堂命令实际迁入独立TypeScript核心，真实Nitro handler接管这四类原根路径；见[第4A批报告](../../docs/fusion-plan/M028-Nuxt第4A批课堂协作后端迁移-20261017.md)。原`.mjs`运行入口和导出保留为薄兼容入口，SQL格式、`kdl.online.v1`、字段和状态码不变。页面仍在`/app/`，API仍在`/api/online/`；`/app/api/online/`不是新接口。

原HTTPS边界先验证TLS、Host、重复原始头、精确路径、Cookie、CSRF、Content-Length和reader限额，再把同一个Node请求交给真实Nitro listener。身份/Store由同产物私有WeakMap绑定，不能通过HTTP头传入；错误继续采用原映射。只有显式`KDL_CLASSROOM_NITRO=1`并启用原team+online时装配Nitro，不自动发布、重启或切换原服务。

同号回执、权限重验、reportPresence不增版本、旧录音准入失效和命令成功后原访谈/提醒钩子语义保持。钩子仍可能按既有授权调度派生，回执重投不创造新的收费重试代次，不能称所有请求免费。共享资料/访谈/证据/提醒/ASR其余接口及唯一执行器仍为原实现，不在Nitro中另开Store或任务pump。

实际TS源码经固定严格编译生成ESM，后端检查、Nitro构建及生产loader核对源码/产物配对，拒绝陈旧或缺失生成文件。首期加载需要配套源码；不是源码外独立部署包，也不替代真实资料备份、任务排空和费用核对。公共协议类型本批保持，网络输入继续运行校验。

### 第4B批共享资料TS与Nitro接管

2026-10-17，M028 iteration55：共享资料列表、详情、来源登记、原音PUT/GET、首次文字与修订七种原方法/路径由独立TS Store/API/应用服务及同一真实Nitro handler接管；见[第4B批报告](../../docs/fusion-plan/M028-Nuxt第4B批共享资料后端迁移-20261017.md)。`kdl.shared.v1`、原字段、SQLite两表/索引、字节、MIME、SHA、200/206/416及原错误不变，公共类型未改。原HTTPS准入及二进制发送端口仍唯一负责，不重新解析或JSON化原音。

来源仍核对原租约、作者、设备和本机会话，不要求租约仍活跃或课堂仍开启；原首文允许先于音频补传，不新增顺序限制。首次文字不覆盖，修订追加；同actor+operationId须原payload一致，返回当前最新资料。读取及同号重投重新核对当前加入和权限；管理员不绕过加入要求。

每次成功资料写入及相同重投由唯一TS服务调用原派生schedule，GET与失败写入不调用；原执行方继续按来源版本、任务和预算去重。失败或unknown任务不因换栈、重投、重启自动收费重试，新修订仍可依既有授权调度新派生。超时先查原captureId/operationId，不把未收到确认当作未保存。

仍用原`KDL_CLASSROOM_NITRO=1`显式装配，最新产物声明`classroom`与`shared-materials`能力；loader拒绝旧产物冒充新能力。原`.mjs`入口薄重导出唯一TS生成代码，默认运行安排不自动变更。访谈/证据/提醒/ASR其余API及独立worker留后续，不新增Fastify。本批不发布、切换真实资料或启用真实供应商。

### 第4C批访谈TS与Nitro接管

2026-10-17，M028 iteration56：访谈原十三种命令、列表、详情及分块音频PUT/GET由独立TS仓库/API/服务与同一真实Nitro接管，见[第4C批报告](../../docs/fusion-plan/M028-Nuxt第4C批访谈后端迁移-20261017.md)。原`kdl.interview.v1`、查询串、JSON1600000字节/单块16MiB、MIME、Range、错误和SQLite八表/索引保持；公共类型未改。原`.mjs`导出薄重导出，兼容入口与核心使用同一Store工厂和liveWorkers，不另开执行器。

来源补传仍按原segment/capture/作者/设备核对，关闭后原段可补齐；恢复开录另需原观察、活跃新租约和新段。首次ASR final仅已有后端事件方法写入，HTTP不新增该动作；手工原话与firstFinal分开。文字、身份、证据、提纲各核对自身版本和来源。成功命令同actor+operationId重投返回原保存的响应快照，重新核对当前权限，不能改为共享资料的“返回最新”语义；之后由读取接口取得当前访谈。

API和服务只分派；已有Store继续唯一负责分类/追问及原成功钩子、任务领取、idle/close和unknown恢复。读取、重投、接口换栈不自动重试failed/unknown；明确允许的失败重试继续显式操作。后端仍可能按原授权调度新上下文派生，不保证所有操作免费。声纹档案既有命令保留，但不新增云注册或真实数据上传。

原显式`KDL_CLASSROOM_NITRO=1`加载最新三能力产物classroom/shared-materials/interviews；旧手组runtime未声明访谈能力时仍使用同一TS服务。证据/提醒/ASR其余API与独立worker留后续，Fastify/Python不动，本批不发布或重启真实服务。

访谈发言自身的audio定位允许原`method:'manual'|'asr'`，与人工证据units的manual-only音频范围分开；两者保留原时间整数/正向区间检查，不能为接收ASR把证据校验一起放宽。第4C批修复原前端误用manual-only导致合法ASR详情无法读取的问题，首次ASR原文和manualOriginal来源继续独立。

### 第4D批证据与课堂提醒TS/Nitro接管

2026-10-17，M028 iteration57按用户明确授权接续[第4D批](../../docs/fusion-plan/M028-Nuxt第4D批证据与课堂提醒后端迁移-20261017.md)：证据四类原请求和提醒读取/命令两类请求迁入实际TS仓库、API/服务及后端提醒纯规则，同一Nitro产物追加evidence/guidance能力；原入口、数据、接口和前后端兼容保持，Fastify暂缓。实际验证结果以本批最终报告为准。

证据仍使用原1MiB JSON、180字符完整URL及kdl.evidence.v1；提醒仍用16384字节、720字符及kdl.guidance.v1。证据修订/分类为裸operationId/expected字段，不新增schema/action外壳；提醒四action仍在顶层，不改为payload。原HTTPS身份/CSRF/读取限额、错误message/状态码和精确路径保持。

两个原库的七表/两索引、来源和Unicode引用、人工证据/音频定位、任务/历史及回执签名不迁格式。两种回执重投均在原检查顺序下返回当前bundle/view，不能套用访谈历史response快照。证据open会pump原queued，提醒open及idle不主动pump；两个服务只dispatch，现有shared/课堂服务的原成功钩子仍是唯一调度边界。

唯一Store/liveWorkers与原预算jobId保持，outcome_unknown不自动重发、failed仅显式允许的retry；原迟到模型结果保留历史且不得覆盖人工当前依据。提醒只投影本课建议，个人分数不变；心跳/冷却不生成新收费上下文。独立worker、队列、ASR其余API、Fastify/Python、真实资料/费用、生产切版与真机/用户验收未由本批完成。

### 第4E批ASR接口与独立后台任务

2026-10-17，M028 iteration58：同一Nitro产物增加`asr`能力，实际TS协议、管理器、公平门、API与应用服务接管规范ASR流程。M025外层HTTPS准入和M014内层原安全边界继续负责身份、原始头、精确方法、限长、读体、上传诊断与响应过滤；Nitro通过私有请求绑定调用唯一宿主manager和grant表，不创建第二个管理器或供应商。详见[第4E批报告](../../docs/fusion-plan/M028-Nuxt第4E批ASR接口与独立后台任务迁移-20261017.md)。

| 方法与原路径 | 行为与原成功状态 |
| --- | --- |
| `POST /api/m014/connect` | 200；原ready状态或原课堂grant/page nonce |
| `POST /api/m014/recover` | 200；只核对原ticket及全部原metadata，不授权新任务 |
| `POST /api/v1/asr/jobs` | 201；保留原任务身份、代次、SHA和同号去重 |
| `PUT /api/v1/asr/jobs/:ticket/audio` | 202；原音校验、原dispatch mark与唯一原任务 |
| `GET /api/v1/asr/jobs/:ticket` | 200；读取原任务 |
| `DELETE /api/v1/asr/jobs/:ticket` | 200；按原任务阶段取消，已发送不等于费用取消 |

以上仍是`kdl.asr.v1`，不添加`kdl.online.v1`外壳。M014保持原JSON MIME要求；独立Bearer入口保持自己的鉴权、version和换行响应。connect为1024字节、reserve为4096字节、音频为4MiB，recover继续原metadata限长；reader、超时、公平调度和容量沿用原配置。全部14个metadata字段、7个任务身份字段及原owner/课堂/代次绑定保留。已连课堂用完额度仍可核对原grant/任务，新grant或reserve受原额度限制。原非文档suffix别名继续由同一TS服务兼容处理，不扩大Nitro路由匹配。

ASR票据、原音、结果与grant仍在宿主内存；重启后仍按原instance changed或unknown处理，不承诺跨重启恢复。recover不生成grant、不reserve、不上传、不扣新额度。音频或回执丢失只核对原ticket/metadata；原未知结果、取消或HTTP超时不触发新收费代次。已提交豆包后，后续查询的准入失效明确记为`unknown`，不能误报`not_sent`；Nitro与宿主的已知ASR错误经私有端口映射，原401/409/410/503等状态保持，不信任请求头或JSON伪造的错误对象。

证据分类、访谈指标提取、访谈追问与课堂提醒新增显式独立Node worker。默认`inline`保留原运行方式；`KDL_TASK_EXECUTION=external`使网页只准入、保存与排队，worker只领取已有queued任务。原业务库、任务号/操作号、原预算预占与结算规则不变；Web不因外置模式读取派生模型keyFile内容或构造派生供应商，ASR仍由原宿主管理。新inline与worker持有同机SQLite排他执行锁，停止先停领取、再等原结算；超时保留库/预算/锁与未决任务，强制终止恢复unknown而不自动重发或退款。

独立进程的配置、停止、独立构建包、首次从旧inline切换及恢复边界见[worker运行说明](collection-worker.md)。现有四文件关闭备份工具覆盖不变，完整备份要停止网页和worker并另保留证据/提醒/原预算与新增协调记录。未新增Redis、BullMQ或Nitro Tasks；队列产品仍待选型，Fastify和Python不在本批范围。公共浏览器类型、七库/version 1及两个恢复日志保持兼容。

### 第3B批浏览器命令恢复约定

新增独立`kdl-command-journal-v1/commands`，不升级原七库或更改线上协议。课堂命令、共享资料/证据修订、高级访谈编辑、明确的派生重试和提醒意图先保存原操作号、完整业务请求、版本、来源与状态，再发送。日志事务完成后仍须回读；同账号、业务、资源和动作只保留一个有效未决意图，不能用新内容覆盖旧请求。Cookie、CSRF、page nonce和密钥不进入日志。

刷新不会自动重发。课堂普通操作从“消息→待核对操作”显式核对并恢复；文字、证据和访谈修订从原编辑入口恢复。重放保持原号、原payload和原版本；不能把409刷新后的版本塞回旧请求。采集准入、个人开始观察和过时在线状态只读核对，旧回执不自动开麦；`finishCapture`可按原号结束原占用，不创建新准入。

收费/可能产生派生的未知请求只读原任务或来源，不能因为刷新或换页面生成新号。明确失败的显式重试还须核对当前来源、失败任务、权限与已受理历史。已有录音、转写、原音补传和访谈`onlineSync`日志仍是各自唯一事实源，不被网络层再次记账或投递。Fusion的拆分、复核和结课保存完整原请求与私人操作编号，线上body保持原样；来源、版本、操作者与效果不能精确证明时保留未知。

新扩展私有备份v2覆盖原七库和两个恢复日志，旧v1仍按原七库校验。新日志恢复前验证Schema、身份、活动槽唯一性、内容摘要及音频字节；测试恢复只写全新虚构目标。跨库一致性仍为`not-established`，没有生产覆盖恢复入口或全写者静默屏障；回退旧版前必须停止全部写者，核对未决操作并保留扩展私有备份。该浏览器备份不包含Cookie、所有localStorage或后端用量状态。

## 两个开发对话的维护规则

1. 每批开始、涉及接口的修改前、交付检查前，刷新MCP working并阅读前端进展。分别记录后端技术检查与前端流程结果，不推进另一对话的M028迭代，也不代替用户验收。
2. 后端对话维护路由、权限、保存、冲突、幂等和公共协议类型；前端对话维护页面、状态和适配层。本文件、字段详表、公共类型及`package.json`/版本锁属于共享文件：同一批明确由一方修改，另一方只读核对，避免互相覆盖。
3. 涉及双方的改动，先由负责该改动的对话写清请求、响应、错误、状态和迁移兼容方式，再核对旧调用和Vue调用；共同文件和消费端按约定分别实施。具体接口改变仍须在既有用户授权范围内。
4. 类型或文档遗漏的补充，按现源码修正并注明日期；本次补齐类型并不创造新接口版本。更改必填字段、删除字段、改变字段含义/权限/幂等规则或错误语义，应作为协议变更记录，提供旧前端兼容方式，不能只改一边或静默沿用旧版本。
5. 交付材料列出所读前端进展、实际检查的接口与消费端、受测文件哈希及尚未覆盖的环节。接口/类型检查通过与真机、云端、生产部署、用户验收分别记录。

## 公开接口

| 操作 | 方法与路径 | 协议与关键字段 |
|---|---|---|
| 登录及会话 | POST /m025-connect；GET /api/online/session | 登录仅token；会话返回kdl.online.v1、member、csrfToken |
| 工作台 | GET /api/online/workspace | kdl.online.v1、revision、当前成员、课堂摘要、按权限可见名单 |
| 课堂详情 | GET /api/online/classes/:classId | kdl.online.v1、revision、classroom |
| 课堂命令 | POST /api/online/commands | operationId、expectedRevision、command、payload；返回kdl.online.v1 |
| 资料列表及详情 | GET /api/online/classes/:classId/materials；GET /api/online/materials/:captureId | kdl.shared.v1、资料来源、首次文字、当前文字、version、修订历史、audioReady |
| 登记原始来源 | PUT /api/online/materials/:captureId/source | classId、deviceId及source；学生归属取后端预留分工，不接受调用方冒充作者 |
| 上传原音及首次文字 | PUT /api/online/materials/:captureId/audio；PUT .../transcript | 音频是原始二进制，长度/类型/SHA-256须匹配登记；首次文字textSource区分asr/manual |
| 修订文字 | POST /api/online/materials/:captureId/revisions | operationId、expectedVersion、text、可选reason；保留首次文字，追加修订 |
| 回听原音 | GET /api/online/materials/:captureId/audio | 原二进制及类型；单区间Range返回206，不满足范围返回416 |
| 访谈命令及读取 | POST /api/online/interviews；GET ...?classId=...&interviewId=... | 使用schema:kdl.interview.v1；命令须含schema、action、operationId、payload；列表只传classId |
| 访谈音频 | PUT/GET /api/online/interviews/audio?classId=...&interviewId=...&chunkId=... | 原始二进制；读取支持同一套Range；音频块按来源哈希不可覆盖 |
| 派生证据 | GET /api/online/classes/:classId/evidence；GET /api/online/materials/:captureId/evidence | protocol:kdl.evidence.v1、bundle或bundles；服务不可用与原始资料保留分开 |
| 证据修订及分类 | POST /api/online/materials/:captureId/evidence-revisions；POST .../classification | expectedSourceVersion、expectedRevision、operationId；分类retry与结果未知见详表 |
| 课堂提醒 | GET /api/online/guidance?classId=...；POST /api/online/guidance | schema:kdl.guidance.v1；命令为schema、operationId、classId、action，沿用既有适配层 |

具体请求字段、16种课堂命令、原13种访谈动作、各自返回对象及示例见[字段详表](collection-backend-payloads-v1.md)；本批新增 `addAsrTurn` 的字段见[访谈分段协议](interview-live-transcription.md)。登录成功仅返回`{ok:true}`，不含协议字段；其余成功响应按上表识别`protocol`或`schema`，不要一律要求`ok:true`或`protocol`。回听原音成功返回二进制，错误返回JSON；无效Range的416响应是空二进制及`Content-Range`，不能一律调用`response.json()`。

接口路径与方法继续采用现有白名单。身份来自认证Cookie，`actor`由服务器内部提供，不能放进业务payload。所有API请求要求`x-kdl-request: 1`及浏览器同源请求上下文；GET可不带Origin，写入Origin必须与配置入口一致，另须会话CSRF令牌。`GET /api/online/session`取得`csrfToken`，JSON写入的`Content-Type`必须为`application/json`，音频写入必须与登记的MIME字符串一致。浏览器负责生成Cookie、Origin、Sec-Fetch-Site及Content-Length等受限请求头，不在前端手工设置。缺失、撤销或失效Cookie返回401；无效CSRF/跨源返回403。

后端拒绝重复请求头、代理身份头、浏览器传入Authorization、Transfer-Encoding和Content-Encoding。GET不能带请求体或Content-Type。写入须有合法Content-Length，缺失为411，超过限制为413；共享JSON512KiB、课堂/访谈JSON1,600,000字节，短观察原音4MiB、访谈单块原音16MiB。JSON仍在运行时检查，拒绝重复键、非法UTF-8及原型污染键；TypeScript类型不替代检查。

管理员能管理课堂不等于已获该课原音权限：材料、访谈及相关派生读取仍要求已加入本课；受保护来源不可见时可能返回404。`role`或前端按钮状态不能替代服务器每次权限核对。

## 版本、状态与错误

| 版本字段 | 约束对象 |
|---|---|
| 在线响应revision、命令expectedRevision | 在线课堂Store的全局版本；多数课堂命令要求相等并增加1，不是单课堂版本 |
| reportPresence的expectedRevision | 仍须提供合法数值，但此命令不校验是否等于当前版本，也不增加全局版本；状态更新时间用reportedAt |
| material.version、修订expectedVersion | 单份短观察文字来源版本；登记为1，首次文字和每次修订增加1，上传原音不增加 |
| evidence.expectedSourceVersion/expectedRevision | 当前短观察来源version及独立证据bundle.revision，均不等于课堂全局版本 |
| interview.revision | 访谈会话变化计数；不是所有访谈动作的通用请求前提 |
| reviseTurn.expectedVersion | 指定turn.version |
| bindSpeaker.expectedIdentityVersions | 各turn.id对应的identityVersion |
| saveEvidence的三个expected字段 | 指定turn.version、turn.identityVersion、turn.evidence.revision |
| saveOutline.expectedRevision | 指定访谈outlineRevision |
| saveBaseOutline/voiceprint.expectedVersion | 基础提纲版本/声纹profile版本 |

资料列表`state`附`asOf`、缺原音/首次文字数量、尚未结束及状态未知成员。成员`pendingUploads`/`pendingProcessing`/`recording`可为null；超过60秒的上报变为未知，活跃采集租约仍可证明recording:true。null不能显示成0或“全部已保存”。资料`firstTranscript/effectiveText`为null表示未有首次文字；访谈人工首录`firstFinal:null`，保留`manualOriginal`，不得制造ASR文字。访谈缺块、待补原音与完整性用`missingSequenceRanges`、`missingSequenceCount`、`pendingAudioChunkIds`、`completeAudio`，不能只根据state:completed或一个已上传块判断全部原音齐全。

错误响应为`{ok:false,error:{code,automaticRetry:false,...}}`，错误`message`、`outcome`并非全部必填；不要求成功协议字段。按状态码及code处理，不能只匹配中文文本。

| HTTP状态 | 典型code及前端处理 |
|---|---|
| 400 / 411 / 413 | ONLINE_INVALID、ONLINE_MATERIAL_INVALID、ONLINE_INTERVIEW_INVALID、LENGTH_REQUIRED、TOO_LARGE；修正请求 |
| 401 / 403 / 404 | UNAUTHORIZED、CROSS_ORIGIN_NOT_ALLOWED、各域FORBIDDEN/NOT_FOUND；清理不可见的课堂/资料缓存并重新取得当前权限 |
| 409 | ONLINE_CONFLICT、ONLINE_RECORDING、ONLINE_CLOSED及各域CONFLICT/NOT_READY；读当前状态，区分版本变化、录音未结束、原音未齐，不自动改版本重发 |
| 429 | ONLINE_BUSY、ONLINE_MATERIAL_BUSY、ONLINE_INTERVIEW_BUSY或入口BUSY；保留本机材料，等待用户核对/重试 |
| 503 | 各域UNAVAILABLE/CORRUPT；保留原音，区分派生服务未启用与原音完整性问题 |
| 网络中断/未知结果 | 没有确认成功或失败；读当前状态、保留operationId及原请求，不推断未提交 |

派生证据`status:unknown`与任务`outcome_unknown`、访谈任务`unknown`和普通状态未知不是同一枚举；引用其各自域的字段。收费结果未知不得自动再次提交；`retryAllowed`或显式失败状态与当前授权也须同时核对。

## 保存和重复请求

- 音频返回成功前在事务中保存，并完成长度/类型/哈希与数据库回读检查；上传中断或写入失败保留尚未完成状态。短观察来源先登记，原音与首次文字独立保留。既有前端补传按source→audio→transcript；后端putTranscript当前未要求audioReady，不应把该前端顺序写成服务器强制限制。收费派生另行检查原音与来源是否已准备好。
- 同一原始来源重复登记不得改元数据；相同音频重复上传可核对原结果，不同字节返回冲突。
- 首次文字重复上传须与原值一致。后续编辑走版本化修订，不能替换首次文字。
- 业务写入响应丢失时保留operationId及原expectedRevision/expectedVersion，由用户显式核对或重试。相同编号但不同内容返回冲突。
- 课堂与访谈回执可以是原操作当时的结果快照；共享文字修订的同号重放返回当前material。成功重放后仍应读当前课堂/资料详情，不据旧回执自动恢复录音或当前分工。课堂命令回执签名是command+payload，访谈为action+payload；共享修订包含完整input，具体规则见详表。
- 发送未接受前原负责人继续持有学生；同时领取、接受及旧版本提交由后端事务处理。当前权限检查先于已成功回执重放。
- 管理员收尾停止新加入，未完成的个人观察仍可按既定规则继续或恢复；保存、补传、首次文字与收费派生分开。收费结果未知不自动再次提交。

## 关闭状态的数据快照与恢复

新增离线工具：backend/collection-recovery.mjs及scripts/collection-recovery.mjs。实际协作数据库要求Node 24，本轮在Node 24.19.0检查。

工具只覆盖四个文件：team-members.json、online-classrooms.sqlite、shared-materials.sqlite、online-interviews.sqlite。包括本次账号状态、课堂/分工/回执、短观察原音首次文字及访谈分块/来源。清单标明COLLECTION_FIRST_THREE_DATA_ONLY，保存每个文件的大小与SHA-256，核对SQLite quick_check和成员文件结构。

它要求调用方明确确认服务和数据库已关闭，并拒绝仍有WAL/SHM/journal的状态；不执行服务停止、重启、Git重置或覆盖已有目录。数据和备份目的地均须在仓库之外，拒绝链接、路径重叠、清单越界、额外文件及哈希不符。失败的部分副本没有完成清单，不能被本工具还原。目录和文件的Unix权限分别为700/600；Windows继承目标父目录ACL，必须使用已有受保护的私人目录，不能把Unix mode当作Windows权限验证。

以下为示例路径，实际运行须核对授权的状态目录和关闭状态：

    node scripts/collection-recovery.mjs snapshot --state-dir "D:\KDL-private\collection-state" --target "D:\KDL-private\snapshot-20261014" --closed
    node scripts/collection-recovery.mjs verify --snapshot "D:\KDL-private\snapshot-20261014"
    node scripts/collection-recovery.mjs restore --snapshot "D:\KDL-private\snapshot-20261014" --target "D:\KDL-private\restored-20261014"

恢复只生成全新目录和恢复回执，不切换生产入口。恢复前核对快照时点与之后的账号撤销/角色变化；测试恢复保留了快照内的撤销状态，但不能推断快照之后的决定。

这是所选四文件的数据恢复，不是完整生产恢复：独立的证据/提醒库、用量与授权库、供应商及网关密钥、TLS配置、运行环境、源码构建、浏览器IndexedDB及Python分析服务需要各自原有恢复路径。不要用新目录初始化的额度替代原有用量。原预算与保留/删除规则仍有效，工具不重置费用或提交队列；恢复验证使用关闭供应商的隔离服务。

## TGMD 独立测评接口（2026-10-20）

同一工作台新增 `/app/tgmd`，沿用原成员登录、同源请求与 CSRF、停写保护、Nitro 可信请求绑定。普通观察员和管理员都可保存自己的测评；不扩大读取他人测评或原课堂名单的权限。此节的 TGMD 错误结构独立于上文旧采集接口结构。

| 方法与路径 | 请求和返回 |
| --- | --- |
| `GET /api/tgmd/workspace` | 返回当前账号的 `{protocol,revision,rosters,assessments}`；空工作区读取不会创建 TGMD 表。 |
| `POST /api/tgmd/commands` | `{operationId,expectedRevision,command,payload}`；command 为 `saveRoster` 或 `saveAssessment`，payload 对应 `{roster}` 或 `{assessment}`。成功返回 `{ok:true,protocol,operationId,workspace}`。 |
| `POST /api/tgmd/commands/reconcile` | 提交完整原命令，只读核对；`confirmed` 返回原操作对应的 workspace，`unknown` 不含 workspace，不自动重放。 |

共享契约为 [tgmd-contracts.ts](../contracts/tgmd-contracts.ts)，协议 `kdl.tgmd.v1`，评分版本 `tgmd3-cn-record-20261019`。每账号独立 workspace revision；新对象 version 为 0，已存对象携带当前版本。服务端验证 owner、原名单来源及版本、合法学生 ID、日期和全部评分，写入后递增版本。记录使用 100 个 `0 | 1 | null`，缺项不能当 0；汇总和雷达图从同版本原评分派生，常模全部待核对。

同号回执签名绑定完整原请求（包括 expectedRevision）；换载荷或版本复用编号会冲突。回执保留原版本，恢复成功后继续按版本链同步，不用旧回执覆盖后续本机评分。网络未知先核对，只有明确操作“继续同步原请求”才能重送该无收费保存请求。TGMD 不调用录音、ASR、模型或收费队列。

TGMD 领域错误为 `{ok:false,code,error}`，code 以 `TGMD_` 开头；HTTP 400 为非法资料，403 为权限，409 为版本／回执冲突。原网关鉴权及 body 准入错误仍按既有协议返回。JSON body 上限为 2 MiB；较大的正常响应支持 gzip，客户端按标准 HTTP 解码。不能对所有接口套用本节的字段结构。

服务器复用原 `online-classrooms.sqlite` 连接和受管事务，新增 workspace、history、receipt、identity 表；原课堂状态和 revision 不因 TGMD 保存增长。历史压缩并保留不可变版本，回执引用原历史。名单改动不覆盖已开始测评的人员快照，归档不删除成绩。浏览器使用 `kdl-tgmd-v1` 的账号隔离 workspace／outbox／conflicts；原请求和本机状态同事务保存，接入写者登记。新私有存储包 v4 包含十库，一致包仍为 v3 外层，旧 v1／v2 导出和原九库恢复保持兼容。服务器一致备份包含同库全部 TGMD 表。

操作、备份与验证边界见 [TGMD 使用与保存说明](tgmd-assessment.md)及[本轮实施证据](../../docs/fusion-plan/TGMD-独立测评模块实施与验证-20261019.md)。实体安卓／iPhone、用户验收与生产切换分别记录，本次不切生产。

## TGMD 线上协作接口（2026-10-20）

协作是上一节个人测评之外的独立协议；原 `/api/tgmd/workspace`、`/commands`、`/commands/reconcile` 的字段、个人名单及已有测评保持。双方继续使用原成员会话、同源／CSRF、HTTPS 准入、Nitro 可信请求绑定和同一个业务端口，不共享账号或通过取消个人 owner 限制实现协作。

共享契约为 [tgmd-collaboration-contracts.ts](../contracts/tgmd-collaboration-contracts.ts)，协议为 `kdl.tgmd.collaboration.v1`。

| 方法与路径 | 请求和返回 |
| --- | --- |
| `GET /api/tgmd/collaboration` | 返回 `{protocol,revision,memberId,assessments,invitations,directory}`。`memberId` 为当前会话账号；仅返回已加入场次，待接受邀请不授予场次数据权限；空读取不建表。 |
| `POST /api/tgmd/collaboration/commands` | `{operationId,command,payload}`，没有全局 `expectedRevision`。成功为 `{ok:true,protocol,operationId,workspace}`。 |
| `POST /api/tgmd/collaboration/commands/reconcile` | 完整原命令，只读核对原账号、原操作号和原载荷签名；`{ok:true,protocol,operationId,status:'confirmed',workspace}` 或 `status:'unknown'`（无 workspace）。不执行或重放命令。 |

九种命令如下，payload 字段严格验证，不能把整场测评当作 `saveStudent` 载荷上传。

| command | payload 与权限／版本 |
| --- | --- |
| `createAssessment` | `{assessmentId,rosterId,studentIds,name,date}`；从创建者自己的未归档 TGMD 名单建立固定人员快照。创建者成为本场 organizer，普通观察员可创建。 |
| `invite` | `{assessmentId,toMemberId}`；仅本场组织者，目标须为有效且尚未加入的账号，不重复建立待处理邀请。 |
| `respondInvitation` | `{invitationId,action:'accept'|'decline'}`；仅目标本人，接受后成为 scorer，拒绝不加入。 |
| `claimStudent` | `{assessmentId,studentId,expectedAssignmentEpoch}`；本场成员领取尚未分配学生。 |
| `assignStudent` | `{assessmentId,studentId,toMemberId,expectedAssignmentEpoch}`；组织者将尚未分配学生安排给已加入的有效成员；已有负责人必须交接。 |
| `saveStudent` | `{assessmentId,studentId,expectedVersion,assignmentEpoch,student:{scores,attendance,note,cursor}}`；仅该学生当前负责人，本场须进行中且该生无待处理交接。`scores` 必须是 100 个 `0|1|null`；`attendance` 为 `present|absent|unable`，`cursor` 含 skill 0—12 与 trial 0／1。 |
| `sendHandoff` | `{assessmentId,studentId,toMemberId,expectedVersion,assignmentEpoch}`；当前负责人发给已加入的另一成员；双方须有效，未接收前不更换负责人并冻结该生编辑。 |
| `respondHandoff` | `{assessmentId,handoffId,action:'accept'|'decline'|'cancel'}`；目标本人接受／退回，原负责人取消。只有接受才更换负责人，成绩与历史不清空。 |
| `setStatus` | `{assessmentId,status:'ongoing'|'completed',expectedVersion}`；仅组织者，`expectedVersion` 为场次 version；存在待处理交接时拒绝完成／重新开放。完成时同事务取消本场待处理邀请并保留记录，重开不复活旧邀请。 |

协作 workspace `revision` 用于核对快照的新旧，不作为全部学生共用的写入 CAS。`saveStudent.expectedVersion` 对应 `studentVersions[studentId]`，只对该学生评分做版本检查；成功后该学生版本加一，其他学生保持，场次 version 和协作 revision 也递增。两位老师同时写不同学生不因对方的评分版本而冲突。`setStatus.expectedVersion` 则对应场次 version，不可混用。

每个学生只有一个 `assignments[studentId]={memberId,epoch}`；未领取为 `memberId:''`、初始 epoch 0。领取／安排、发送交接、接受／退回／取消交接都会推进该学生 epoch；完成／重新开放推进全场每名学生的 epoch。发送交接即推进 epoch 并冻结，接受时再次推进后换人，拒绝或取消只解冻原负责人。旧设备的评分须同时匹配当前负责人、学生版本和 epoch，迟到包不能凭旧分工继续写入。评分更新本身不推进 epoch；实际分数有变化时保留该评分人的作者记录，历史还保留操作者与命令。

原号回执签名绑定完整命令。换载荷复用 operationId 返回冲突；已确认操作再次提交或 reconcile 不重复执行，而是返回当前账号此刻有权限读取的最新 workspace，旧回执不会恢复交接前的评分权限。未知结果自动只核对原请求，明确“继续同步原请求”才允许原号原载荷重发；后续操作不越过未知队首。400／403／404／409 的明确拒绝保留本机冲突副本，不换号自动覆盖。协作沿用 TGMD 错误结构，不调用 ASR、模型或收费队列。

服务器仍使用原 `online-classrooms.sqlite` 连接和受管事务；首次合法协作写入才创建 `tgmd_collab_meta`、`tgmd_collab_assessments`、`tgmd_collab_invitations`、`tgmd_collab_receipts`、`tgmd_collab_history` 五表及邀请目标索引。场次、邀请、历史、回执与协作 revision 在原事务内一起提交。个人 TGMD 表和课堂 `online_state`／revision 不因协作更改；同库一致备份自然包含五表，无第二数据库或独立收费队列。

浏览器继续使用 `kdl-tgmd-v1`／version 1 的原 `workspace`、`outbox`、`conflicts` 三表，以 `账号ID:collaboration` 命名空间隔离，不新增库或表。服务器确认底稿与按学生叠加的本机评分分开；评分和原命令同事务保存、另次回读后才确认本机保存。只合并同学生尚未发送的 prepared 请求，发出后编号、版本与载荷不变；每次回执从最新底稿重新叠加剩余学生请求，不覆盖他人的服务器更新。邀请、领取、安排、交接只在服务器确认后生效，发送前须清理本机未决评分。只读第二标签页不能写入，账号变化使旧响应失效；写者、HTTP 和独占编辑锁均接入原停写边界。

私有导出及隔离恢复复用现有 TGMD v4 存储目录／v3 一致包，校验器按命名空间分别验证个人与协作状态、队列和冲突档案；恢复不自动向线上重放命令，未知请求不丢弃。协作报告与 Excel／PNG 导出使用服务器已确认成绩，本机待同步不混入共享汇总。

登录后根组件保持协作客户端，切换业务页面不关闭；仅可见页面按 5 秒核对，恢复联网／前台时唤醒。浏览器后台冻结、回收、真机网络切换仍须分别验证，不能据此承诺后台常驻。实现与本机证据见[线上协作实施与验证](../../docs/fusion-plan/TGMD-线上协作实施与验证-20261020.md)；未切生产，实体安卓／iPhone 和用户验收另记。

## 可重复的检查入口

在app目录运行开发类型检查：

    npm run check:backend-types

配置为[tsconfig.backend.json](../tsconfig.backend.json)，使用`strict`、`allowJs`、`checkJs`、`noEmit`。2026-10-15后续授权扩展为60个JS模块、39个TS文件：在原网关、Store和ASR链路之上，新增部署/LAN包装、当前部署启动装配、配置与构建清单依赖、供应商工厂/响应/凭据交接及访谈文档依赖。内部类型放在`backend/types/`，真实实现返回值通过类型契约对接口层、公开响应和当前Vue投影核对。Node继续直接运行`.mjs`，SQL、表结构、数据字段及协议不因类型检查改变；具体清单及验证边界见[部署与供应商类型记录](../../docs/project-history/部署LAN与供应商装配类型检查-20261015.md)。本次两份接口文档只由后端对话维护覆盖说明，前端对话只读；公共类型和包配置不在本批修改。

外部请求及供应商JSON仍为unknown，依次经过原有字段、取值、权限和版本守卫。固定SQLite行及存储JSON保留各自原有的信任边界，不能把类型声明当作历史数据深层校验。历史个人试验CLI、尚未接通的声纹云服务和独立Python分析仍在严格检查范围之外。新增装配类型不授权实际启用供应商、收费、重启或部署，不代表真实LAN/云服务或全系统已迁移。本批综合复验入口为[verify-deployment-provider-types.mjs](../scripts/verify-deployment-provider-types.mjs)，需设置已冻结旧源码及现有隔离证书/解码工具，详见本批记录；原四文件关闭恢复工具的覆盖范围未扩大。

准备既有M023临时回环测试证书，仅供本机测试，不修改系统信任库；设置KDL_M023_CERT_CONFIG指向其server-config.json，然后在app目录运行：

    node scripts/verify-collection-backend.mjs

检查实际HTTPS、临时SQLite、关闭快照及全新恢复目录，并执行原同步和Pinia状态回归。报告保存在evidence/collection-backend-first3-时间/，包含TAP、错误输出、受测文件哈希及检查期间的变化。音频夹具是具有固定哈希的虚构字节，只证明原始字节及区间传输，不证明可解码声音、真实麦克风或手机行为。既有同步/Pinia回归包含单元模拟，与实际HTTPS检查分别理解。

课堂存储本轮另有[兼容汇总入口](../scripts/verify-online-store-types.mjs)：保持KDL_M023_CERT_CONFIG，另将KDL_ONLINE_PRE_TYPES_SOURCE指向实施前保存且SHA-256为`94177679fa46734b0a22211cb0cb9d59244dae5fd847914320a581cf292daadb`的课堂Store源码，再运行：

    node scripts/verify-online-store-types.mjs

此入口先检查基线及开发类型，再用旧源码生成虚构SQLite，验证新代码原样读取及继续录音收尾/交接，执行现有HTTPS/恢复/同步回归和最新Vue类型/Vite构建，并保存受测哈希。缺少基线、校验不符、专项测试跳过或运行期间源码改变均不能判为通过。直接单跑原源码兼容测试时，缺少基线会显示skip，不能充当本轮检查成功；基线只有源码，测试不读取真实历史数据库。验证范围与证据见[课堂协作存储类型记录](../../docs/project-history/课堂协作存储TypeScript检查-20261014.md)。

本轮检查不代表真实设备、云端、真实课堂、生产部署或用户验收。普通维护不重启真实凭据进程。

## 2026-10-24 兼容扩展：讯飞实时访谈与声纹

新增`POST /api/online/interviews/speech`，继续由原HTTPS身份、Origin、CSRF、正文上限和同一Nitro上下文保护。请求使用`schema: kdl.interview.speech.v1`及`classId / interviewId / operationId / action`；动作包括`status / start / append / finish / recover / register / recognize / remove`。旧访谈命令、原音路径、数据库与8秒ASR接口保持兼容。

`start`只保存准备记录，首个经过原音校验的PCM触发唯一服务器连接。`append`固定绑定流、序号、时间范围、WAV摘要和原音chunk；`recover`只核对原操作。登记、识别和删除都在原访谈库预留用量并记录原号，未知状态不自动重发。纯准备状态若进程已退出，持久封存为未发送，再允许新的录音段。

响应只返回安全能力、流/操作状态、访谈和内部声纹档案；云特征ID、密钥、签名URL和完整云回包不进入HTTP。长期声纹维护仍对同一KDL团队开放，自动身份候选限当前课堂有效人物。删除可用`retainProfile:true`保留档案以重新采集；未决云操作不能经旧档案入口绕过。

公共DTO见[实时访谈契约](../contracts/interview-speech-contracts.ts)，配置、声音样本与验证边界见[讯飞接入说明](iflytek-interview.md)。
