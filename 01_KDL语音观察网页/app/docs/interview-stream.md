# 持续 PCM 访谈开发入口

本模块新增 `kdl.interview.stream.v1`。架构、接口、证据、兼容回退和测试站接续见[完整实施记录](../../docs/fusion-plan/M028-持续WebSocket与追加存储重构-20261025.md)。

浏览器原音在 `kdl-interview-stream-v1` 独立块库，服务器在原访谈 SQLite 的 `interview_stream_*` 表。不要在 session、计时状态或转写 journal 中嵌入完整 PCM；不要把 `send()`、供应商接收或临时字幕当保存证明。原音块写后校验才确认，首文保存和派生任务分开。

新访谈使用 AudioWorklet/Worker；本地转写仍通过旧 ASR 协议适配，在线使用同源 WSS。旧数据库及接口继续读取，禁止批量重写历史原音、首文或未知任务。未知收费请求只核对原号，显式重转留下新尝试与原记录。

在 `app/` 下构建：

```powershell
npm run build:release
node --test tests/interview-stream.test.mjs tests/interview-stream-https.test.mjs
node --test tests/interview-stream-browser.test.mjs tests/interview-stream-client-browser.test.mjs tests/interview-stream-backup-browser.test.mjs tests/interview-stream-long-browser.test.mjs
node scripts/open-frontend-pilot.mjs --nuxt --use-built-nuxt --classroom-nitro --verify-nuxt-interview
node scripts/check-interview-stream-rollback.mjs dist-application/build-manifest.json
```

测试需要项目现有 Playwright/Chrome、Windows 隔离证书工具和可写临时目录；使用虚构资料与假供应商。`KDL_STREAM_BACKLOG_BLOCKS=1500` 生成五分钟音频积压，墙钟断网仍单独记录。`KDL_STREAM_TEST_WEBKIT=1` 使用 Windows WebKit 持久 profile，运行两分钟合成块验证，不声称 iOS 麦克风或小时级录音通过。

`scripts/build-interview-websocket.mjs` 固定构建 ws 8.22.0 的纯 JS 运行依赖、许可证与来源回执，加入核心输入及组合包。不要恢复运行时从开发 `node_modules` 取包的做法，也不要手改生成产物。

服务仍使用[原私有讯飞配置](iflytek-interview.md)，WSS 不下发密钥或供应商签名 URL。原授权与累计用量继续使用；本模块的构建或测试不是新增真实云调用或部署授权。
