# 采集协作统一发布与回退

当前版本的统一检查入口、运行归属与兼容边界见[Nuxt 迁移收尾约定](nuxt-migration-closeout.md)，最新组合包及本机结果见[最终版本收尾报告](../../docs/fusion-plan/M028-Nuxt迁移最终版本本机收尾-20261018.md)。准备和核验发布包不等于选择或运行生产版本。

2026-10-18第6F批接续[停写、备份、接管与学生详情修复](../../docs/fusion-plan/M028-Nuxt第6F批停写备份接管与详情修复-20261018.md)。下列“当前受控接管流程”描述新代码；第5、6A—6E批段落保留当时的历史限制，第6F数字仅适用于其冻结版本。各批均没有执行生产选择、真实数据恢复或真实收费。

## 当前受控接管流程

普通 `.mjs` 入口和业务接口保持；调用 JSON 选择器不会得到停写许可。只有在同一受控进程中持有原生证明的协调代码能运行以下流程。

1. 固定实际清点的写者清单与原 origin、命名空间、数据目录、预算账本和维护轮次。未上线、未接协议、身份不匹配或资源未覆盖的参与者都保留阻断。旧程序必须先纳管；不能用 PID、心跳或人工填入的 `stopped` 替代证明。
2. 浏览器在维护页面显式建立身份与停写连接，独立 HTTPS 控制服务核对原成员 Cookie、预先固定的配置档公钥和一次性签名挑战。旧业务宿主停止期间控制连接继续存在。页面先持久保存原 v3 备份字节、原本地 epoch 与拒写标记；断线、刷新与普通恢复按钮均不解除该标记。
3. 持有实际后端冻结证明和原清单读锁；外部程序使用创建时即纳管的 Windows Job，确认原主进程成功退出、整个进程树归零且启动门关闭。现有文件共享锁和 SQLite 写事务围栏只提供捕获期保护，单独不能证明外部执行方已退出，不能用于正式接管。
4. `runVerifiedCollectionTakeover` 组合调用 `prepareCollectionTakeover` 和 `handoffCollectionRuntime`。准备阶段在同一个活证明区间生成 system v2 备份，完整校验并真实恢复到全新隔离目录；随后固定全部文件、空目录和摘要。任何资料变化或 JSON 化的准备报告都不能继续。
5. 实际已校验应用包中的 API、worker 先进入 PREPARING；禁止业务写入和任务领取。只有两个真实角色就绪、原预算绑定、当前指针与资料复核全部通过后才提交 COMMITTED 并开放唯一运行代次。失败保留未决、暂停和原操作号，不自动倒回旧资料或另起收费任务。
6. 浏览器只接受原活连接上的真实完成回执；回执绑定本地原备份、轮次、清单、发布包与代次。明确完成核验后释放本轮拒写与原锁，不自动刷新、开麦或补发。保存的完成 JSON 不会在刷新后恢复解锁权限。

当前受控 supervisor 在同一 OS 进程内装配两个独立模块角色，私有闭包连接原运行能力；API/worker 的独立 CLI 继续保留。该路径不声称完成两个独立 OS 进程之间的自动滚动升级。普通启动、前端资源更新和准备发布包都不会自行切到此模式。

### 进程异常退出与恢复

`recoverCollectionSupervisorLease` 必须实际取得原 supervisor 终身持有的原文件排他锁，核对原文件身份、COMMITTED、当前指针与准确两角色；不是看到 PID 不在就清除占用。`freezeRecoveredCollectionSupervisor` 只退休原提交明确拥有的两个角色，任何其他未决行继续阻断。恢复使用新的维护轮次，重新取得全部浏览器/外部程序证明并重新备份、隔离恢复，再由 `resumeVerifiedCollectionRuntime` 使用原部署操作与当前代次接管，不重新选择代次。

若浏览器仍锁在旧轮次，独立控制服务只能凭真实原 supervisor 恢复能力、旧控制绑定和旧提交中的原浏览器备份发出恢复挑战。浏览器明确核对新轮次后增加持久拒写链，原资料字节与本地 epoch 不变。整个过程不先清除旧锁；新轮次仍须取得真实完成回执才可结束。未知任务继续只核对原 ticket/operationId，恢复流程不重发供应商请求。

### 私有维护接口与备份

