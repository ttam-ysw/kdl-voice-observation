# 访谈分段转写与首文保存协议

2026-10-18，M028 iteration66。此文补充[采集协作接口基线](collection-backend-contract-v1.md)，对应同一 Nuxt 访谈页面、原 Node/Nitro ASR 接口和原访谈 Store。保留旧入口、已有资料与短观察行为；不自动启用供应商、变更授权或切换生产。

## 使用条件与页面表达

访谈仍由用户点击开始、暂停、继续、停止。开始后，同一已占用的麦克风源同时用于完整原音保存与只读 PCM 采样；没有第二次开麦、第二个录音 owner 或独立收费执行器。页面表达为“约每 8 秒更新一段原话”，不是逐字流式结果。文字来自实际 ASR 结果；未接通时只显示状态，不生成替代文字。

`POST /api/m014/connect` 的 `ready: true` 响应增加 `durable: boolean`，其他原字段保留；`ready: false` 响应可不含该字段。只有原管理器报告持久日志可用时为 `true`。新访谈客户端同时要求原 `ready` 与 `durable === true`，才会准备分段提交。旧服务缺少该字段或返回 `false` 时，完整原音和本地 WAV 仍保存，访谈不 reserve/upload；页面显示转写尚未连接。短观察原 `user-release` 流程不受影响。

正式团队入口沿用显式 `KDL_ASR_DURABLE=1`，且仍须原 ASR 供应商、授权与预算条件成立。本次代码交付没有替用户启用实际配置。`durable` 只说明任务持久能力，不是原音或首文已保存的回执。

## 音频保存与片段边界

- 原 MediaRecorder 分块持续写入既有访谈 `chunks`；完整编码段的回听、原音导出和历史恢复继续使用这些原块。非首个 WebM 块不是独立音频，不能单独送 ASR。
- AudioWorklet 从同一 MediaStream 读取 PCM，经低通和连续重采样得到 16 kHz 单声道 PCM16。每 128000 帧形成独立带 RIFF/WAVE 头的 WAV，即约 8 秒。输入 44.1/48 kHz 时保持跨块采样位置和累计时长；计时来自实际采样帧，不拼造文字时间戳。
- 暂停、停止、权限失效或 owner 退出时关闭采样节点及 AudioContext，原录音器仍负责其尾块收尾。不足 800 ms 的尾段仅保存，不提交供应商。采样失败不丢弃完整原音。
- 每段 WAV 先进入既有访谈 session 的 `liveTranscription` 扩展，并回读长度和 SHA-256。对应原 MediaRecorder 块也必须已保存、逐块回读核对，且编码段时间覆盖这段 WAV，才允许向原 ASR 接口发送。
- `liveTranscription` 的 schema 为 `kdl.interview.live.v1`，最多保留 1024 个分段任务。该限制不会删除历史段或阻断原完整原音保存；超过容量时报告转写保存未决，需保留页面处理。

原浏览器七库、version 1、对象库与索引不变。新 WAV 不混入原 `chunks` 播放列表。私有备份递归编码/解码实际 Blob，并校验 SHA；访谈公开 ZIP 单独命名 `transcription-pcm-<taskId>.wav`，元信息明确 `kind: transcription-pcm-source`、路径、字节数与 SHA。纯文字导出保留元信息，路径为空，不把 Blob 序列化成 `{}`。

## 原 ASR 接口与防重复规则

继续使用原同源接口、Cookie/page nonce 和原唯一任务管理器：

| 动作 | 接口 | 规则 |
| --- | --- | --- |
| 连接 | `POST /api/m014/connect` | 只取得原会话访问能力，新增持久能力字段 |
| 预留 | `POST /api/v1/asr/jobs` | 原 14 字段 metadata；每段固定一次任务身份 |
| 上传 | `PUT /api/v1/asr/jobs/:ticket/audio` | 原票据对应的 WAV，原预算准入先于实际执行 |
| 查询 | `GET /api/v1/asr/jobs/:ticket` | 查询当前原票据 |
| 恢复 | `POST /api/m014/recover` | 原 ticket + 完整原 metadata，只读核对 |
| 首文确认 | `POST /api/m014/ack` | 服务器独立验证原结果、原音和首文后保存原确认 |

