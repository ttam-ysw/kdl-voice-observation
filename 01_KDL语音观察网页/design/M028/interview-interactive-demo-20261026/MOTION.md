# 交互 Demo 动效更新 · 2026-10-26

用户指令：**“加上UI动态效果”**。仅作用于上一轮独立虚构 Demo，不接真实功能。

手机地址保持：https://preview.kdl-observe.cn/design/interview-demo-20261026-b4c8e1/

## 动效规则

- 页面：进入与返回按方向轻移、交叉淡入，260–320ms；原阅读位置保留。
- 弹层：340ms 向上展开、240ms 向下收回，遮罩同步淡入淡出。
- 按钮：130ms 轻按压反馈；暂停、继续和结束只对状态区与操作区做220ms过渡。
- 对话：新发言人320ms轻浮入；同一发言人的原节点保持，只追加文字。每秒计时和逐字字幕不会重新触发整页动画。
- 录音中红点缓慢呼吸，暂停停止；草稿光标轻闪，示例音效播放时波形轻动；操作提示轻浮入。
- 系统“减少动态效果”启用时立即停掉动画并移除离场快照；页面隐藏后取消过渡。快照不可聚焦、不可点击、不在可访问性树内；快速重复操作取消上一个过渡，不排队阻塞按钮。

保留上一轮布局、KDL三色和全部虚构交互。独立 `motion.js` 只管理显示过渡，不持有采音、存储或网络状态；正式应用若实施仍应归入既有 Nuxt/Vue 与公共弹层。

## 证据

- `motion-local-detail.json`：Chrome/WebKit 动效专项25项通过，覆盖页面/弹层进出、同人节点稳定、暂停红点、快速开关、运行中切换减少动态效果。
- `motion-local-verification.json`：原交互50项与30个手机布局组合通过；真实访谈11组件指纹保持。
- 公网动效25项、交互50项、30个布局组合及15项静态资源检查均通过；8文件哈希一致。结果分别保存在 `motion-public-detail.json`、`motion-public-verification.json`、`motion-public-assets-verification.json`，与本机证据分别记录。
- `motion-publication-build.json` / `motion-publication-server.json`：8个有限清单静态文件；原链接只切换 Demo 静态目录映射，保留服务器原版文件；真实应用进程、配置、其他站点及原路由保持。
- `before-motion/` 保留修改前本地文件和证据；原发布包也保留。原始测试首次将离场快照当成第二个页面而触发选择器重复，已将断言限定当前页面；没有删除离场动画来绕过检查。
- 本轮为浏览器模拟尺寸及公网静态 Demo 检查，不代表实体手机或实际访谈验收。

复验命令：`node verify-motion.mjs`、`node verify-demo.mjs`；设置 `KDL_DEMO_VERIFY_URL` 为上述地址可检查公网。构建本次有限包用 `python build-motion-publication.py`，公网静态资源用 `node verify-motion-public-assets.mjs`。均在本目录运行。
