# KDL 智能观察：当前开发入口

后续开发沿用[长期技术方向与约定](../../KDL语音观察网页-项目目标与实施计划.md#长期技术方向与后续开发约定)：同一 `frontend-pilot/` 中的 Nuxt、Vue 3、TypeScript、Pinia，公共 UI 与唯一 Reka 弹层宿主；Nitro 接口调用独立 Node/TypeScript 业务核心。运行进度和发布边界见[当前状态](../../项目当前状态.md)，完整启动与专项检查见[仓库开发入口](../../README.md#当前观察版开发入口)。

在本目录按 `.node-version`、`package.json` 和 `package-lock.json` 恢复环境；新增开发不要按下方 M009 的无依赖假设执行。

```powershell
npm ci
npm run check:frontend-stack -- --require-pilot
npm run preview:nuxt:offline
```

修改后端时另执行 `npm run check:backend-types` 及受影响接口、持久化和任务检查。前后端共用[接口基线](docs/collection-backend-contract-v1.md)，页面遵守[组件约定](docs/ui-components.md)。旧入口和历史产物保留兼容；本机预览不自动发布或启用真实收费服务。

当前新旧代码的职责与统一检查入口见[Nuxt 迁移收尾约定](docs/nuxt-migration-closeout.md)。完整回归含助手播放器，检查结果写入各自批次的新目录；最终版本须配对前端、Nitro、核心及应用包，不累加不同版本的通过数。

安卓与iPhone的独立局域网HTTPS测试见[手机测试操作说明](docs/phone-rehearsal.md)。使用独立短期证书、虚构账号与临时数据，所有真实收费服务关闭；普通本机预览不能作为手机访问入口。

以下为 M009/M010 当时的说明，只用于历史复现，原文保留。

## 历史：M009 三页面交互 Demo

当前可体验首页、观察页、结束与两步导出界面的完整模拟流程。三页复用正式前端组件，内容只在内存中模拟；没有真实录音、识别、课堂保存、音频播放或文件下载能力。界面依据为M008正式V4基线与已接受的M009动效方案；高清Logo已按用户追加要求修好透明背景并接入。

M010新增独立的会话/记录数据层与实际IndexedDB存储测试，尚未接入上述界面。实现与复现见[数据层说明](docs/m010-data-layer.md)，验收证据见`evidence/m010/`。`npm test`现包含M010合同测试，需要已安装的M006本地Ajv依赖；原有基础页面测试仍可用下方的独立命令运行。

## 本机启动

需要Node.js 22或更新版本。应用运行、构建和基础测试均只用Node内置能力，不需要安装npm依赖，也不连接云资源。在本目录打开终端：

```powershell
node scripts/build.mjs
node scripts/serve.mjs --built
```

电脑打开 <http://127.0.0.1:4173/>。若端口已占用，可加`--port=4175`；不要结束不明进程。修改前端时也可用`node scripts/serve.mjs`直接预览源码，构建预览则使用同一份组件的原字节构建产物。

另开一个终端可以独立运行后端健康检查：

```powershell
node backend/local-server.mjs
```

检查地址为 <http://127.0.0.1:4174/health>。前端不会调用它；关闭后端，首页仍可完整体验。本地健康检查只说明骨架就绪，不代表语音服务可用。两个服务都只监听本机；不提供手机联网地址或公网服务。

基础测试及本轮报告再生成：

```powershell
node --test tests/*.test.mjs
node scripts/verify-m009-motion.mjs
node scripts/verify-m009-browser.mjs
```

当前Windows主机可使用`C:/Program Files/nodejs/node.exe`代替命令中的`node`。

## 怎么体验

进入首页自动播放约2秒开场动画。页面外侧／下方的“M009 · 体验控制”可重播开场和Go水花，也可切换三页及异常状态。系统启用“减少动态效果”时省略弹跳和飞行。

1. 查看空白首页：未填写时GO禁用，两个输入框显示浅色提示。
2. 用虚构内容填写，例如观察者`demo`、对象`蓝3`；Go由暗红变亮红，弹跳并溅出红水花。
3. 点击Go，K/D/L先反向蓄力，再沿左下／正下／右下冲出，观察页从上向下依次弹入。
4. 按住录音按钮超过0.8秒，松手后模拟保存及转写；可修改文字、查看原文、撤销恢复。异常未处理时结束会被阻止。
5. 结束后先模拟导出账本，再模拟原音，最后人工确认。关闭回到已结束页，“继续导出”保留当前进度。管理记录中的清理也仅为模拟。
6. 可用Tab和Enter／空格体验焦点与按钮。刷新清空本次模拟内容。

演示本身不存储内容、不访问麦克风、不下载、不发接口或外网请求。高清Logo是1881×836真实RGBA，原始小图仍原字节保留。验证证据在`evidence/m009/`；旧M008脚本会写旧证据目录，不应对冻结历史运行。浏览器验证使用当前主机已有的Playwright和Chrome，应用运行本身无需这些工具。

## 工程分工

```text
app/
  frontend/          正式首页、共用组件与UI设计令牌
  backend/           平台无关请求核心、本机服务入口
  adapters/          Node HTTP及未来云函数的映射边界
  config/            集中本机配置，与浏览器构建隔离
  scripts/           白名单构建、本机静态预览及验证
  tests/             零依赖Node测试
  docs/              中文架构与UI实现说明
  evidence/m008/     原静态Demo历史证据，保持不变
  evidence/m008-motion/  第2轮动效检查、截图与浏览器录屏
  dist/              可再生成的静态构建产物，Git忽略
```

构建只复制`frontend/`白名单，绝不包含服务端配置、密钥、MCP或设计历史。静态预览限制路径、Host和方法，禁止接口连接、麦克风及摄像头。它是本机验证工具，不能直接当成正式云端服务部署。

云函数方向见[架构说明](docs/architecture.md)，组件与设计映射见[UI候选基线实现说明](docs/ui-baseline-implementation.md)。没有开通、部署或付费；未来实际云平台签名、认证、HTTPS、隐私和真机等仍需单独验证。

## 浏览器验证复现

浏览器检查单独需要本机现成的Playwright和Chrome；不自动安装或联网下载。当前主机：

```powershell
$env:KDL_TEST_MODULES='C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules'
$env:KDL_TEST_BROWSER='C:/Program Files/Google/Chrome/Application/chrome.exe'
node scripts/verify-browser.mjs
node scripts/verify-motion.mjs
```

路径不同的电脑只调整这两个测试变量，不更改产品代码。脚本使用自己的临时回环端口，测试后关闭浏览器和测试服务；不会给真实设备或云环境写“通过”。

## 验收顺序

V4设计已由用户接受；当前仍为候选UI基线实现。纯前端Demo验收、M008成果验收和正式基线提升是三个后续关卡，不能合并为一次“已完成”。本目录不包含自动批准用户关卡的工具。