metadata 保持 `version: kdl.asr.v1` 和原 14 个字段；允许 `mimeType: audio/wav`，以及仅配合 WAV 使用的 `stopReason: segment-boundary`。原短观察 `user-release` 继续兼容。服务端 reserve 和 upload 都在额度消耗前拒绝非持久管理器的 `segment-boundary`，返回原 `ASR_DISABLED`，不能只依赖浏览器握手。

每段 `id` 为 `live-<UUID>`，本地首文 `operationId` 为 `first-<id>`，`turnId` 为 `turn-<id>`；metadata 的 `draftId` 是该 id，`sourceAttemptId` 为 `<id>-audio`，`asrJobId` 为 `<id>-asr`，`sessionId` 为原访谈 id，首代次 `retryNumber/expectedAsrGeneration` 为 0。原音 SHA、长度、时长也固定写入 metadata。

先持久保存 `reserving` 才 reserve；原 ticket 保存回读后，先保存 `uploading` 再进行唯一一次 upload。上传成功但响应丢失、保存失败、刷新或换页都不建立替代票据、不再次上传或新起收费代次。丢失 reserve 响应且尚无本地 ticket 时，保留未知状态和原音，不能为恢复另 reserve。刷新只核对已保存 ticket/metadata，成功结果先保存为 `responded` 再提交首文；首文落盘失败保留结果，显式重试保存不重调供应商。

服务暂停或销毁时等待原写入、连接、查询和在途任务收尾；未确认的原音/首文保留原实例，参与原浏览器停写阻断。后台仍执行原预算及结果未知规则。

## 在线首文与来源核验

原 `POST /api/online/interviews` 增加 `action: addAsrTurn`，保留 `kdl.interview.v1`、原身份权限、CSRF、幂等回执及命令 envelope。payload 为：

`{ classId, interviewId, turnId, speakerLabel, chunkIds, ticket, metadata, audioBase64 }`

客户端不传入可信文字。服务端从同一个持久 ASR journal 读取原 job，核对当前作者、访谈、完整 metadata、成功状态、真实原结果、WAV 字节/哈希和已上传原音块，再建立首文。`speakerLabel` 只是待确认标签，不自动认人；首文记录 `audio: null`，不假造逐字或逐句对齐。

首个成功 `addAsrTurn` 事务才在原访谈 SQLite 新增 `interview_asr_sources` 表，保存 `turn_id/interview_id/ticket/metadata/audio/first_text`；ticket 唯一。打开旧资料不会提前建新表，原八表、索引、数据不改写。新增首文、来源 BLOB 和原操作回执在原事务中写入并回读核对。同 operationId/原 payload 重投返回原回执；改 payload 拒绝，不重复插段、执行 ASR 或产生新收费代次。

随后客户端按原接口发送 `{ operationId: 'ack-' + task.operationId, ticket, metadata, materialId: turnId }` 到 `/api/m014/ack`。服务端通过访谈来源端口独立交叉读取真实 WAV、原 ASR 成功结果和不可覆盖的首文；原 ACK 回执的 schema、scope 和哈希绑定保持。浏览器校验原 owner/classId/ticket/materialId、metadata/文字/音频摘要、长度和 MIME，再保存并回读 `serverConfirmationReceipt`。ACK 丢失按同一意图核对，不 reserve/upload。

后续人工修订只改有效文字并追加历史，`firstFinal.text` 与原音不覆盖。原来源登记和首文同步可能按既有后端授权调度指标候选/追问；本批没有新增执行器，也不能将全部补传说成免费。

## 停写、备份、恢复与回退

浏览器一致备份核验 live WAV 的 Blob/哈希、原任务/首文绑定及本地保存确认；`reserving/reserved/uploading/processing/responded` 等未收尾状态继续阻断，不能把 ASR 成功当作本机首文已保存。未知保留原 ticket 和原资料，不因备份或恢复重调供应商。

