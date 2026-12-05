# M003 问题1：处理中观察与 `records[]` 边界方案

状态：问题1已由用户确认，并已同步进 M003 人工核查 JSONC、中文结构说明和状态设计草案；尚未生成 JSON Schema，也尚未实现程序代码。

记录日期：2026-09-03

用途：作为后续修订 M003 状态设计时的问题1决策检查点。其他逻辑漏洞另行逐项处理。

## 1. 最新核心原则

> 处理中区域由前台唯一的 `activeCapture` 和后台 `pendingCaptures[]` 队列组成；`records[]` 是唯一正式账本区域。一条观察在任意时刻只能属于三者之一。

- 当前正在录音、等待用户决定、正在重录或手打未确认的观察保存在 `activeCapture`。
- 原音已经安全保存、正在后台识别、识别失败待处理或识别完成等待按顺序归档的观察保存在 `pendingCaptures[]`。
- 只有已经形成完整、可归档证据的观察，才能进入 `records[]`。
- 正式序号只在记录进入 `records[]` 的瞬间生成。
- 录音失败或反复重录不占正式序号。
- 上一条进入后台识别队列后，老师可以立即录下一条；正式记录仍按采集先后归档。

## 2. 三个位置的职责

```text
activeCapture
= 当前唯一一条正在前台录制或等待老师操作的观察

pendingCaptures[]
= 已安全保存、在后台识别或等待归档的多条观察

records[]
= 已经完成归档的正式观察记录
```

`activeCapture` 负责录音中、保存中、等待用户选择、重新录音和手动文字尚未确认等前台状态。`pendingCaptures[]` 负责后台识别及其失败、恢复和按顺序归档状态。

`records[]` 不再允许出现下列表示“尚未完成”的状态：

```text
recording
saving
transcribing
pending
waiting_for_user
failed_waiting_action
```

## 3. 统一流转规则

```text
用户按住录音
→ 建立 activeCapture
→ 结束并检查音频
→ 原音安全保存并回读
→ 正常录音移入 pendingCaptures[]，立即释放录音按钮
→ 后台完成转写；期间可以录下一条
→ 满足正式归档条件
→ 生成正式 recordId 和 sequence
→ 写入 records[]
→ 从 pendingCaptures[] 移除
```

### 正常语音识别路径

正常结束、音频符合规则且原音安全保存后，先进入 `pendingCaptures[]`，观察员立即可以录下一条。语音识别成功后，再按 `captureOrder` 形成正式记录并进入 `records[]`。

达到25秒上限属于已经确认的受控结束特例：系统强制停止后，如果音频完整保存且语音识别成功，也形成正式记录，但必须设置 `needsReview=true` 和 `reviewReasons=["max_duration_reached"]`。

语音识别完全失败时继续保留在 `pendingCaptures[]`，提供“重新转写”或后续确认的备用处理，不阻止继续采集，也不把失败状态伪装成正式记录；但它会阻止最终结束课堂。

### 手动输入路径

用户点击“手动打字”后，输入过程中仍属于 `activeCapture`。只有用户点击“确认保存”后，才生成正式记录并进入 `records[]`。

已经确认一个特殊放行规则：即使没有可播放音频，用户仍可通过手动输入并点击“确认保存”形成正式记录。该记录必须如实保存以下状态：

```json
{
  "captureStatus": "failed",
  "captureResolution": "manual_entry",
  "recordStorageStatus": "saved",
  "textSource": "manual",
  "manualEntryReason": "audio_unavailable",
  "audioId": null,
  "audioIntegrity": "missing",
  "audioStorageStatus": "missing",
  "transcriptionStatus": "not_applicable",
  "errorCode": null,
  "needsReview": true,
  "reviewReasons": ["audio_evidence_missing"]
}
```

这是对“正式记录必须有原始音频证据”原则的唯一明确特例。它允许保留观察员已经确认的手动文字，但不得创建空音频文件、虚构 `audioId`，也不得显示“播放原音”按钮。导致音频不可用的错误事实继续保存在 `errorHistory`；用户已明确确认手动归档后，当前 `errorCode` 可以为 `null`。

这里的 `captureStatus=failed` 是已经结束的录音事实，不再表示记录仍在处理中；`captureResolution=manual_entry`、文字已确认且记录保存成功共同证明这条特例记录已经完成归档。

