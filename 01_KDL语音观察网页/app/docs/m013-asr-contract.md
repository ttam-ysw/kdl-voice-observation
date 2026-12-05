# M013 后端短音频合同 v1

本轮提供独立本机识别代理，使用 `kdl.asr.v1`。没有修改 M006 Schema，也没有接入网页录音后的自动转写或写入 M010 账本。

## 地址与身份

入口仅绑定 `127.0.0.1`，默认端口 4174。除健康检查外，必须携带 `Authorization: Bearer <本地调用令牌>`。该令牌与阿里云 API Key 独立；后者永远由后端持有。

Host 仅接受实际端口对应的 `127.0.0.1` 或 `localhost`。Origin 可缺省供本地程序调用；若存在，必须与 Host 的 HTTP origin 完全一致。当前不开放跨端口 CORS，4183/4187 录音网页仍不调用此接口。路径不允许查询串、URL 编码、反斜杠或任意上游地址。

所有响应带 `Cache-Control: no-store`。请求正文必须有正确 Content-Length，不接受 chunked、压缩或重复边界头。控制信息只允许 JSON，音频上传使用独立二进制正文。

| 方法与路径 | 作用 | 正常返回 |
|---|---|---|
| GET /health | 报告 M013、enabled、ready、限制与本次 instanceId | 200 |
| POST /api/v1/asr/jobs | 登记一项识别工作及原音描述；尚不调用上游 | 201，含 ticket |
| PUT /api/v1/asr/jobs/{ticket}/audio | 提交与登记完全相同的原音；校验后排队 | 202，含当前状态 |
| GET /api/v1/asr/jobs/{ticket} | 查询同一工作 | 200 |
| DELETE /api/v1/asr/jobs/{ticket} | 请求取消；不表示上游未计费 | 200 |

`/health` 可公开读取，但只允许本机 Host。ready 表示配置及本地解码程序路径可用，**不是账号有效、额度可用或真实识别已验证**。默认未启用时 ready=false。

## 登记正文

必须恰好包含以下字段，未知字段、嵌套值、重复字段均拒绝：

```json
{
  "version": "kdl.asr.v1",
  "instanceId": "从本次健康检查取得的实例编号",
  "sessionId": "fictional-session-001",
  "draftId": "draft-001",
  "sourceAttemptId": "attempt-001",
  "asrJobId": "client-job-001",
  "retryNumber": 0,
  "expectedAsrGeneration": 0,
  "sourceSha256": "64位小写十六进制的原音SHA256",
  "mimeType": "audio/webm;codecs=opus",
  "durationMs": 1200,
  "byteLength": 12000,
  "captureState": "saved-valid",
  "stopReason": "user-release"
}
```

此例用于说明字段，哈希、字节数及实例编号必须替换为真实测试文件的测量值。四个业务 ID 允许 1–96 个字母、数字、下划线或短横线，首字符须为字母或数字；两项代数为 0–1000000 的整数。

`saved-valid` 与 `user-release` 是受信调用方的状态声明，后端能验证音频字节，但不能替网页证明原音已持久保存。M014/第9步须先通过 M010 公共服务确认保存成功；中断、过短、达到上限待处置或未保存片段不得自动进入本接口。

PUT 的 Content-Type 必须与登记的 mimeType 完全相同，Content-Length 必须与 byteLength 相同。后端重新计算哈希、检查容器与 codec，并完整解码测量 PCM 时长。文件扩展名、浏览器品牌和声明时长都不能代替实际校验。

## 状态、去重与错误

状态顺序为 `reserved → queued → validating → processing → succeeded/failed`；未终结工作可变为 `cancelled`。

同一实例内，相同 asrJobId 和完整登记正文返回同一 ticket。更改字节哈希、时长、格式、身份或代数会被拒绝；相同课堂/草稿/采音尝试/expectedAsrGeneration 也不能换一个 asrJobId 并行重发。对同一 ticket 重复上传相同字节，返回原状态/结果，不再发上游；换字节则拒绝。

登记保留5分钟。终态从完成或取消开始保留5分钟，后台每秒清理一次；查询先即时清理。处理中不被容量回收。最多保留32项，满额返回429，不挤掉已有结果。原文只在成功结果内存中短暂保留，过期即解除引用；JavaScript 字符串不能承诺物理内存即时擦除。

过期 ticket 返回410 `JOB_UNKNOWN_OR_EXPIRED`；旧实例的登记返回409 `INSTANCE_CHANGED`。客户端必须保存 instanceId、asrJobId、ticket 和发起时的身份。断连后先查询/使用原登记，不擅自创建新工作。进程重启、窗口外重建、明确的新代重试均不具备跨重启精确一次或免重复收费保证。不能把未知结果当作未发送。

| 错误类别 | 例子 | 上游结果含义 |
|---|---|---|
| 配置/身份/请求不合法 | ASR_DISABLED、UNAUTHORIZED、INVALID_REQUEST、TOO_LARGE | not_sent |
| 原音校验失败 | HASH_MISMATCH、AUDIO_INVALID、AUDIO_DURATION_INVALID、DURATION_MISMATCH | not_sent |
| 尚未发出便取消或排队到期 | CANCELLED、QUEUE_TIMEOUT | not_sent |
| 发送后超时、网络中断或取消 | UPSTREAM_TIMEOUT、UPSTREAM_NETWORK、CANCELLED | unknown |
| 收到服务端错误、限流、空或非最终文本 | UPSTREAM_AUTH、UPSTREAM_RATE_LIMIT、UPSTREAM_EMPTY、UPSTREAM_NOT_FINAL | responded，不代表免费 |
| 过期/重启后无法查询 | JOB_UNKNOWN_OR_EXPIRED | unknown |