服务器一致备份核验 `interview_asr_sources` 与同一 ASR 日志、原访谈首文及既有 ACK 的绑定；系统备份与全新目录冷恢复保留该新增表及原字节。仍须执行已建立的全写者停写、原锁和最终备份流程；本协议不允许绕过未知写者。

旧前端不理解 live 扩展。回退前须停全部写者、核对未决任务并保留包含 WAV Blob 的私有备份及服务器备份，不能用旧导出覆盖新资料。只有在本批新增来源首次成功写入时才产生服务器 schema 扩展；不能将其描述为服务器数据库完全无变化。

## 验证边界

定向测试包括分段重采样、原音先保存、未知只核对、首文落盘失败、非持久拒绝、旧短观察兼容、公开 ZIP/私有 Blob 备份。实际 Chrome 测试使用同一 MediaStream、真实 AudioWorklet/MediaRecorder、IndexedDB、同源 HTTP、FFmpeg/FFprobe、SQLite 与原 ASR 管理器，仅供应商是隔离假实现；核对一段一次调用、首文 ACK、回执重放、刷新与手改不覆盖首文。实际系统备份测试另核验新来源和 ACK 的全新目录恢复。

最新分段链路证据：`evidence/ui-components-20261018/interview-live-2026-10-17T21-43-42-057Z/report.json`，32 项通过，假供应商调用与原额度占用各 1 次，外部请求/浏览器错误均为 0；同时挂载实际文字/助手/来源弹层组件，核对真实结果出现及绑定原 source_refs 的人工关联呈现夹具，点击后回传完整原文。另核对身份变化、人工否定、指标替换、远端候选失效四种情况：即使原文未变，也立即撤掉旧关联动作、保留弹层完整退出动画；关闭期间失效不会继续打开旧关联。该人工关联只用于呈现验证，未写入业务资料，也不假称模型结果。单元/契约/导出定向 35 项通过：`evidence/ui-components-20261018/interview-safety-unit.log`。证据描述其受测源码和夹具，不代表实体手机、实际供应商质量/费用、生产接管或用户验收。

最终兼容核验保留原 SHA-256 固定合同 oracle 的全部输入，仅对精确 `audio/wav` 标明本批加法扩展；核对原格式映射完整保留、14 字段与键序不变、新旧非法 MIME/分段组合继续拒绝，并再次检查非持久 reserve/upload 在额度前阻断、旧短观察继续可用。该定向合同与服务测试共 22 项通过、0 跳过：`evidence/ui-components-20261018/asr-additive-compatibility-final.log`。这是既有服务测试的复验，不能与上述 35 项简单相加。

第十一次 Nuxt 构建的完整访谈旅程（访谈范围复验）：`evidence/nuxt-interview-2026-10-17T21-48-52-033Z/nuxt-interview/report.json`，41 项通过；外层同版启动及接口检查合计 49 项通过，前端产物 SHA-256 为 `80f2240f1848ae50517244dde335fc12f1aa3d97f1f80b08602736e947084ec3`。包含真实助手阶段确认、减少动画偏好、提纲/追问完整逐字呈现、聆听状态、320×568 侧栏局部滚动后真实点击进入提纲、320/390/430 保存失败布局、跨标签设备互斥、两段原音独立解码、真实尾块存储故障恢复、人工首文修订、在线音频与完成命令丢回执后的原操作核对。实际 Nitro 处理课堂 87、访谈 16、提醒 8 次请求，浏览器错误、外部请求和云调用均为 0。该旅程继续保持模型关闭、不发送 ASR 任务；分段 ASR 真链路与页面导航分别由上述两份证据覆盖。

后续前端构建包含交接核对成功后的卡牌收尾及管理入口短文案；以上访谈旅程仍按其实际受测哈希记录，不冒充最终冻结产物同版运行。最终交付及分范围复验以本轮实施报告为准。
