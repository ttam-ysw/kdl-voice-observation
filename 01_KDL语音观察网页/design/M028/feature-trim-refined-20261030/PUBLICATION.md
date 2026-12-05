# 完整精简演示 · 本轮发布记录

2026-10-30，新独立版本已发布。用户要求和页面职责见 [README](README.md)。

- [观察端](https://preview.kdl-observe.cn/design/feature-trim-refined-20261030-b2f6/?role=observer)
- [管理端](https://preview.kdl-observe.cn/design/feature-trim-refined-20261030-b2f6/?role=admin)

移除底部三个全局入口，TGMD 只从工作台进入，访谈放回具体课堂。补齐 TGMD 创建、班级名单、老师分工与交接、评分、完成与重开、归档及个人/班级报告。保留原课堂卡片、选择和翻面动画，修复建课上一步、复核确认及来源返回，并逐页调整边距。

| 本轮同版检查 | 结果 | 证据 |
| --- | --- | --- |
| 课堂与访谈公网旅程 | 100 通过，0 失败 | `evidence/browser-public.json` |
| TGMD 公网完整旅程 | 85 通过，0 失败 | `evidence/tgmd-browser-public.json` |
| 键盘与焦点 | 7 通过，0 失败 | `evidence/keyboard-public.json` |
| 静态字节、响应头、旧入口与服务 | 48 通过，0 失败 | `evidence/public-checks.json` |
| 实际课堂ZIP、TGMD个人/班级PDF、Excel和图片ZIP | 解包、内容与格式检查通过 | `evidence/download-checks.json` |
| 正式源文件保持 | 804 文件前后相同，无新增/删除 | `evidence/product-source-before.json`、`evidence/product-source-after.json` |
| 最终演示源码及本地依赖 | 89 文件与最终冻结记录一致 | `evidence/frozen-source-b2f6-final.json`、`evidence/publication-source-check.json` |

实际页面截图见 [逐页图集](screen-gallery.html) 和 `evidence/screen-index.json`。自动断言不能证明美观或用户满意。构建和严格检查另见本轮对应日志，不累计旧版本结果。

保留此前 5 次含失败的检查记录，以及全部已有运行目录和日志；索引见 `evidence/verification-history.json`。上表只计入当前发布包的完整公网检查，旧版本、失败或单组排查结果均不累计。

发布包 `feature-trim-refined-20261030-b2f6.tar.gz`，SHA-256 `ec09f315fdc6caa536dd018f4958c4aaa91ff795e58e34ed8524bf7a0333ddf0`；14 个静态文件，共 761163 字节。新目录 `/var/www/kdl-design/feature-trim-refined-20261030-b2f6`，回执 `evidence/publication-server-20261030T114523614Z.json`。原应用服务、配置、其他网站与旧演示路由保持。

这是虚构资料的可操作前端演示。浏览器保存与文件下载实际执行；录音、账户和跨老师业务使用演示状态，不连接正式数据库或收费云服务。实体手机、真实录音、真实多人后台协作和用户验收未由本轮浏览器检查完成；正式产品功能没有因本轮被删除。
