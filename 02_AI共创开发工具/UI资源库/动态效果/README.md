# 动态效果

当前默认：[手机卡牌 UI v1](../基准/M027-手机卡牌-v1/UI基准.md)，文件位于 `智能观察/M027-手机卡牌-v1/`。

历史基底：[智能观察 M025](智能观察/)。动画文件保持原字节，配套 CSS、品牌及 DOM 构造在 [静态 UI](../静态UI/README.md)。不重新生成颜料动画或调改原版参数。

| 效果 | 原文件 / 入口 | 依赖和边界 |
| --- | --- | --- |
| 品牌入场 | `home-intro.js` → `createHomeIntro`，`motion-tokens.js` | 原首页结构、Logo、Web Animations；可跳过，卸载 destroy |
| GO 激活 / 通用按压 | `interaction-motion.js` → `createGoActivation` / `installPressMotion` | `interaction-tokens.js`、原按钮样式；独立样例主要覆盖 GO 激活 |
| 字母飞行与转场 | `interaction-motion.js` → `createPageTransition`，`letter-flight.js` | 原 Logo 裁切几何与首页结构；转场不创建真实课堂 |
| 弹窗变形 | `history-popover-motion.js` | 由静态类的 `createM021Dialog` 驱动；含焦点恢复和视口变化 |
| 颜料喷射 / 取消回收 | `m021-paint.js`、`m021-recorder.js` | Canvas、ResizeObserver；recorder 必须注入 adapter，资源库只使用模拟 adapter |
| 颜料融合成卡 / 显字 | `m021-paint-card.js`、`m021-pigment-mesh.js` | 使用 snapshotPaint 的实际粒子快照，而非另绘贴图；资源示例不调用转写 |
| 卡片更新显字 | `m021-edit-reveal.js` → `revealEditedCard` | 只负责视觉，不修改原文 |
| 卡片退出 | `m021-record-exit.js` → `createM021RecordExit` | 只隐藏示例 DOM，不删除数据 |
| 时长依赖 | `m021-capture-rules.js` | 为原 recorder/paint 闭包保留；0.8 秒/25 秒是该版本规则，不默认成为其他项目录音需求 |

预览“动态效果”提供五组：入场与激活、转场、颜料链、弹窗、卡片更新/退出。重置即可重播。系统“减少动态效果”开启时遵从原版降级，不强制播放。

`m021.css`、`observation.css`、`interaction.css` 含共用动画样式，统一留在静态目录并交叉引用；不要单独复制 JS 漏掉 CSS。调用动画不能延迟或代替实际数据保存；业务状态和视觉状态必须分离。完整迁移方法见 [资源库说明](../README.md)。