- 服务器 `KDL_BROWSER_STOP_CONTROL_ORIGIN` 仅允许同一主机名、另一个明确端口的精确 HTTPS origin。显式设置后加入 CSP `connect-src`；默认同源策略不变，无通配符或页面输入扩权。
- 独立控制监听器仅接受 `/maintenance/challenge`、`/maintenance/recovery-challenge`、`/maintenance/hold`。它没有业务、ASR、自动退休或无证明解锁接口。实际完成由进程内 `complete` 方法接收不可序列化的 COMMITTED 能力。
- system v2 外层逐项封存后端一致包、原浏览器九库备份、登记外部 SQL/普通文件/JSON/目录及空目录，摘要和来源由同一活证明绑定。未列入的 SQLite、路径逃逸、链接、额外文件与来源变更拒绝。原 v1 验证/恢复保持兼容，目录外预算只允许真实活资源范围，复制的账本不成为新预算授权。
- 私有工具新增 `system-verify`、`system-restore`、`system-recovery-verify`。验证/恢复都需要外部完整 SHA，恢复必须全新目标目录；命令不产生运行准入或解除隔离。运行快照、控制库、请求文件和私密资料不得进入 Git 或公开包。

## 前序批次记录

2026-10-18第6E批接通[备份校验与隔离恢复闭环](../../docs/fusion-plan/M028-Nuxt第6E批备份校验与隔离恢复闭环-20261018.md)。新增cohort-backup-verified，复用原轮次真实名册/冻结/SQL租约在同一保护回调完成捕获与验证；原cohort-backup仍明确partial，未知设备和任意文件写者不因收集文件而放行。新增cohort-rehearse（directory、全新targetDirectory、外部expectedManifestSha256）和recovery-verify（恢复directory、外部expectedReceiptSha256），可在原包暂不可用时独立核对恢复副本。原restore/cohort-restore在首份业务资料复制前写持久隔离标记；真实宿主/worker/旧入口在开库和供应商前拒绝隔离state/budget/授权。原任务、未知费用和有效授权原值仅存档，不自动执行，无解除隔离入口。浏览器维护页可显式导入v3并在全新UUID库演练，九库/原localStorage保持；恢复失败保留隔离部分，缺库如实列出，刷新后重新读回。旧包格式和业务API不变，最终payload重新固定；不覆盖近期资料，不恢复运行权限，不切生产。

2026-10-18第6D批补齐[停写核验与阻断流程](../../docs/fusion-plan/M028-Nuxt第6D批停写核验与阻断收尾-20261018.md)。原私有工具新增stop-status/stop-verify，返回原轮次、原实例与逐项codes/nextActions；缺项退出码2，参数/证明错误退出码1。status读取现有控制资料，不初始化；verify先预检，再显式核验原受控实例和登记SQL资源。旧客户端、离线设备、未接协议页面、任意外部文件写者未知时保留阻断，不以PID/TTL/JSON声明清除。

Nuxt维护刷新可进入只读资料保护页，显式恢复同epoch/scope/unknownParticipants核验，不开户、不自动补传或收费；旧v1缺范围保守拒绝。命令退出前活锁已释放，报告固定liveAuthority:false/liveProofHeld:false/inspectionOnly:true；verifiedWhileLocked仅记录核验时事实。后续动作必须使用原持锁保护回调，序列化报告不能成为权限。全系统一致和生产选择继续阻断，本批没有生产切换。

2026-10-18第6C批增加[纳管与联合资料包](../../docs/fusion-plan/M028-Nuxt第6C批旧客户端离线设备与外部写者纳管-20261017.md)。原私有工具新增`inventory-enroll/status/review`和`cohort-backup/verify/restore`。registry使用与原stateDirectory不重叠的私有directory，并绑定原dataNamespace/origin；参与者分legacy-client、offline-device、external-process、managed-browser、managed-runtime，profile/资源路径分别记录。名册没有按TTL/PID清除未知、删除设备或调用方声明stopped的入口。同号不同内容冲突，后续核验轮次及新登记会使旧证明失效。

cohort-backup先只读预检原绑定、设备快照外部SHA/同轮身份、已登记资源和全新目标，明显错误不初始化或冻结原运行。实际捕获期间持续持有名册读事务、原后端冻结锁和每个枚举SQLite原文件的写事务屏障。浏览器快照参数为participantId/filePath/expectedSha256/reviewOperationId/reviewEpoch/rosterSha256；externalSqlitePaths只允许已登记路径。额外SQL副本保留原绑定，不意味着Python或任意文件写者已停止，也不放宽原backup对目录外预算的拒绝。

