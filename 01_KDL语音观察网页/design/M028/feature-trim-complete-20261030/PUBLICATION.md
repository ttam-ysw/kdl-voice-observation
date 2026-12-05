# 完整课堂流程 Demo · 最终发布记录

2026-10-30，独立演示已经部署。用户要求与完整范围见 [README](README.md)。

- [观察端](https://preview.kdl-observe.cn/design/feature-trim-complete-20261030-d8e4f3/?role=observer)
- [管理员入口](https://preview.kdl-observe.cn/design/feature-trim-complete-20261030-d8e4f3/?role=admin)

顶部“选项”可切换老师、管理员、原按钮对照和特殊状态。原扇形卡片、翻面选择、选中抽起、卡片展开与收回直接复用正式组件。完整流程包括名单、建课、邀请、分工、观察、访谈、交接、复核、导出、管理员关课与个人完成。

## 最终同版检查

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| 新演示严格类型与 Nuxt 静态构建 | 通过 | `evidence/typecheck-final.log`、`evidence/build-final.log` |
| 项目要求的正式前端检查 | 通过；正式源文件随后未改 | `evidence/frontend-stack.log` |
| 最终公网完整浏览器旅程 | 99 项通过、0 失败 | `evidence/browser-public.json` |
| 最小手机屏幕的访谈与 TGMD 补充检查 | 5 项通过、0 失败 | `evidence/secondary-layout-public.json` |
| 公网键盘与焦点操作 | 7 项通过、0 失败 | `evidence/keyboard-public.json` |
| 公网静态资源、入口与原服务保持 | 43 项通过、0 失败 | `evidence/public-checks.json` |
| 实际课堂 ZIP、缺音 ZIP、TGMD 两页 PDF | 解包、UTF-8 文件名、内容和页数通过 | `evidence/download-checks.json` |
| 正式产品源文件保持 | 668 个文件前后哈希相同 | `evidence/product-source-before.json`、`evidence/product-source-after.json` |

浏览器检查使用独立 Chrome 临时上下文，尺寸为 320×568、390×844、430×932、1280×900。检查了原卡片选择及翻面、完整管理和个人收尾、默认接手老师、同浏览器课堂分工同步、多次访谈、不同老师身份、提纲与发言刷新恢复、未知请求核对、J01—J08 对照、TGMD 评分与报告、页面和卡片详情底部控件、无横向溢出、减少动态效果。最终完整旅程没有页面脚本错误或演示路径外的网络请求。

键盘检查包括 Tab 进入、弹窗焦点约束、Esc 恢复、原卡片空格选择及 GO 回车操作。早期失败、诊断和不同构建版本均保留；不把旧版或中间版本检查累加为最终结果。

## 发布指纹与保持范围

- 包：`feature-trim-complete-20261030-d8e4f3.tar.gz`
- SHA-256：`f77791af78a8abaaadcb75a9f4cee014e111ecf3382e494c35afd50a32cd4ca1`
- 静态文件：14 个，共 605014 字节。
- 服务器目录：`/var/www/kdl-design/feature-trim-complete-20261030-d8e4f3`。
- 发布回执：`evidence/publication-server-20261030T070059836Z.json`。
- 原应用服务、应用配置、其他 Nginx 配置和旧 preview 路由均保持；仅新增独立演示目录与地址，没有重启应用服务。
- 原功能盘点及合并 Excel、上一版精简演示、此次中间演示和正式产品功能均保留。

## 已知边界

这是可操作的前端演示：资料均为虚构，录音使用模拟文字或明确标记的示例音效，不使用真实麦克风、账号、课堂资料或收费服务。课堂与访谈资料保存在独立演示键；同一浏览器课堂分工同步不是多设备后台协作，访谈请在单一页面体验。TGMD 继续使用独立虚构测评样例。

实体 Android/iPhone、真实录音、真实多人后台协作和用户验收未由这些检查完成。没有据此删除、合并或隐藏正式产品的功能。

## 页面截图

![原卡片及桌面演示](evidence/cards-1280-final.png)

![小屏卡片详情](evidence/detail-320-final.png)
