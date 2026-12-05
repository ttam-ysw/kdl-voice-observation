# 采集协作接口字段详表 v1

核对日期：2026-10-14。与[接口与恢复基线](collection-backend-contract-v1.md)共同使用。本表按当前路由、Store及新旧前端调用整理；没有新增路由、改变运行入口或请求业务。字段后的`?`表示可省略；省略不等于null。未声明的请求字段通常被运行时白名单拒绝，不通过payload提供actor/role以代替认证。

公共类型入口为[collection-contracts.ts](../contracts/collection-contracts.ts)，是本批已经声明的协议类型；详细行为仍由现有服务器校验和本表解释。类型声明、字段详表和实际实现出现差异时，应核对并修正，不能以一个类型断言跳过校验，也不能在一个开发对话里静默改变另一端依赖的字段。

2026-10-15后端对话继续将部署/LAN包装、当前部署启动与供应商运行装配及依赖纳入内部类型检查，累计60个JS模块、39个TS文件，详见[覆盖与验证记录](../../docs/project-history/部署LAN与供应商装配类型检查-20261015.md)。本次只更新两份接口文档的类型覆盖说明；本表请求/响应字段、公共类型、版本、权限、幂等及错误语义保持。内部完整类型不会自动扩展浏览器公共DTO中的unknown投影，四文件关闭恢复的覆盖范围未扩大；类型检查不等于供应商或部署已经启用。

## 通用字段和响应识别

- 业务ID通常为1–160字符，首字符为字母或数字，其余为字母、数字、`_`、`-`。资源路径里的ID使用同一限制；访谈查询参数只允许classId/interviewId/chunkId且不重复。
- 版本是安全整数；课堂expectedRevision和证据expectedRevision可为0，材料expectedVersion至少1。具体版本作用域见主文档，不能仅根据同名字段替换。
- 业务时间按对应Store校验可解析的日期字符串；课堂计划、短观察capturedAt/recordedAt要求ISO日期形式，示例统一用带时区的ISO字符串。音频时间startMs/endMs是毫秒，字符引文位置是Unicode码点，二者不是字节位置或DOM的UTF-16位置。
- SHA-256为64位小写十六进制；原音的哈希和byteLength按原始字节计算，MIME上传值与登记字符串一致。类型正确不证明原音可解码或声音清晰。
- 成功响应的判别字段：课堂/共享资料/派生证据为protocol，访谈/提醒为schema；登录为`{ok:true}`。除登录外，不要求每个成功响应含ok。
- 以下所有示例均为虚构标识和文字，假设相关课堂、成员及分工已存在。样例不是可以向真实服务直接提交的请求，也没有真实账号、原音或密钥。

## 会话与课堂读取

| 方法及路径 | 请求 | 成功JSON |
|---|---|---|
| POST /m025-connect | `{token:string}`，仅此一个字段 | `{ok:true}`及HttpOnly/Secure/SameSite=Strict认证Cookie |
| GET /api/online/session | 无body | `{protocol:'kdl.online.v1',member,csrfToken:string}` |
| GET /api/online/workspace | 无body | `{protocol:'kdl.online.v1',revision,member,members,classes,rosters,invitations,indicators,phases,capabilities}` |
| GET /api/online/classes/:classId | 无body | `{protocol:'kdl.online.v1',revision,classroom}` |

member为`{id,displayName,role:'admin'|'observer'}`。workspace的classes为摘要，含id/title/visibility/status/plannedStartAt/plannedEndAt/indicatorIds、studentCount/memberCount/joined/canJoin/myObservationState及创建/收尾信息。观察员rosters为空数组；这不代表服务器没有名单。管理员可以查看详情，普通成员须已加入，摘要可见不等于详情或原音可读。

classroom含课堂摘要字段、rosterId/rosterVersion/schoolName/className/students、members/assignments/assignmentHistory/handoffs/captureLeases及收尾信息。students含`{id,name,number}`，后端名单的number规范化为字符串；前端投影目前也允许number。成员含memberId/joinedAt/stage、observation及reportedState。observation.state为joined/observing/paused/completed，并保留startedAt/completedAt、intervals和localSessionId。reportedState未上报时为null。

## 课堂命令

统一发送到`POST /api/online/commands`，JSON为：

```json
{
  "operationId": "op-claim-demo",
  "expectedRevision": 9,
  "command": "claimStudents",
  "payload": { "classId": "class-demo", "studentIds": ["student-demo"] }
}
```

