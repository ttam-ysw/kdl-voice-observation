# M010 会话与记录数据层

本模块把M006已验收的数据合同落实为独立业务代码和IndexedDB存储。M009正式页面仍使用原来的虚构内存模型，没有接入本模块。调用数据层开始会话不等于录音器已准备好，`recorderReadinessStatus`仍为`not_checked`。

## 文件与职责

| 文件 | 职责 |
|---|---|
| `data/observation-service.mjs` | 公共入口、输入隔离、重复命令防重、字节核验、并发冲突重试 |
| `data/domain.mjs` | 会话/草稿/正式记录的显式命令、顺序归档、修订与结束门槛 |
| `data/indexeddb-store.mjs` | IndexedDB适配器；快照、字节及唯一编号在同一事务内提交 |
| `data/contract.mjs` | 每次变更执行Schema、关系及前后快照检查 |
| `data/generated/` | 从原M006文件生成的浏览器校验器和原版ajv-formats；附来源指纹和许可证 |
| `tests/m010/` | 虚构场景、Node合同测试和浏览器验证载体 |

生产调用方只使用service。store是可替换的内部适配器，不能作为允许任意修改快照的产品接口。生成校验器不联网取Schema、不在浏览器运行编译器；重新生成需要本机已安装的M006锁定依赖。

## 存储方式

默认数据库名为`kdl-observation-data-v1`，版本1，测试使用独立数据库和独立Chrome临时配置。

- `sessions`：课堂ID、内部版本、符合M006的完整快照及操作回执。版本与回执是存储层信息，不添加到M006对外数据格式。回执只保存操作编号、输入指纹和必要返回编号，不额外复制原话。
- `bytes`：按课堂隔离的原始`Uint8Array`、存储键和SHA-256；新增只使用`add`，不覆盖旧字节。
- `identities`：`finalizeId`主键，以及课堂内采集顺序、正式序号和记录ID的唯一索引。草稿没有正式序号。

提交以事务`complete`为成功，单个写入请求成功不足以返回成功。使用`durability:'strict'`提出较强持久化要求，但不把它作为断电或手机系统清理验证。

