# 共享资料存储TypeScript检查

日期：2026-10-15。项目级后端维护，承接[课堂协作存储类型检查](课堂协作存储TypeScript检查-20261014.md)，不推进另一对话的前端M028迭代或代替用户验收。

## 授权与前端边界

本对话提出下一批先将共享资料数据库纳入严格TypeScript检查，覆盖原音保存、首次文字与版本化修订、断网补传及重复请求；保留现有入口、数据库格式和接口，以旧源码生成虚构数据验证，再检查最新Vue。访谈存储留后续，Fastify继续不引入。用户确认原话：

> 就这样做

项目级决定为`decision_shared_store_typescript_20261015`。上述完整范围是本对话提议及确认上下文，不冒充用户逐字原话。

开始时MCP为revision1080、M028 iteration39；本地页面迁移及按钮残留修复已有前端证据。实施期间前端独立进入iteration40，授权原话为“那就按这两份接口文档检查一下目前前端的对接，有不一致的地方直接修复前端，后端和共享文件先不改，保留原来的录音、存储、同步和卡牌特效”。其scope/outOfScope明确是前端对话的修改分工。本对话继续既有后端类型授权，保留接口语义；两份接口文档、公共协议类型、package及锁文件均与本批前SHA相同，前端页面/适配/状态代码不由本批修改。当前覆盖以tsconfig和本记录为准，不把前一日接口文档的类型覆盖时点当成最新进度。

实施前16个源码/文档文件保存为`snapshot_6daa74e34b9c41e8bbf8438c351adcaf`并核验实际字节。共享Store原SHA-256为`dfc4089b5751eb69cec173e4cb1d5328b6faba74556e154416e827c9ade35fad`，音频契约原SHA为`34f64a4c73fcdbf37ffdf98594b950dd0373248f126611f56778ab55e3acfb5a`。仅所选源码，不含真实数据库、原音、密钥、安装依赖或完整Git。首次快照请求包含不存在的旧测试路径被拒绝，核对实际测试文件后重建成功；未据失败记录声称已备份。

## 实现

- [m028-shared-store.mjs](../../app/backend/m028-shared-store.mjs)严格检查SQLite行与音频BLOB、来源登记、原音上传、首次文字、修订与回执、事务、列表和同步状态。网络输入保持unknown，通过既有键与值守卫细化；SQL、表/字段、权限、签名及事务顺序保持。
- [shared-store.ts](../../app/backend/types/shared-store.ts)限定存储行、课堂权限端口、泛型字段守卫及真实Store返回接口。原音上传仍校验长度/MIME/SHA-256并回读，上传不增加文字版本；首次文字仍可在audioReady:false时保存；修订同号重放仍返回当前最新material；未知或超过60秒上报的计数仍为null，活跃租约仍能证明recording:true。
- [asr/contract.mjs](../../app/backend/asr/contract.mjs)因audioType依赖一并完整纳入checkJs；新增[asr-contract.ts](../../app/backend/types/asr-contract.ts)。保留8个MIME表条目、解析正则、14字段metadata、7字段identity、错误与outcome规则，完整验证后构造同字段顺序冻结对象。没有扩大MIME、时长、收费提交或供应商授权，也没有运行时TS导入。
- [共享Store实现类型契约](../../app/backend/types/shared-store.type-test.ts)检查真实.mjs返回值到传输接口/公共DTO/VueDTO，包括前端第40轮新增的MaterialListState投影，以及unknown输入与非any返回；5项负例拒绝把缺首次文字当文本、未知上传数当已知数、课堂版本当资料版本、混淆音频状态或把JSON字符串当原音。保留前两批类型契约。
- [严格检查入口](../../app/scripts/check-backend-types.mjs)现覆盖9个JS、9个TS文件（含当前Vue contracts）；原TypeScript及依赖版本保持，strict/checkJs/noEmit持续启用。

原共享metadata读取没有schema或深层结构校验。本批只将unknown JSON到既有Material写入格式的信任边界集中注明，SQLite行及firstTranscript存在后effectiveText已有值的写入不变量也局部注明；没有把类型声明当成全库完整性证明，没有转换或修补真实历史数据。字段局部捕获针对当前JSON请求，不作带getter/Proxy的任意非JSON对象全行为等价承诺。