请求没有protocol字段。成功返回`{protocol:'kdl.online.v1',revision,result}`，result按命令变化，不统一叫classroom。expectedRevision来自最近有效读取，通常是在线Store全局版本。旧回执可能保留旧revision，前端不能拿它覆盖较新的读取。

| command | payload字段 | 权限/限制及result |
|---|---|---|
| setRole | memberId, role:'admin'\|'observer', displayName? | 管理员；有效账号；不能降级最后一位有效管理员；返回成员profile |
| saveRoster | rosterId?, schoolName, className, students:[{id?,name,number}] | 管理员；1–500学生，number为1–4位数字字符串或整数且本名单不重复；更新时学生id必须来自原名单；返回roster |
| createClass | title, rosterId, studentIds, plannedStartAt, plannedEndAt, indicatorIds, visibility:'public'\|'private' | 管理员；studentIds来自名单、结束晚于开始、指标来自目录；复制名单及其版本；返回classroom |
| updateClass | classId, title?, visibility?, plannedStartAt?, plannedEndAt?, indicatorIds? | 管理员、课堂open；计划开始后时间/指标冻结；返回classroom |
| invite | classId, memberId | 管理员；课堂open、有效账号、未加入、无同人待处理邀请；返回invitation |
| respondInvitation | invitationId, action:'accept'\|'decline' | 指定收件人、邀请pending；accept时加入课堂；返回invitation |
| withdrawInvitation | invitationId | 管理员、邀请pending；返回invitation，status:withdrawn |
| joinClass | classId | 公开课堂/管理员/已加入成员；新加入要求open，私有课堂接受邀请走respondInvitation；返回classroom |
| closeClass | classId, confirmation:'END_CLASS' | 管理员、课堂open；进入closing，无observing/paused成员时closed；返回classroom |
| claimStudents | classId, studentIds, memberId? | 已加入成员可自领，替他人分配须管理员；课堂open、学生尚未被分配、目标已加入且未完成；返回classroom |
| sendHandoff | classId, studentIds, toMemberId, administratorConfirmedStopped?:true | 原负责人或管理员；来自同一人、无重叠待交接、目标已加入且未完成；管理员代发须明确确认已停录；返回handoff |
| respondHandoff | classId, handoffId, action:'accept'\|'decline'\|'cancel' | 接收者接受/拒绝，原负责人或管理员取消；accept按分工版本及录音状态再次校验；返回handoff |
| observationAction | classId, action:'start'\|'pause'\|'complete', localSessionId? | 当前成员；pause/complete要求本人无活跃录音租约；start禁止重开已完成观察，收尾中仅既有未完成观察可继续；返回classroom |
| reportPresence | classId, deviceId, stage?, recording?:boolean, pendingUploads?:number, pendingProcessing?:number | 当前成员；阶段来自phases，数量为0–100000整数；返回成员记录；不比较expectedRevision、不增加全局revision |
| beginCapture | classId, deviceId, captureId, studentIds | 当前观察中成员，学生当前属于本人，无其他本人活跃租约；冻结分工与stageAtCapture；返回captureLease |
| finishCapture | classId, deviceId, captureId | 必须是本人及该设备的已有租约；标记active:false并保留finishedAt；返回captureLease |

invitation状态pending/accepted/declined/withdrawn；handoff状态pending/accepted/declined/cancelled。handoff包括fromMemberId/toMemberId/studentIds、assignmentVersions、sentBy、administratorConfirmedStopped和时间信息。发送pending期间，原负责人继续拥有学生，accepted后服务器在事务中转换分工。reportedState.recording不等于可绕过租约检查的许可证。

课堂同一actor+operationId已有成功回执时，校验command+payload相同，并按现有规则再次核对当前账号/相关特权；beginCapture还核对租约及当前分工。expectedRevision不包含在该回执签名中。界面重试仍保留原完整请求，不能把“重新生成operationId、自动换成最新版本”当作对同一次操作的安全重放。

## 短观察原始资料

| 方法及路径 | 请求 | 成功JSON |
|---|---|---|
| GET /api/online/classes/:classId/materials | 无body | `{protocol:'kdl.shared.v1',classId,materials,state}` |
| GET /api/online/materials/:captureId | 无body | `{protocol:'kdl.shared.v1',material}` |
| PUT .../:captureId/source | `{classId,deviceId,source}` | 同上 |
| PUT .../:captureId/audio | 原始二进制body，Content-Type为source.audio.mimeType | 同上 |
| PUT .../:captureId/transcript | `{text,textSource:'asr'|'manual',recordId?,recordedAt?}` | 同上 |
| POST .../:captureId/revisions | `{operationId,expectedVersion,text,reason?}` | 同上 |
| GET .../:captureId/audio | 无body，可带单区间Range | 原音二进制，200/206；不满足范围416 |

