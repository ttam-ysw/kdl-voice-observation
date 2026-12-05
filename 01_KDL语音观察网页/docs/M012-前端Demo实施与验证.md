# M012｜纯前端录音交互Demo实施与验证

日期：2026-09-08。本页保留第1轮首次实现与验证记录。最新为第2轮播放进度条修正版，电脑4185与手机4186均已更新；当前指纹、证据和运行日志以[播放进度条恢复报告](M012-播放进度条恢复.md)为准，仍待用户体验确认。

## 体验入口与范围

- 当前手机与电脑局域网入口：[M012录音交互Demo](http://172.31.216.141:4186/)。手机连接与电脑相同Wi-Fi后访问。从首页填写虚构背景、Go进入课堂，再点击准备录音；准备完成后重新按住，松手生成待处理音频卡片。原本机4185入口本次核对未运行，可按下方命令单独恢复。
- 直接体验：[录音准备](http://172.31.216.141:4186/?scenario=prepare)、[多段音频](http://172.31.216.141:4186/?scenario=many)、[异常重录](http://172.31.216.141:4186/?scenario=short)。右上角“演示场景”可切换全部20种虚构状态。
- 页面顶部持续标明虚构交互、不录音、不保存。播放没有声音；权限、自检、原音保存、损坏、页面占用与恢复均用内存场景展示。真实刷新会重置，不能用这个入口检验持久化。
- 本轮用户体验对象是界面、状态反馈和操作顺序。真实采音、原音字节、实际回放、刷新/重开保存、ASR、手机硬件和部署尚未实现或验证，不在本次UI确认内。

## 实现与已接受依据

依据[M012目标](project-history/goals/M012.md)和[已接受设计v1](../design/M012/M012-逐条录音交互设计-v1.md)。设计接受决定已由MCP核实，历史设计文档保持原字节。

- `frontend/m012-main.js`与`m012.html`提供独立Demo入口和场景面板，复用首页、建课控制器、页面转场和结束页。
- `frontend/capture-controller.js`管理准备、单次采集、保存核验、尝试关系与结束门槛；实际作用通过适配器提供。本轮唯一接入的是`mock-capture-adapter.js`，只保存虚构元数据和内存状态，不创建或保存音频字节。
- `frontend/capture-view.js`接入原有`createObservationPage`，复用顶部、录音按钮、47条声纹、完整椭圆、播放图标、卡片令牌及记录区滚动。可选录音控制器不改变M011原有默认入口行为。
- 新的记录保持待处理音频身份，显示采集顺序、时间、实际操作计时与保存状态；不填充首次原文或正式记录。过短、中断、上限和无原音均有准确的模拟状态，重录追加尝试，历史原音播放仅模拟状态。
- 保存完成时继续确保末条卡片完整可见，用户主动滚动则取消自动跟随；不会因开始下一条而重新创建已有卡片。大字号下保留字体放大和可达操作，卡片内部可滚动；长期不适用的准备说明不挤占故障处理入口。
- 本轮没有修改M006 Schema、M010数据服务、共创插件或已接受证据；未执行Git暂存、提交或推送。

## 检查结果

下表均为通过结果；浏览器模拟交互和内存场景不能替代真实音频或真实存储证据。

| 检查 | 结果 | 证据 |
|---|---|---|
| M012主要浏览器场景 | 81项通过 | [browser-results.json](../app/evidence/m012-r1/browser-results.json) |
| 大字号可达性、占用解除、首页衔接与失焦中断 | 15项通过 | [edge-results.json](../app/evidence/m012-r1/edge-results.json) |
| 工程、M010/M011及M012控制器自动测试 | 110项通过，其中M012控制器7项 | [node-tests.log](../app/evidence/m012-r1/node-tests.log) |
| M006 Schema、关系与导出合同 | 119项通过 | [m006-tests.log](../app/evidence/m012-r1/m006-tests.log) |
| M011录音椭圆、卡片入场、窄屏转场回归 | 44项通过 | [recording-results.json](../app/evidence/m012-r1/regression/m011-recording/recording-results.json) |
| M011卡片正文触摸滚动与内部滚动回归 | 11项通过 | [card-scroll-results.json](../app/evidence/m012-r1/regression/m011-scroll/card-scroll-results.json) |
| 实际4185入口 | 43项资源与构建逐字节匹配，首页→准备→按松→待转写流程通过 | [runtime-results.json](../app/evidence/m012-r1/runtime-results.json) |
| 2026-09-08局域网4186入口 | 根路径为M012，43项资源匹配；桌面Chrome 390px触摸按松流程通过，无横向溢出；实际请求验证访问边界 | [局域网检查](../app/evidence/m012-r1/runtime-lan/runtime-results.json) |

桌面Chrome使用独立临时浏览器上下文，覆盖320、390、430、768px宽度、200%文字、减少动态、键盘和中断。M012主要浏览器检查对麦克风、媒体播放、IndexedDB、localStorage、sessionStorage、fetch、XHR和WebSocket设置禁止调用哨兵，全部场景没有触发；无浏览器异常或外网请求。实际静态服务返回禁止麦克风的Permissions-Policy，CSP禁止连接及媒体加载。

控制器测试包含迟到权限结果不补录、重复开始/停止防重、未知保存结果先核对、过短及异常重录保留旧尝试、上限计时器停止、占用保护和模拟恢复。它们验证的是UI控制逻辑和虚构适配器合同，不证明真实采集所有权、数据库事务或音频完整性。

## 视觉证据

- [实际入口结果](../app/evidence/m012-r1/screenshots/live-entry.png)
- [390px录音椭圆](../app/evidence/m012-r1/screenshots/recording-390-100-false.png)
- [320px保存完成](../app/evidence/m012-r1/screenshots/saved-320-100-false.png)
- [重录及旧尝试](../app/evidence/m012-r1/screenshots/rerecord-history.png)
- [200%文字与内部滚动](../app/evidence/m012-r1/screenshots/saved-320-200-false.png)
- [200%文字下键盘到达播放按钮](../app/evidence/m012-r1/screenshots/large-text-playback-focus.png)

已目视检查录音、播放、重录和大字号截图。200%文字下不要求同屏放下卡片全部文字，内部滚动与键盘到达播放按钮另有实测；不能把桌面触摸模拟称为手机软键盘或真机结果。

## 当前版本与复现

- 前端43文件与实际构建总指纹：`890ef276f82963a03f927927501a37271b85a8947df43f00973340d3a7742f43`。
- M009已接受基线指纹：`5e67535ddab95d16dadf408bef5269486166ff6a80695818e01d271e07fc377a`。
- M012已接受设计指纹：`d3819559d1185ed1915a7773b5ebbfef370421ace09c6f88f487a8971aff2cac`。

在`01_KDL语音观察网页/app`下运行：

```powershell
node scripts/build.mjs
node scripts/serve.mjs --built --port=4185
node scripts/verify-m012-browser.mjs
node scripts/verify-m012-edges.mjs
node scripts/verify-m012-runtime.mjs
node --test tests/*.test.mjs tests/m010/*.test.mjs
node --test ../tests/m006/*.test.mjs
```

原本机入口日志与PID保存在`app/evidence/m012-r1/runtime/`。随后用户要求手机访问，已启动4186局域网服务；4185在此次核对时未运行。当前局域网启动命令为`node scripts/serve-m012-phone.mjs --host=172.31.216.141 --port=4186`，日志、PID、检查结果及[手机尺寸截图](../app/evidence/m012-r1/runtime-lan/mobile-viewport.png)保存在`app/evidence/m012-r1/runtime-lan/`。服务仅绑定选定的本机私网地址，限制同子网访问，内存中只保留已验证静态构建资源；本次未修改防火墙。实体手机访问和硬件行为未验证。前端指纹、Demo编号及共创revision 323/iteration 1均不变。后续恢复入口前仍须核对当前IP、端口和构建指纹，不以旧截图替代当前字节核对。

下一门禁是本轮UI Demo体验确认。用户接受后才接入真实录音和本机原音存储，届时单独取得REAL_RECORDING与PERSISTENCE证据，完成其余功能验证后再申请M012整体成果验收。