每个错误与结果均带 `automaticRetry:false`。失败响应只含固定错误码，不回传异常 message、请求头、原始上游正文或密钥。HTTP 202 仅表示已接收，不能当作识别成功；查询的 HTTP 200 也要检查 job.state。

## 结果与 M010 对接

job 返回完整身份、原音哈希、代数、状态、outcome，以及必要的音频校验元数据。成功才带 result：

```json
{
  "text": "服务返回的完整原始文字，包含原有空格和换行",
  "providerRequestId": "真实服务的请求标识",
  "usageDurationSeconds": 4,
  "upstreamLatencyMs": 1234
}
```

无有效计量时 usageDurationSeconds 为 null，不把它解释成零费用。音频元数据包括 sourceSha256、sourceBytes、sourceMimeType、codec、measuredDurationMs、converted、uploadSha256、uploadBytes、uploadFormat。

下一步映射为：`draftId → draftId`，`sourceAttemptId → attemptId`，`expectedAsrGeneration → 请求发起时保存的原代数`，`result.text → asrResult.text`。成功、失败与进度都通过 M010 公共命令进入，按各自 command contract 提供 operationId；不能直接改数据库或 rawText。回调时不得重新读取新代数冒充当前结果，归档顺序继续由 captureOrder 决定。

## 音频处理与资源边界

支持 WebM/Opus、Ogg/Opus 和 MP4/M4A-AAC。允许的完整 MIME 拼写集中在 backend/asr/contract.mjs。只允许一个音轨、1或2声道、8–48kHz；默认发送验证后的原字节。服务端 AUDIO_MODE=wav 时，用16kHz单声道 PCM 制作内存 WAV 副本，原音哈希不变；不会遇错自动重传 WAV。

实际解码时长必须在800–25000毫秒，声明与测量最多相差150毫秒。边界编码延迟/填充可能引发保守拒绝：本次生成器的800ms WebM解码为797.5ms，25s AAC解码为25024ms，均返回明确错误，不改写或裁剪原音来放行。MP4/M4A使用固定的 `async:pipe:0` 内存回读，支持索引位于音频尾部的文件；4MiB文件边界、损坏、时长与取消均有实测。该改动不重排、转换或覆写原音，direct模式仍提交原字节；不得把尚未支持的特殊文件静默截断为部分内容。

| 项目 | 上限 |
|---|---|
| 元数据正文 / 原音正文 / 上游响应 | 4KiB / 4MiB / 256KiB |
| 同时读入正文 / 处理音频 / 等待处理 | 2 / 2 / 4 |
| 连接 / 保留工作数 | 16 / 32 |
| 正文读入 / 排队 / 上游请求 | 8秒 / 15秒 / 30秒 |
| 每次探测或解码 | 8秒；超时或取消终止子进程 |
| 探测输出及诊断 / PCM输出 | 64KiB / 804000字节 |
| 解码输入协议 / 编解码工作线程 / 单次内存分配 | pipe；MP4增加内存async包装 / 1 / 32MiB |

每项处理最多串行启动一个探测器和一个解码器。仅允许固定demuxer和stdin输入；MP4的协议白名单为pipe,async，其他类型为pipe。不启用cache、file、HTTP或TCP协议，不执行shell或接收客户端路径。async增加一条内存缓冲线程；[FFmpeg源码](https://ffmpeg.org/doxygen/trunk/async_8c.html)中的前读与回读容量各4MiB，输入上限保持4MiB，修改上限或更换运行时须重新验证。它不生成磁盘缓存；子进程退出释放其缓冲，不宣称子进程内存物理擦除。

解码环境只传Windows路径与无色日志开关；不继承API Key、FFREPORT或代理设置。代理不创建音频临时文件；Node持有的音频Buffer在成功/失败/取消退出时清零并解除引用。原音始终由调用方另行保存。

32MiB是单次分配限制，**不是操作系统级进程总内存沙箱**。本版本用于有本机令牌的受信测试；解码器更新、OS级隔离、生产认证/速率配额和生产规模压测仍待后续验证。

## 上游固定行为

服务端固定阿里云 qwen-audio-3.0-asr-flash 与北京地域。仅允许北京业务空间专属 HTTPS 域名或官方仍支持的北京旧域名；启用 TLS 证书校验，禁止重定向和自动重试。请求仅含当前音频、format、language_hints，关闭 SSE；不发送业务身份、课文上下文、热词、分析或改写指令。只接受带最终标记的非空 output.text，逐字保留。

实现依据：[阿里云专用 HTTP API](https://help.aliyun.com/zh/model-studio/fun-asr-flash-recorded-speech-recognition-http-api)、[音频规格](https://help.aliyun.com/zh/model-studio/asr-model/)、[FFmpeg协议限制](https://ffmpeg.org/ffmpeg-protocols.html)，核查日期2026-09-08。官方文档说明润色顺滑默认关闭且暂未开放，因此没有编造额外关闭参数。真实原文保留效果仍须用获准脚本核验。