source的完整结构：

```json
{
  "classId": "class-demo",
  "deviceId": "device-demo",
  "source": {
    "localSessionId": "local-demo",
    "draftId": "draft-demo",
    "attemptId": "attempt-demo",
    "finalizeId": "finalize-demo",
    "sequence": 1,
    "capturedAt": "2026-10-14T13:00:00.000Z",
    "durationMs": 2000,
    "audio": {
      "sha256": "0000000000000000000000000000000000000000000000000000000000000000",
      "byteLength": 1024,
      "mimeType": "audio/webm;codecs=opus"
    }
  }
}
```

样例哈希仅示意，上传必须换为实际原音哈希。sequence为正安全整数，durationMs大于0且不超过60000，byteLength为1–4MiB。短观察MIME沿用audioType白名单：webm/ogg及opus、mp4/m4a/x-m4a及AAC；具体语法见[ASR contract](../backend/asr/contract.mjs)。保存的原MIME不自动改写，上传必须完全匹配。该登记时长范围不是ASR解码及收费提交的时长许可，ASR有自己的限制和授权。

登记须有对应captureId、成员、deviceId的采集租约，localSessionId须与观察会话一致。studentIds、authorId和stageAtCapture取服务器租约，来源请求不能自行填写。相同来源重复登记必须完全一致；来源键按作者/localSessionId/draftId/attemptId去重。

material包括id/classId/authorId/deviceId/studentIds、source、captureStartedAt、stageAtCapture（旧资料可能缺失或为null）、registeredAt、audioReady、firstTranscript、effectiveText、version和revisions。新登记version:1、audioReady:false、firstTranscript:null、effectiveText:null。firstTranscript保留原上传字段，text不得空白或含NUL，最多65536字符。后续revisions追加id/actor/at/beforeText/text/reason，不覆盖firstTranscript；revision记录当前没有单独version字段，不因前端投影的可选version而制造该字段。

原音长度/类型/哈希必须匹配登记。返回audioReady:true表明本次数据库事务保存及回读校验完成；重复原音相同可取当前结果，不同字节409。首次文字上传相同可重放，不同内容409。后续修订须原采集者或已加入的管理员，expectedVersion等于当前material.version；修订去重键为captureId+actor+operationId，签名含完整input。同号同内容重放返回当前material，不增加版本。

state包含classStatus/asOf/incomplete/missingAudio/missingTranscript/unknownMemberIds/unfinishedMemberIds和members。列表成员含memberId/observationState/reportedAt以及recording/pendingUploads/pendingProcessing；未上报、过期上报可为null。未结束观察、缺材料或状态未知均可使incomplete:true；没有材料不证明该成员没有本机未补传录音。

音频读取响应含Accept-Ranges:bytes、Cache-Control:private,no-store、ETag（原SHA-256）。支持`bytes=start-end`、`bytes=start-`和`bytes=-suffix`；不支持多区间。206含Content-Range，416为空body且Content-Range为`bytes */总长`。先检查status及内容类型，再决定读取二进制或错误JSON。

## 访谈请求和读取

统一命令为`POST /api/online/interviews`，JSON必须含schema：

```json
{
  "schema": "kdl.interview.v1",
  "action": "reviseTurn",
  "operationId": "op-turn-demo",
  "payload": {
    "classId": "class-demo",
    "interviewId": "interview-demo",
    "turnId": "turn-demo",
    "expectedVersion": 2,
    "text": "示例人工修订文字"
  }
}
```

访谈command顶层没有通用expectedRevision；各动作在payload使用其自身版本。命令正常返回`{schema:'kdl.interview.v1',interview}`；saveBaseOutline返回outline，voiceprint返回profile。

