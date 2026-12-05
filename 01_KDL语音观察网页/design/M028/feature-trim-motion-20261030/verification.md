# c4a2 动效验证记录

2026-10-30，M028 iteration88。只修改独立演示，不更改正式组件。对应发布 SHA256：`58835785d3ccb8743434a4ae550c01290b2193daf51ff46182b3cef4b7566b67`。

## 实施与布局

DemoClassroom 在固定标题/两个入口下方增加稳定的 flex 内容容器。切换前保存原列表滚动位置，使用公共 page-transition 生成 inert/aria-hidden、去除唯一标识的临时画面，完成/取消后清理；左右方向随入口顺序变化。DemoApp 在原常驻组件之间增加相同过渡，不卸载 TGMD；返回按钮、焦点和创建指引顺序保持。只增加新容器的布局样式，原卡牌/GO 和其他同级页签规则保持。

实际查看本机与公网两方向中间帧、固定顶栏、TGMD 进入/返回、320 窄屏、390/430 与桌面居中页面。阴影、边缘裁切仅发生于移动面板边界；稳定页面没有整页横向溢出。最终 13 张公网动效/状态图见 `evidence/motion-contact-sheet.jpg` 与 `evidence/motion/2026-10-30T14-04-07-791Z/`。本轮不是对所有业务页面重新进行逐张人工审美确认；业务页面另有自动化截图与前一轮完整布局审查。

## 实际执行

| 范围 | 结果 | 证据 |
| --- | --- | --- |
| 项目严格前端/旧版兼容 | 通过 | evidence/frontend-stack.log |
| 本演示类型检查/实际生成 | 通过 | evidence/typecheck-01.log；generate-01.log |
| 本机动效 | 48 通过 | evidence/motion/2026-10-30T13-58-22-385Z/report.json |
| 公网动效与打断 | 最终 50 通过 | evidence/motion-latest.json |
| 课堂与访谈旅程 | 100 通过，63 张截图 | evidence/browser-checks.json |
| TGMD 全范围首轮 | 84 通过；1 个旧即时返回判断失败，63 张截图 | evidence/tgmd-browser-checks.json |
| TGMD 创建组复验 | 等待返回动画结束后 11 通过，3 张截图 | evidence/tgmd-browser-checks-create.json |
| TGMD 合并去重 | 同一发布字节 85 项通过 | evidence/tgmd-combined.json |
| 键盘/焦点 | 7 通过 | evidence/keyboard-public.json |
| 公网文件/响应头/旧入口/部署回执 | 49 通过 | evidence/public-checks.json |
| 正式源码保护 | 804 文件无改动 | evidence/product-source-after.json |
| 新演示与本地依赖固定 | 89 文件未漂移 | evidence/frozen-source-c4a2-final-check.json |
| 原 b2f6 演示及本地依赖 | 89 文件未漂移 | ../feature-trim-refined-20261030/evidence/frozen-source-b2f6-final-check.json |

初次动效检查把真实面板与 inert 动画副本同时匹配，选择器区分 aria-hidden 后通过；初次报告与失败截图保留。TGMD 首轮失败是新增返回动画期间读取可见性，实际返回由 50 项动效检查和修正等待后的创建组共同验证。原始失败没有删除，也未在发布后修改应用字节。

## 发布与边界

增加独立 `/design/feature-trim-motion-20261030-c4a2/` 静态目录和对应入口，原服务、应用配置、其他网站配置及旧预览入口保持。部署回执：`evidence/publication-server-20261030T135934782Z.json`；公开文件与本地包逐项一致。

使用实际 Chrome、虚构资料和真实浏览器本地存储。动画中间帧检查临时暂停实际 Web Animations 后截图，再恢复；运行时没有测试开关。手机尺寸属于浏览器模拟；未做实体手机手感、真实协作/录音/云服务或用户验收。本轮不把整个 M028 标记完成。
