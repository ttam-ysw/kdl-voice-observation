# M006 本地 JSON Schema 说明

`observation-local.schema.json` 是 M003 v2.8 / 人工核查 JSONC v1.4 的第一次正式机器规范。它采用 JSON Schema Draft 2020-12，保留数据版本 `1.3` 和错误目录版本 `1.1`。M003 历史文件没有被覆盖。

本文件属于真实项目 M006 的数据合同成果。T 类共创工具测试不构成本合同的实现或验证证据。

## 结构与使用

一份本地逻辑快照包含整场背景、配置快照、会话、正式记录、原音资产索引和本地保留状态。导出尚未开始时，`exportManifest` 可缺省或为 `null`，`exportRuntime` 可缺省；已有导出运行状态时，其 `history[]` 必须存在。

`$id` 的 `kdl.example` 仅是 Schema 命名空间，不是部署站点或上传地址。验证器应从仓库注册三个 Schema 并本地解析引用，不联网读取该地址。

公开复用的 `$defs` 包括 `record`、`audioAsset`、`observationContext`、`configSnapshot`、`exportManifest`、`session`、`activeCapture`、`pendingCapture`、`attempt`、`errorEvent`、`activeIssue`、`revisionEvent`、`exportRuntime` 和 `retentionRuntime`。账本快照及音频索引使用各自的对外 Schema；不得直接把本地快照作为对外账本。

Schema 校验时应启用 `date-time` 的格式检查。仅成功 JSON 解析不代表 Schema 校验通过；仅 Schema 通过也不代表跨对象一致性或原音字节验证通过。

## 本轮正式化的技术补齐

这些补齐实现已经确认的规则，不改变 M003 的产品流程：

- 草案中的 `ledger.txt`、`ledger.json`、`audio-index.json` 与确认正文不一致。M006 样例和导出合同以 D036 的 `账本.txt`、`账本.json`、`音频索引.json` 为准；历史 JSONC 保留。
- 本地 `exportRuntime.ledger` 和 `.audio` 增加 `deliveredAt`，明确区分生成文件与交给浏览器下载/分享。`history[]` 保存每批次的 `exportSetId`、`ledgerSnapshotId`、`ledgerDeliveredAt`、`audioDeliveredAt`、`userConfirmedAt`；尚未发生的时间为 `null`。这补齐 D035 中保留旧导出批次的要求，不向第一份账本填入未来结果。
- M003 后台队列示意是“至少保存”的摘录。正式 `pendingCapture` 增加必填 `attempts[]`，使 `selectedAttemptId` 能对应到具体临时音频、开始时间、保存状态和此前重录尝试。草稿仍没有 `sequence`、`recordId` 或 `needsReview`。
- `pendingItems[]` 的项目规范化为 `{kind, draftId?, issueId?}`；它只记录未完成的技术事项和关联编号，具体中文提示由未来页面生成。
- 删除历史规范化为 `{deletionId, deletedAt, method, exportSetId, userConfirmed, audioIds}`。`method=user_delete_local_audio` 表示整节课删除；`audioIds` 用于核对全部原音均在本次事务目标内。这里的字段是可验证合同，尚未实现删除事务。
- 本地尚未计算的 `checksum` 可为 `null`；已计算时采用 `{algorithm:"sha256", value:"64位小写十六进制"}`。导出后本地删除仍必须保留该值。虚构样例中的技术值不能作为真实音频存在、完整或可播放的证据。
- 对正常手打，转写状态为 `skipped_by_user`；D021 无原音手打特例为 `not_applicable`。特例优先于旧说明中“手打必须 skipped_by_user”的概括性条目。

## 本地合同守住的边界

`records[]` 只收已归档观察。Schema 拒绝正在录音、保存、识别或等待选择的正式记录，检查首次原文和来源、手动原因、25 秒受控结束、无原音特例、复核标记及本地原音删除状态的合法组合。未处理故障保留在草稿或会话中；已结束后产生的导出故障可保留在会话级错误中，不把课堂重新改成未结束。

`exportManifest.audioInventory[].evidenceStatus` 只允许 `present` 和 `missing_by_confirmed_exception`：前者说明曾取得原音且这条账本应配该原音，后者说明采集时已确认的无原音手打特例。这里的 `present` 不证明原音当前仍在本机；本机删除后仍保留固定清单的应配音频编号和文件名。当前可用性由正式记录的 `audioEvidenceStatus`、本地资产的 `localAvailability` 或后续音频索引的 `unavailable_expected` 表示。删除后仍可形成如实记录当前状态的账本快照，但没有所需音频字节就不能通过完整双包校验。

原文、身份、首次采集时间及文字来源的 `readOnly` 只是说明性标注，不能单凭它阻止程序改写。应同时运行跨快照验证，对照可信的前一版本核查不可变字段和只追加的修订/错误/删除历史。

`observationContext` 只接受两个已填写的非空字符串。姓名简称和颜色编号属于填写约定，不用正则对身份进行推断、替换或纠正。尚未填写完成的输入框是后续 UI 草稿，不能伪装成完整观察快照。

MIME 类型按实际运行时值保存，不绑定 Chrome、Safari、WebM、MP4 或固定扩展名；音频是否只有合格的音轨需在录音和后端实现阶段验证。`durationMs=null` 明确表示尚不能测得时长；不能据此声称低于 0.8 秒。已获音频的大小必须大于零，但元数据不能证明字节实际存在或可播放。

错误码保留非空原值而不封闭枚举，以符合 M003 未知错误兼容要求。错误的 `context` 只允许白名单数值技术字段，不接受原文、身份、密钥或任意自由文本。

## 必须由确定性校验补充的关系

- 所有记录、草稿、音频、尝试编号和本地路径属于同一课堂；编号不重复。
- 同一 `finalizeId` / `captureOrder` 只在前台、后台或正式账本的一个位置出现；正式 `sequence` 连续，采集顺序不可被 ASR 返回顺序改写。
- 普通记录恰好关联一份原音资产；无原音特例关联零份；`sourceAttemptId` 指向唯一采用的尝试。
- 过短手打须有真实测得的 `durationMs`，且小于本节课的配置；集中配置最大时长大于最小时长。当前配置的已确认值仍为 800 / 25000 毫秒，不由本次 Schema 更改。
- 修订历史重放结果与当前文字、撤销状态一致；当前错误与发生/解决历史对应，主错误属于待处理清单并遵守优先级。
- 开始后观察背景和配置锁定；所有未完成事项确实阻止结束。时间戳保留原值，不因设备时钟变化而重新排序课堂记录。
- 导出清单覆盖全部正式记录（包括撤销记录），两个包的批次、快照、编号、文件名、大小和哈希一致；导出历史不能倒置阶段或声称未发生的确认。
- 7 天从用户确认完整两份文件的时间计算；只有已确认的完整批次支持普通课后删除，删除按整节课发生且有对应历史。
- 单一 JSON 无法证明历史未被整体改写。应以可信的前一快照进行不可变字段和只追加历史比较。

本轮不实现 IndexedDB、浏览器录音、ASR、真实 ZIP 下载、文件分享或原音删除，也不决定课后 KDL Skill 读取 TXT、JSON 还是转换结果；这些仍属于后续已规划步骤。