SHA-256等异步工作在事务外完成；提交时比较前一版本，发生竞争重新读取和计算，不在活跃事务内等待外部异步任务。最多重试12次，耗尽后返回`CONCURRENT_UPDATE_RETRY_REQUIRED`，保留已提交内容。这遵循[IndexedDB事务生命周期与提交规则](https://www.w3.org/TR/IndexedDB/)。

目前每次命令都会读取并核验该课堂的快照及所有已有测试字节，优先验证一致性。所选原音归档后保留临时副本，旧重录字节也保留；没有实现清理。大课堂数据量的耗时、内存与配额，以及手机存储性能尚未验证，正式手机接入前需用获准样本测量，不把本轮短小测试称为规模验收。

## 调用约定

```js
import { openObservationStore } from '../data/indexeddb-store.mjs';
import { createObservationService } from '../data/observation-service.mjs';

const store = await openObservationStore();
const service = createObservationService(store);
await service.create('fictional-class-1', {
  observer: '虚构观察者', observationTarget: '虚构黄3'
}, 'create-once');
await service.execute('fictional-class-1', { type: 'start', operationId: 'start-once' });
const { result: capture } = await service.execute('fictional-class-1', {
  type: 'beginCapture', operationId: 'capture-once'
});
// 后续录音适配器负责实际采音、播放能力与MIME/时长检查，本模块不代替它。
// 没有实际取得字节时，不能调用stageAudio并伪造音频。
store.close();
```

`create()`与`execute()`返回`{snapshot,result,replayed}`。`beginCapture`和`rerecord`的`result`含`draftId/attemptId`；后续完成回调必须带回这两个编号。

每次逻辑操作生成一个`operationId`。失败重试必须保留原编号和原输入；同一编号换内容会被拒绝。新的操作使用新编号。service不提供修改背景、覆盖原文、导出、清理或任意写入JSON的命令。

| 命令/接口 | 前提与结果 |
|---|---|
| `create`、`start` | 建立未开始会话；开始后锁定背景与配置，不宣称设备自检成功 |
| `beginCapture` | 仅进行中且前台空闲；建立草稿，不分配正式序号 |
| `stageAudio` | 传入当前草稿/尝试ID、非空字节及实际元数据；事务提交后仍为`saving` |
| `stageCapturedAudio` | M012采音专用内部扩展，同样事务暂存实际字节；允许保留解码不可用的原音，25秒上限和不可播放片段在核验后停留异常选择，未改动原`stageAudio`的兼容行为 |
| `verifyAudio` | 再次读取并核对SHA-256、大小与关联后，才标记保存成功；正常片段转入后台队列 |
| `captureUnavailable` | 当前尝试没有原音时记录失败；不能把已有原音改成无原音特例 |
| `rerecord`、`manualText` | 仅允许异常待处理状态；手打要求`confirmed:true`；重录追加尝试，不覆盖旧字节 |
| `asrProgress`、`asrResult`、`asrFailure` | 只消费外部适配器明确提供的结果；本模块没有识别或上传能力 |
| `retryAsr` | 保留失败与解决历史，再进入重试状态 |
| `edit`、`revoke`、`restore` | 带`recordId`与`expectedRevisionCount`；拒绝陈旧编辑；撤销后先恢复再修改 |
| `end` | 前台、后台及未解决事项全部清空才允许结束 |
| `read`、`readAudio` | 验证完整性后返回副本；缺失、篡改或读取失败均明确报错 |
| `readAttemptAudio` | 按课堂、草稿及尝试编号读取已核验保存的原音，返回字节与元数据副本；可读取重录前的保留尝试，保存中不可播放 |
| `readOperation` | 校验存储后读取稳定操作编号的提交回执和当前快照；响应丢失时先核对是否已提交，查不到回执才按原命令重试 |
| `recover` | 明确的恢复操作：调用方应在确认旧采集/识别任务已终止后执行，不是定时心跳或常规读取 |

`stageAudio.metadata`只接受`mimeType`、`fileExtension`、`durationMs`、`endReason`、`audioIntegrity`。时长与格式来自录音适配器，不按浏览器名称推断。正常片段必须有实际测得时长；不足800毫秒或中断不能自动转写；25000毫秒受控结束保留复核标记。数据层核对字节一致性，不能证明输入本身可播放或确为音频。

M012的`stageCapturedAudio`采用同一元数据结构及不可覆盖的字节事务，不改变M006 Schema。其`audioIntegrity:'unplayable'`只用于保存确实已取得但解码失败的字节，不能作为可播放成功依据。正常已核验片段仍是`rawText:null`的待转写草稿；M012页面未发起任何识别任务。页面录音、回放、保存及恢复通过同课堂Web Lock协调，数据层本身不申请麦克风；参见[M012真实接入报告](../../docs/M012-真实录音接入与验证.md)。

识别任务发起时读取草稿的`errorHistory.length`，把它作为`expectedAsrGeneration`连同草稿和尝试编号保留在该请求上。进度、成功和失败回调都必须带原代数；重试或恢复改变错误历史后，旧代回调被拒绝。不能在收到旧回调时重新读取新代数并冒充新请求。首次文字一旦进入待归档状态便冻结。

## 恢复与失败的具体行为

- 普通读取不改动状态；每次成功返回都是实际回读并完成核验。
- 写入途中失败：整个事务回滚，旧记录保持原样。失败时不能假设内存中尚未提交的字节已经持久化；保留原操作及输入重试。
- 已提交字节但尚未确认回读就刷新：`recover`重新核验，确实一致后才进入相应后续状态，不产生虚假转写。
- 尚在采集时意外关闭且没有取得字节：保留草稿与首次采集时间，标记异常并等待重录/明确确认手打。
- 识别处理中恢复：保留已保存字节，记录识别中断，等待重试；已经收到的待归档原话保持原样。
- 已有字节丢失或损坏：抛出`STORAGE_EXPECTED_DATA_MISSING_ON_RECOVERY`或`STORAGE_INTEGRITY_MISMATCH`，不改写可信快照、不冒充“采集时无原音”。调用方应显示技术故障并阻止继续处理。本轮不自动修复损坏数据库。
- 已结束课堂：保持结束状态、结束时间、原记录数量与全部历史；没有重开采集入口。
- 同时操作：版本比较、事务和唯一索引防丢更新；这不等于跨页面实时录音所有权管理。真实录音接入阶段必须在调用恢复前确认旧任务已停止。

## 复现验证

从`app`目录运行：

```powershell
node --test tests/m010/data.test.mjs
node scripts/verify-m010-browser.mjs
node scripts/verify-m010-project.mjs
```

重建浏览器校验器时先运行`node scripts/build-data-contract.mjs`，然后重新运行上述验证。浏览器检查使用本机已有Playwright和Chrome，可用`KDL_TEST_MODULES`、`KDL_TEST_BROWSER`覆盖路径；不会自动下载依赖。测试临时配置只包含虚构数据，实际路径记录在`evidence/m010/browser-results.json`。

结果与当前源码指纹保存在`evidence/m010/`；报告和截图证明桌面Chrome存储测试，不证明安卓/iPhone、真实录音、ASR、可播放音频、正式导出或部署。