新外层格式为`kdl.collection.cohort-backup.v1`，固定`scope:enumerated-inventory-partial`、`wholeSystemConsistency:false`、`remoteContinuingQuiescence:false`，缺项逐项列出。verify/restore必须外部清单SHA；恢复写全新目录，原后端按旧格式恢复，浏览器和外部SQL只保留为待核对资料，不覆盖手机库、不复制控制权限、不改预算绑定、不启动任务。源代码/发布包留档不是实际课堂数据备份。生产选择器继续`PRODUCTION_RUNTIME_PROOF_NOT_IMPLEMENTED`，本批未切生产。

同轮字段表示本轮收集关联；原v3快照没有服务器认证的profile身份/本轮远端握手，归属由操作者指定并保留待核验。原createdAt和本地epoch不改写，不能把旧文件导入说成本轮重新采集或远端正在持锁。

2026-10-17第6B批加入[受控写者停写、首文确认及一致私有备份](../../docs/fusion-plan/M028-Nuxt第6B批安全停写首文确认与一致备份-20261017.md)。独立包携带`collection-maintenance.mjs`；普通入口不自动初始化/停服/切版。私有请求通过`node scripts/collection-maintenance.mjs --request <绝对请求文件>`执行。initialize绑定inventory/stateDirectory、原budgetPath/authorizationPath/activationPath/ackDatabasePath（按实际配置），dataNamespace和origin；随后受控宿主/worker启动会实际登记并持共享锁。backup使用同一绑定、原operationId和全新targetDirectory，等待真实收尾后持排他锁封存。verify使用备份directory和可选外部expectedManifestSha256；restore必须外部SHA及全新targetDirectory，不启动任何运行时。失败保持draining/frozen；resume-admission以同绑定和原operationId重新核对实际锁，仅开放准入，不自动重启/开麦/派发。崩溃未决登记不能靠TTL/PID清除。

新控制/锁/确认SQLite、运行备份及私有请求不进入Git/公开包。原v1/v2不重解释；新浏览器v3只覆盖本受控同源九库及恢复标识，后端备份只覆盖受控后端，不能将二者JSON拼为全系统证明。目录外共享预算、旧JS/外部进程和离线设备未知时全来源操作阻断；生产selector依旧`PRODUCTION_RUNTIME_PROOF_NOT_IMPLEMENTED`。本批未切换生产。

2026-10-17第6A批增加可选ASR持久恢复：团队入口显式`KDL_ASR_DURABLE=1`，默认仍为内存。`--check`不打开新ASR日志；实际运行在受控state目录建立独立任务日志与排他锁。日志不存密钥/nonce/原音字节，保存原任务身份、发送边界和成功结果；新实例只能只读核对旧任务，旧授权不复活。默认保留10000条、满后拒新，未建立自动清理或HTTP删除接口。相关私有SQLite及旁文件不进入公开包或Git。

持久模式的运行停止先关闭ASR新任务/上传与领取，原正在处理的供应商调用收尾、结果可靠保存后才关闭服务并释放锁。超时/保存失败保留服务、原任务、锁和预算，重复停止可继续核对；不自动重发或重置次数。此条件仅涵盖该ASR执行方，仍未建立全部浏览器和全部服务的生产接管证明，生产选择入口继续阻断。详见[第6A批](../../docs/fusion-plan/M028-Nuxt第6A批转写持久恢复与安全停写-20261017.md)。

第5批把 Nuxt 前端、Nitro API 和独立 Node worker 封存为可分别核验的组件。准备发布包不启动服务、不读取供应商密钥，也不操作业务数据。原 `.mjs` 入口与默认运行方式保留；正式数据迁移、生产切版和真实费用验证分别安排。

## 版本与运行状态

组合清单绑定组件清单、共享核心的源码/产物配对和接口指纹。每个组件有独立不可变目录，清单的完整 SHA 由目录外的受控选择记录绑定。清单不把自身列入自身文件集。

