# Nuxt 迁移的运行归属与收尾检查

2026-10-18。本文说明当前开发入口与兼容边界，具体完成状态及本机证据见[最终版本收尾报告](../../docs/fusion-plan/M028-Nuxt迁移最终版本本机收尾-20261018.md)。代码检查、真实设备、生产接管和用户验收分别记录。

## 当前代码的唯一负责方

| 能力 | 当前负责方 | 旧代码的边界 |
| --- | --- | --- |
| 页面、公共控件、普通弹窗 | `frontend-pilot/app/`、`src/components/`、`src/ui/`，同一 Nuxt/Vue 根和 `KdlDialogHost` | `src/main.ts` 是独立旧 Vite 兼容入口，不进入 Nuxt 依赖闭包；旧页面控制器不接回 |
| 录音、设备占用、分块恢复 | `src/services/` 中的采集、访谈与媒体服务 | 旧录音器、prepared-microphone 和采集控制器不在 Nuxt 运行链；跨场景锁协议按清单复用 |
| 原音、首次文字与恢复任务 | 同目录下各 TS repository、转写协调器和持久命令日志 | 原七库及扩展恢复日志保持兼容，旧仓库及转写控制器不承担第二份写入 |
| 同步、导出、回顾 | TS `material-sync`、`interview-sync`、`fusion-sync` 和各导出服务 | 旧同步/导出执行器不接回；原资料导出模块只允许导入共用 `verifyMaterialAudio` |
| 课堂、资料、访谈、证据、提醒、ASR 接口 | Nitro 三个路由入口分派至框架无关 `backend/core/` 服务 | 原 HTTPS 外层保留身份、原始头、CSRF、长度及准入校验；旧 Store/API 包装重导出同一核心 |
| 派生后台任务与受控接管 | Node/TypeScript 核心、原持久队列、唯一领取与预算绑定 | 受控 supervisor 为同一 OS 进程内 API/worker 两角色；独立 worker CLI 保留。没有自动双进程滚动接管保证 |

`backend/core/*.mjs` 是配对的 TypeScript 编译产物；`backend/m028-*-store.mjs` 等是兼容重导出。文件仍是 `.mjs` 不表示另维护一套业务。部分 HTTPS/供应商装配仍以严格 `checkJs` 检查，不需要为改变扩展名而重写。

## 仍复用的资源

`scripts/verify-nuxt-runtime-ownership.mjs` 用实际静态/动态导入图核对明确清单：数据契约与格式、领域纯规则、原音字节核验、视觉效果、CSS、品牌图片，以及设备/停写协议。它们不构成第二个页面、录音器、仓库或任务执行器。

本轮冻结图含 221 个 Nuxt/TS/Vue 文件，以及契约16、纯规则12、字节核验1、效果12、样式25、品牌资源1、锁与停写协议4个复用文件。逐文件路径和哈希见本轮 `runtime-ownership-freeze.json`，数字只适用于该版本；后续重新运行检查，不用本文数字绕过新增依赖核验。

原 `frontend/`、旧 Vite 与旧服务入口继续作为兼容和回退材料保留。上述“旧控制器退出”仅指已核验的新 Nuxt 运行链，不表示真实生产服务已切换。首次正式接管仍须按[发布与回退](collection-release.md)清点实际写者、完成停写和真实资料备份；未知/离线写者不能按超时视为停止。

## 可复现检查

在 `app/` 中运行：

```powershell
npm run build:release
node scripts/verify-ui-components.mjs --strict
node scripts/verify-nuxt-runtime-ownership.mjs
```

`build:release` 依次完成核心编译、后端严格检查、Nuxt 严格类型和实际静态产物、旧 Vite 兼容、Nitro 及组合封装，不启动业务服务或选择生产版本。

完整迁移回归使用 `scripts/verify-application-release.mjs` 的固定文件清单，包含新助手播放器。执行前须准备摘要核对过的历史源码比较样本、隔离本机证书、测试浏览器与音频工具。`evidence/migration-closeout-20261018/run-regression.mjs` 保存本轮完整装配；函数接受 `evidenceDirectory`，默认写入 `evidence/application-release/` 的新时间戳目录，不再把新检查固定归入旧组件批次。不要覆盖已成功的历史 `regression-final.json`。

真实浏览器旅程统一使用 `open-frontend-pilot.mjs --nuxt --use-built-nuxt --classroom-nitro`，每种 `--verify-nuxt-*` 使用独立虚构夹具。完整名单与执行方法在本轮 `run-browser-batch.mjs`。旧 Vite 的契约旅程另记结果，不能当作 Nuxt 通过。

同版检查需同时记录前端、Nitro、API/worker 组合、源码输入及测试依赖。任一变化后重新核验受影响范围；旧通过数不合并成新版本结果。合成音频和假供应商可证明本机流程，不能替代真实手机、供应商账单或用户体验验收。