## 验证结果

[最终汇总报告](../../app/evidence/shared-store-types-2026-10-15T02-34-28-916Z/report.json)通过，原始输出、类型覆盖和受测输入SHA同目录保存：

- 7项原码对照通过、0失败、0跳过：2项新共享SQLite兼容、3项音频契约行为对照及2项原课堂SQLite兼容。新共享对照由原源码生成三份混合状态资料，关闭后复制到全新临时目录；表结构、元数据、原音BLOB哈希、原文/版本/回执及公开响应一致。新旧代码继续补传和修订一致，仅归一化各自新增的随机修订ID，旧回执返回最新版本且不重复写入。
- 音频契约对照覆盖白名单与非法MIME、14字段的成功/失败及数值边界、键顺序与冻结、identity/generationKey/hash/errors/secret检查，包括未定义序列化值遇非空secret的原TypeError。纯字节和虚构字符串，不启动解码器或网络调用。
- 112项既有HTTPS、临时SQLite、恢复、并发、补传及Pinia回归通过，0失败、0跳过，见[原始运行报告](../../app/evidence/collection-backend-first3-2026-10-15T02-34-30-436Z/report.json)。两组共119项；其中模拟单元检查与真实回环HTTPS分别理解。
- 当前后端严格类型、Vue严格类型及Vite构建通过；选定输入、运行回归依赖和3份原源码基线在检查期间没有变化。11条SQLite语句与本批前源码逐字相同，两份接口文档、公共类型与包配置哈希未变。

此前[首轮通过记录](../../app/evidence/shared-store-types-2026-10-15T02-19-36-700Z/report.json)之后，前端对话修改api.ts、contracts.ts及两个Pinia状态文件。复验[中间失败记录](../../app/evidence/shared-store-types-2026-10-15T02-24-54-936Z/report.json)为7项对照通过、112项回归中111通过/1失败；失败是旧前端模拟用例在新客户端重放后核对状态时仍返回旧课堂版本，触发AbortError。前端对话随后将该模拟用例的课堂详情版本与工作台当前版本一致更新；本对话没有更改前端实现或该用例。最终按最新文件重跑全部119项及类型/构建通过，旧失败证据保留。

[02:27通过检查点](../../app/evidence/shared-store-types-2026-10-15T02-27-26-316Z/report.json)后，前端再次更新materials.ts，保留完整资料列表state及成员变更时清除缓存。本批只读核对其仍使用既有4个GET与公共DTO，没有新的后端字段或版本要求；最终02:34复验重新通过全部119项及类型/构建，输入在检查期间未变化。前一检查点快照为`snapshot_90a530202e3b46238a2dcbc6d71baf4b`，已经单独校验保存字节；其旧报告只证明对应时点，不替代本次复验。

前端仍在独立开发，结果只适用于最终报告所列时点和哈希；后续前端更新需按新文件复验，不将本批通过登记为前端第40轮全部完成。

## 复验入口与保留范围

运行[verify-shared-store-types.mjs](../../app/scripts/verify-shared-store-types.mjs)前，设置KDL_M023_CERT_CONFIG指向有效的既有隔离回环证书；KDL_SHARED_PRE_TYPES_SOURCE、KDL_ASR_PRE_TYPES_SOURCE分别指向上述两份实施前源码；KDL_ONLINE_PRE_TYPES_SOURCE仍指向前批SHA为`94177679fa46734b0a22211cb0cb9d59244dae5fd847914320a581cf292daadb`的课堂Store源码，然后在app目录执行：

    node scripts/verify-shared-store-types.mjs

汇总先核验基线哈希及测试证书，专项测试不得跳过。单独运行对照测试时缺少基线会明确skip，不能认定交付通过。旧Store源码只解析其相对import到当前模块，不是完整旧发布版本；音频契约另有独立原码行为对照。未来新字段、新协议或依赖语义变化时应以对应批次验证，不能静默重写这些基线。

本轮使用虚构数据库、假原音字节和隔离账号，不涉及真实数据、实际声音解码、麦克风、实体手机或生产验证；没有真实服务重启、云ASR/模型调用、额度重置、Fastify或部署。访谈Store及ASR其余运行模块尚未全面类型化，Python分析服务不在本轮范围。