| action | payload字段 | 额外约束 |
|---|---|---|
| create | classId, interviewId, deviceId, localSessionId, captureId, segmentId, startedAt, outline?:string[] | 原作者处于观察中、已有活跃租约和当前分工；新访谈开始recording；captureId不能已用于他人/既有访谈段 |
| setState | classId, interviewId, state:'recording'\|'paused'\|'interrupted'\|'completed', at, captureId?, segmentId?, lastSequence? | 恢复recording要求原作者、先前paused/interrupted、新活跃租约及新segment；lastSequence为非负安全整数 |
| registerChunk | classId, interviewId, chunk | 原作者；登记后独立上传原音，不允许覆盖同ID或重叠时间/重复序列 |
| addManualTurn | classId, interviewId, turnId, text, speakerLabel, chunkIds, audio | 原作者或已加入管理员；chunkIds原音已保存且校验，audio可为null；保留manualOriginal，firstFinal:null |
| reviseTurn | classId, interviewId, turnId, expectedVersion, text | expectedVersion对turn.version；保留旧有效文字及首次来源 |
| bindSpeaker | classId, interviewId, turnIds, identity, expectedIdentityVersions, speakerLabel? | expectedIdentityVersions为每turnId的identityVersion；可选标签须与全部指定turn一致；按当前课堂核对身份 |
| deferSpeaker | classId, interviewId, speakerLabel | 标签须对应已有turn，只记录暂缓，不自动绑定身份 |
| saveEvidence | classId, interviewId, turnId, expectedVersion, expectedIdentityVersion, expectedEvidenceRevision, units | 同时核对turn文字/身份/证据版本；追加人工证据与历史 |
| saveOutline | classId, interviewId, expectedRevision, questions:string[] | 版本对outlineRevision，至多100个非空问题，每条至多1000字符 |
| saveBaseOutline | classId, expectedVersion, questions:[{id,question,indicatorIds}] | 已加入管理员；基础提纲版本，问题ID不重复且指标合法；返回outline |
| voiceprint | classId, profileId, expectedVersion, operation, identity?, references?:[{interviewId,turnId}] | operation为prepare/identity/disable/recollect/enable/delete；prepare/identity要求已确认成员或学生身份；返回profile，不自动完成云注册 |
| classify | classId, interviewId, turnId, retry?:true | 需可用服务及完整来源；显式重试只针对允许的失败；模型结果为候选 |
| followup | classId, interviewId, retry?:true | 需可用服务；跟进问题属派生提示，不更改原话/身份；未知收费结果不得自动重发 |

除create/registerChunk等额外作者限制外，访谈编辑一般要求原作者或已加入的管理员；所有访问先校验当前成员及课堂权限。同actor+operationId的成功回执签名为action+payload，重放可能返回当时快照，之后仍须读取当前访谈。访谈生成任务和原音上传的成功状态分别判断。

chunk必填字段：`id, interviewId, segmentId, sequence, segmentSequence, startMs, endMs, capturedAt, mimeType, byteLength, sha256, durationMethod:'capture_clock'`。两种sequence为正安全整数，startMs/endMs为非负有限毫秒且endMs≥startMs，byteLength为1–16MiB。此接口沿用访谈MIME语法：audio/webm、ogg、mp4、mpeg、wav或video/webm，可带现有codecs参数；其白名单与短观察不同，不互相扩大。仅MIME匹配不代表实际声音已经解码验证。

identity为null、`{kind:'unrelated'}`或`{kind:'member'|'student',id}`；null表示未知，unrelated表示人工确认无关，不能合并。manual audio为null或`{startMs,endMs,method:'manual'}`；非null区间须被已保存chunk的时间连续覆盖。turn的文本非空、最多65536字符；speakerLabel非空、最多120字符且禁止原型污染名称。

| 方法及路径 | 成功响应 |
|---|---|
| GET /api/online/interviews?classId=:classId | `{schema:'kdl.interview.v1',interviews,outline,profiles,capabilities}`；当前顶层没有classId，核对各interview.classId |
| GET /api/online/interviews?classId=:classId&interviewId=:interviewId | `{schema:'kdl.interview.v1',interview}` |
| PUT /api/online/interviews/audio?classId=:classId&interviewId=:interviewId&chunkId=:chunkId | 原始二进制写入，成功返回`{schema:'kdl.interview.v1',interview}` |
| GET 同一audio路径 | 二进制及与短观察相同的Range规则 |

interview含id/classId/authorId/deviceId/localSessionId、state/revision/contextVersion、createdAt/updatedAt/completedAt/lastSequence、segments/turns、speakerBindings/deferredSpeakerLabels/history、outline/outlineRevision/baseOutlineVersion/transcriptionStatus。读取还投影chunks及其audioReady、chunkCount/byteLength/durationMs、missingSequences/missingSequenceRanges/missingSequenceCount、pendingAudioChunkIds/completeAudio/truncated、providerEvents/classificationJobs/classifierAvailable、pendingSpeakers、followup/advisorAvailable。missingSequences最多列1000个，完整缺失规模看missingSequenceCount及Ranges；completeAudio还要求completed、有已知lastSequence、至少一块、无缺块且所有原音已保存。本批公共类型尚未完整声明这些投影中的供应商、派生及恢复字段，使用它们时仍从unknown核对实际结构。

