# M017｜第二阶段原音ZIP实施与验证

2026-09-10。M017正式实现及适用内部验证已完成，等待用户最终验收；未代替用户确认文件可打开。

## 实际行为

已结束课堂先由M016冻结并交付账本，再开放第二张原音卡片。原音导出复用同一 `exportSetId`、`ledgerSnapshotId` 和账本冻结字节；生成 `KDL-${exportSetId}-原音.zip`，根层为 `音频索引.json` 与实际装包的原始音频。1.3使用M006-1索引，1.4使用M014-1索引，不迁移旧课堂。

撤销原音仍装包；不可播放原音保留原字节并标为 `included_unplayable`；确认无原音的记录保留 `missing_by_confirmed_exception`，不创建假文件。应配原音不存在时逐项标为 `unavailable_expected`，`packageComplete=false`，界面显示缺失数量。存在但哈希不符的字节阻断导出，不能装作有效证据。

第二阶段操作号先持久化，随后在同一个IndexedDB事务中冻结索引和整个ZIP。交付前回读验证身份、成员、哈希、CRC与索引关系；重试直接回读冻结字节。第二阶段元数据位于独立 `audioExport` 字段，原课堂快照、M016冻结账本、音频元数据和原字节保持不变。并发更新使用版本比较；失败、未知、冲突分开呈现。两份文件确认、7天提醒和清理持续锁定。

## 实现与复用

- `app/data/audio-export.mjs`：双版本索引、原字节ZIP、事务冻结、状态恢复、并发与完整性检查。
- `app/frontend/m017-export-page.js`：Demo和正式页面共用第二阶段组件，嵌入原M016正式导出面板。
- `app/frontend/m017-local-main.js`：正式结束页接入；数据服务延迟打开并可重试。
- `app/scripts/build-m017-contract.mjs`：从未改动的M006 Schema生成1.3音频索引验证器，保留源指纹。
- `app/scripts/m017-demo.mjs`、`m017-local.mjs`：独立构建及本机入口。M016正式冻结构建保留，核对指纹仍为 `fba181f455fe9d9847b85a4aca48748bfdf507bf4f3fb14c7ffbc6b4efa9d877`。

## 验证结果

| 范围 | 结果 | 证据 |
|---|---|---|
| 设计内部检查 | 通过 | `M017-设计内部检查.md` |
| 共享组件纯前端Demo | 108/108 | `app/evidence/m017-r1/browser-results.json` |
| M017数据层 | 7/7 | `app/tests/m017-audio-export.test.mjs`；全量测试日志 |
| 真实桌面Chrome、IndexedDB、下载、独立解压 | 36/36 | `app/evidence/m017-real/browser-results.json` |
| M006协议回归 | 119/119 | `app/evidence/m017-regression/m006-tests.txt` |
| M015构建与前序字节回归 | 80/80 | `app/evidence/m017-regression/m015-project.txt` |
| M015真实IndexedDB持久化 | 20/20 | `app/evidence/m017-regression/m015-persistence/persistence-results.json` |
| M016已接受Demo回归 | 62/62 | `app/evidence/m017-regression/m016-demo.txt` |
| 应用全量测试 | 199/200，1项既有失败 | `app/evidence/m017-regression/app-tests.txt` |
| 常驻入口资源核对 | 正式69项、Demo23项逐字节匹配 | `app/evidence/m017-real/runtime/verification.json` |

唯一全量失败仍是M016专项报告已记载的M014未用恢复授权时间窗用例：`tests/m014-unused-recovery.test.mjs:44`，期望401、实际200。该收费授权路径未被M017改动；它不在原音导出依赖中。本次没有把全量回归写成全通过，也没有扩展M017去修改收费授权。

## 真实浏览器证据细节

验证使用独立Chrome持久化目录、真实IndexedDB、虚构课堂与本地合成WAV及明确不可播放的合成字节；未访问用户既有浏览器数据。正常M017入口完成真实建课、结束、账本与原音下载。另用同一正式组件连接隔离测试数据库验证1.3下载、不完整包、下载抛错、交付已提交但回执未知，以及两个真实标签页的竞争与显式恢复。测试注入模块仅由临时验证服务提供，不进入产品构建。

真实缺失场景是在一个全新的隔离数据库中写入虚构账本和其余字节，故意不创建一个应配原音行；没有删除或修改任何既有课堂或原音。该数据库实际冻结不完整ZIP，浏览器下载字节与冻结结果完全相同。

首次、离线重试、完整关闭Chrome后重开三份原音ZIP都是66923字节，SHA-256均为 `20ad83a952f97112c9b0183e0fa035deebdea115832a41a541dabd5877a5bb98`。文件分别为 `audio-first.zip`、`audio-offline.zip`、`audio-full-reopen.zip`。使用内置严格读取器及Windows .NET ZipFile分别解压，成员名称、数量及逐字节结果一致。索引交叉哈希指向此次实际下载账本的TXT与JSON成员。

Windows无头Chrome在完全重开后写完Blob下载临时文件即关闭目标页，Playwright的旧Artifact通道不可再用；验证器读取Chrome实际写出的临时文件，核对预期长度与完整SHA-256后保存证据，再重新连接同一配置目录。这是沿用M016的已知测试驱动限制，详见结果中的 `harnessNotes`，不宣称目标页持续存活。

最初验证脚本误保留旧M016执行段导致服务关闭后再次访问；后续扩展又触发上述Artifact通道限制。已修正脚本并重跑，最终进程成功退出、36项通过；初次失败记录保留在 `attempt1-harness-failure.json` 与 `attempt3-download-harness-failure.json`，不作为通过证据。

## 入口和复现

- 正式本机入口：http://127.0.0.1:4198/ 。原M016服务已停止，本次在同一地址和端口启动M017；原浏览器原地址的数据位置不变，未清理、迁移或读出用户记录。收费ASR关闭。
- Demo：http://127.0.0.1:4199/ 。只有虚构内存状态，不生成ZIP。
- 正式构建：`app/dist-m017-local/`，指纹 `cb9d0a4d6ebe4ca7e21c0011e563074ba8e07af68e7c56d2acf29d98e75b1cae`。
- Demo构建：`app/dist-m017/`，指纹 `3cceb32e18ac1c5f93b5bf72e8e371bb3432961c72528318423f8bdc0de61552`。
- 运行记录：`app/evidence/m017-real/runtime/`，正式PID29080、Demo PID34672。入口只在服务运行时有效。
- app目录复现：`npm run test:m017:data`、`npm run test:m017`、`npm run test:m017:persistence`。恢复正式服务：`npm run preview:m017:local`；恢复Demo：`npm run preview:m017`。构建未变时无需重建。

## 尚未覆盖

未使用真实课堂、实体麦克风、真实ASR、手机真机或生产部署；未验证断电、存储驱逐、清站点数据、跨设备同步和KDL课后导入。浏览器下载交付不代表用户已经打开或永久保留文件。没有提交Git、推送、改变共创工具或创建人工接受决定。

## 终检修订

直接选择Demo准备场景时的状态文字和aria-busy已修正，范围与设计不变。替换Demo后按工具规则进入iteration 2，重新核对同一设计，并重新登记108项Demo与36项正式浏览器检查；前序未改动模块的回归证据继续关联。最终构建与常驻入口重新逐字节核对。
