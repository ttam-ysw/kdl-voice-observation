# 静态 UI

当前默认：[手机卡牌 UI v1](../基准/M027-手机卡牌-v1/UI基准.md)，文件位于 `智能观察/M027-手机卡牌-v1/`。

历史基底：[智能观察 M025](智能观察/)。原版文件不是重绘稿；源码位置、线上 URL、指纹见 [来源清单](../来源清单.json)。

| 资源 | 原文件 | 复用说明 |
| --- | --- | --- |
| 高清 Logo / 裁切几何 | `assets/kdl-logo-hd.png`、`brand-asset.js` | 原图 1881×836；品牌与字母转场共用，禁止用文字重绘替代 |
| 设计变量 | `tokens.css`、`m021.css` | 保留 M021 作用域蓝/绿/红与基础变量的覆盖关系 |
| 首页、胶囊输入、GO 按钮 | `components.js`、`home-page.js`、`styles.css`、`m011.css` | 原生 DOM；首页同时依赖动态效果目录中的入场/激活函数 |
| 观察页、记录卡、状态和导出视图 | `m021-workspace.js`、`observation.css`、`export.css`、`m021.css` | 完整视图需注入业务 controller；预览仅抽取静态示例 |
| 图标、按钮、弹窗结构 | `m021-dialog.js`、`compact-dialog.js` | glyph/action/createM021Dialog；弹窗运动依赖动态效果 |
| 历史兼容与布局覆盖 | `fixed-layout.css`、`m012.css`—`m019.css`（已收录文件） | 按原站实际 link 顺序使用；m016/17/18 属于存档补充样式，不默认加入入口 |
| 共用动效样式 | `interaction.css` | 原样保存在此，动态效果索引引用同一份；不得拆分改写 |

预览首页切换“静态 UI”，可查看基础、准备课堂和记录卡三组。页面的资源库导航、说明与示例内容属于新建适配层，不是原站设计基线。

完整加载顺序由 `scripts/catalog.mjs` 的 `styles` 定义，与 M025 入口一致。使用方式见 [资源库说明](../README.md)。