turn保留id/version/origin、firstFinal/manualOriginal/effectiveText、speakerLabel/identity/identityVersion、chunkIds/audio/quality/history/evidence，并投影当前source和classificationStatus。修改有效文字或身份可能使旧候选stale；stale的候选不能当成新版本正式证据。ASR事件由既有后端供应商接入留痕，不存在浏览器可伪造firstFinal的新增公开action。

## 派生证据和课堂提醒的接入边界

这两类原接口与数据格式保持。2026-10-17第4D批将实际Store、API/服务及后端提醒纯规则渐进迁入唯一TS核心并接入同一Nitro，供应商与唯一原任务实例不新增；实现和最终验证见[第4D批报告](../../docs/fusion-plan/M028-Nuxt第4D批证据与课堂提醒后端迁移-20261017.md)。完整任务/预算/恢复语义仍以对应模块与既有授权为准，不以TypeScript声明扩大调用次数。

| 方法及路径 | 请求与响应 |
|---|---|
| GET /api/online/classes/:classId/evidence | `{protocol:'kdl.evidence.v1',classId,bundles}` |
| GET /api/online/materials/:captureId/evidence | 返回bundle：protocol/materialId/revision/status/available/current/history/jobs |
| POST .../:captureId/evidence-revisions | `{operationId,expectedSourceVersion,expectedRevision,units,reason?}`；返回当前bundle |
| POST .../:captureId/classification | `{operationId,expectedSourceVersion,expectedRevision,retry?:boolean}`；返回当前bundle，已排队不代表生成完成 |
| GET /api/online/guidance?classId=:classId | `{schema:'kdl.guidance.v1',classId,memberId,state,context,available,job,evidenceScope:'classroom_reminders_only',personalScoreChanged:false}` |
| POST /api/online/guidance | `{schema:'kdl.guidance.v1',operationId,classId,action:'refresh'|'next'|'retry'|'keep-stage'}`；返回同一提醒view |

证据写入的expectedSourceVersion对material.version，expectedRevision对bundle.revision。证据revision与课堂revision、材料version互不替代。bundle.status为complete/queued/running/failed/unknown/stale/idle/unavailable；任务的outcome_unknown可能投影为bundle.status:unknown。服务未启用可返回ONLINE_EVIDENCE_UNAVAILABLE，Vue资料页可仍展示原始资料并说明派生未启用，不能把所有503都改写为“暂无证据”。

units的共享校验入口为[fusion/online-evidence.mjs](../fusion/online-evidence.mjs)。每项含id/subjectIds/indicatorIds/sourceType/source_refs/audio/status；引文source_refs含record_id/raw_revision/text_sha256/offset_unit:'unicode_code_points'/start/end/quote，必须与当前来源文字逐字及哈希一致。status为candidate/human_modified/rejected；模型产物仅candidate、audio:null。短观察sourceType为observer_description/unknown；访谈另外支持student_self_report/peer_report/interviewer_question，提问不能附学生/指标以充当学生表现证据。人工音频时间定位另存，不用模型补造缺失定位。

提醒context绑定当前阶段、本人分工和证据范围；旧上下文结果须清理或标明失效。提醒state/job里的retryAllowed与automaticRetry:false分别表示是否允许显式重试、是否自动重试。结果为outcome_unknown时不重发，failed按已有授权显式处理。提醒不改变个人得分，模型候选与人工判断仍分层保存。

两类成功回执只保存原签名，重投核对当前权限和原内容后返回当前bundle/view；不使用访谈的旧response快照。证据分类与修订仍按原顺序先检查可用/就绪，提醒GET只投影，不保存或enqueue。证据open会pump原queued，提醒open及idle不会主动开始queued；不得为统一入口自动重发unknown收费。证据JSON上限1MiB、提醒16384字节，原URL/错误/安全校验保持。

## 核对范围和维护入口

本表静态核对了m025 HTTPS守卫、三个采集API和Store、证据/提醒接入字段，以及Vue ApiClient/contracts/课堂资料Store和旧同步适配层。它不等于每个action都新增了真实HTTP测试，尤其供应商、付费派生、真实音频解码和手机交互未由本表验证。

修改公共字段时同步核对本表、公共类型、运行时校验及消费端，再完成类型与受影响接口检查。当前的检查命令、受测文件哈希和证据边界见[基线检查入口](collection-backend-contract-v1.md#可重复的检查入口)；是否可以正式交付或验收按项目记录与用户决定，不以文档补齐替代验证。