在app目录运行`npm run build:release`会依次执行核心构建、后端严格检查、Nuxt与旧版构建、Nitro及组合封存。`npm run check:release`需要隔离测试证书、原始哈希固定的历史源码和测试工具环境；本批复验装配见证据目录的`run-regression.mjs`。`npm run release:select -- --request <JSON路径>`仅处理选择日志，没有可信运行控制端口时返回阻断；不能通过JSON声明已静默。`npm run release:start -- --pointer=<绝对路径> --sha256=<指针完整SHA> --role=api --check`只核验；后台角色使用`--role=worker`，移除`--check`才进入已授权配置的实际托管启动。选择记录本身不启动任何服务。

受控启动壳先检查全部文件、额外文件、路径、链接和哈希，再动态载入业务入口。运行包携带匹配的源码核验回执，但不需要安装 TypeScript、Nuxt 或其他开发依赖；TLS、FFmpeg、账号、授权、预算和业务数据继续由原外部配置提供。

数据与预算绑定通过可信函数参数传到实际运行装配；原分类配置重新读取后，再用真正将打开的同一settings对象核对预算路径，防止两次读取之间改写配置而换到账本。默认直接源码调用不传该参数时保留原行为。

`SELECTED` 仅表示选定版本，不能当作服务已经运行。真实进程、实际入口和就绪结果要另外核对。重复操作号只核对原意图和结果，不再次执行启动或收费任务；竞争选择使用独立部署锁和代次比较，不能抢占任务执行锁。

## 前端独立更新

兼容 Nuxt 版本先进入 staging，完整校验公开文件和依赖、页面描述、接口/存储/媒体占用协议，再一次替换整个页面发布快照。每次请求固定使用一个快照，页面、配对脚本、CSP 和构建标识不会混用。

同一 HTTPS 宿主可以执行兼容 Nuxt 版本的激活与回退；不刷新正在采集的页面，不重建 ASR 管理器，不启动或停止 worker。已打开页面需要的旧资源继续保留。新配对脚本使用不可变地址；稳定资源地址出现不同字节时拒绝热切，不能把两个 Map 合并后称为兼容。

这不证明首次旧浏览器核心切到新核心已经具备全写者屏障。旧版页面、离线设备和旧恢复工具不能靠调用方的 `closed=true` 视为已停止；首次正式切换仍须按统一方案核对全部写者、未决日志和一致备份。

## API 与 worker

API 和 worker 使用独立组件及进程入口。更新 API 不得顺带启动第二个任务执行方；外部执行模式的 Web 只接受和排队，worker 用原排他租约领取原任务。

worker 更新先停止领取，等待原在途任务结算，确认旧实例退出并释放租约后才能启动新实例。超时保持未决，不能删除租约、重置预算或用新任务号重发。

第6F批将后台轮询改为整轮结算后再等待原 `pollMs`，避免耗时核验连续占满线程；一项失败时仍等待同轮已启动的其他项结算，不能叠加新一轮。未决期间仅用空定时器保持进程存活，不额外领取任务。PREPARING 先拒绝执行；ACTIVE 的每次实际领取仍完整核验原证明，不缓存或省略准入检查。

默认模式下宿主内的 ASR 票据仍在内存；第6A批的显式 `KDL_ASR_DURABLE=1` 使用原任务持久日志和排他锁，恢复不自动重发。两种模式下，`active=queued=0` 都不能证明成功结果已被客户端安全保存。缺少可信停止、客户端取回/首文回读及浏览器写者证明时，生产激活入口拒绝继续。隔离演练中的真实子进程结果也不能代替这些生产证明。

## 回退的数据规则

回退只选择代码和资源，继续使用最新的数据库、原音、首文、原操作号、任务号和预算账本。不复制旧数据库覆盖当前数据，不重置额度，不自动重试未知或失败的收费请求。

独立旧版包用于保存和核对原代码/资源；旧入口不识别新增恢复日志。回到旧写者前必须先停全部新写者并处理未决资料或保留经核验的扩展私有备份。浏览器七库与两个恢复日志的跨库一致性、完整后端备份和全设备静默仍须单独证明。

## 验证边界

类型检查、独立包启动、真实本机 HTTPS/SQLite/IndexedDB、虚构资料和假供应商演练分别记录。测试不读取真实密钥，不进行真实收费、生产重启或数据切版，也不代表 Android/iOS 实机或用户验收。当前命令、最终制品指纹与结果以[第6F批报告](../../docs/fusion-plan/M028-Nuxt第6F批停写备份接管与详情修复-20261018.md)为准；历史段落及其证据仍按所标批次保留，不合并通过数。