### 重新录音路径

选择“重新录音”不会创建正式记录，也不会占用正式序号。新录音完成正式归档后，才取得下一条 `sequence`。

## 4. `needsReview` 的最终职责

`needsReview` 不再决定一条观察能否进入正式账本。它只回答：

> 这条记录已经完整归档，但固定程序是否检测到明确、可枚举的技术风险，建议以后播放原音核对？

因此：

```text
是否已经完整归档？
否 → activeCapture 或 pendingCaptures[]
是 → records[]

归档后是否存在明确技术风险？
否 → needsReview=false
是 → needsReview=true
```

第一版拟保留的复核原因：

| `reviewReasons` 值 | 中文含义 |
|---|---|
| `max_duration_reached` | 达到25秒上限，可能存在尾句被截断风险 |
| `asr_low_confidence` | 语音识别服务明确返回低置信度 |
| `asr_uncertain_segment` | 语音识别服务明确返回不确定或无法识别片段 |
| `audio_evidence_missing` | 特例归档的手动记录没有可播放原音 |

正常录音、正常保存且正常转写时为 `needsReview=false`。

下列情况不能用 `needsReview` 代替未完成处理：

- 没有有效音频且用户尚未确认按特例保存手动文字；
- 录音异常中断；
- 音频不足0.8秒；
- 音频保存失败；
- 语音识别完全失败；
- 用户尚未决定重新录音还是手动打字；
- 用户正在输入但尚未确认手动文字。

这些情况应继续留在相应处理中位置：前台操作相关问题留在 `activeCapture`，已经安全保存但识别未完成或失败的内容留在 `pendingCaptures[]`。

程序不得根据观察文字“听起来奇怪”“内容复杂”或其他语义判断设置 `needsReview`。该字段只由固定技术信号触发，不调用大模型分析观察内容。

## 5. 两个边界特例的最终决定

### 5.1 没有可播放音频

允许用户选择手动打字并确认保存为正式记录。这种记录是“允许归档的证据缺失特例”，必须满足：

- `textSource=manual`；
- `captureStatus=failed`，只表示该次录音没有产生可播放原音；
- `captureResolution=manual_entry`；
- `recordStorageStatus=saved`；
- `manualEntryReason=audio_unavailable`；
- `audioId=null`，不创建虚假音频资产；
- `audioIntegrity=missing`；
- `audioStorageStatus=missing`；
- `transcriptionStatus=not_applicable`；
- `errorCode=null`，表示用户已按特例完成当前处理；
- `needsReview=true`；
- `reviewReasons` 必须包含 `audio_evidence_missing`；
- 原始错误事实继续保留在 `errorHistory`。

### 5.2 达到25秒上限

采用以下固定路径：

```text
达到25秒
→ 系统强制停止
→ 音频完整保存
→ 自动语音识别成功
→ 正式归档
→ needsReview=true
→ reviewReasons=["max_duration_reached"]
```

该路径把25秒停止视为固定程序主动执行的受控结束，不再一律进入“重新录音／手动打字”。音频完整保存后进入 `pendingCaptures[]`；识别成功才自动归档，识别失败则保留在后台待处理队列，音频不完整或保存失败仍留在前台相应处理状态。

以上两项是用户在 v2.4 之后作出的新决定，现已同步进后续草案修订。独立保留本文件，是为了以后检查程序实现有没有偏离用户确认的课堂边界。

## 6. 后续落实时的验收标准

- 一条观察不会同时出现在 `activeCapture`、`pendingCaptures[]` 与 `records[]` 中的两个以上位置。
- 上一条原音保存并进入后台队列后，录音按钮可立即用于下一条；后台返回先后不会改变正式记录的课堂顺序。
- `records[]` 中不存在录音中、保存中、等待选择或失败待处理状态。
- 正式序号只在进入 `records[]` 时生成且不复用。
- 手动文字未确认前不会进入正式账本。
- 没有可播放音频的手动特例必须显式标记 `audio_evidence_missing`，且不得生成虚假音频引用。
- 达到25秒上限的记录只有在音频完整保存且识别成功后才能自动归档。
- `needsReview` 只有固定技术原因，并配套非空 `reviewReasons[]`。
- `needsReview=false` 时 `reviewReasons[]` 必须为空。
- 不根据观察文字内容做语义判断。
