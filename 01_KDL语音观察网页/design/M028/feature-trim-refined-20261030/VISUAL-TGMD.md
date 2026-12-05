# TGMD 演示界面视觉审查

审查日期：2026-10-30。审查范围为独立 `feature-trim-refined-20261030-a7c9` 演示，不涉及正式组件改写、真实学生资料或服务器业务调用。

本记录已实际打开查看 build-02 产生的 **62 张截图**，以及最终 build-03 的 **5 张微调补拍与 5 张报告截图，共 72 张**。范围包括 390px 的完整流程与 320×568、390×844、430×932 三种视口。不是仅据截图文件名或自动断言作结论。

截图目录：`D:/codexproject/KDL_Intelligent_Observation_Clean/01_KDL语音观察网页/design/M028/feature-trim-refined-20261030/evidence/tgmd/2026-10-30T11-24-48-264Z/`。

同批功能证据为该目录 `checks.json` 和 `evidence/tgmd-local-03.log`：81 项通过、1 项失败。失败是 Excel 导出适配缺字段，不能将这一批称为全部功能通过。最终 build-03 的报告组定向真实浏览器检查 **13 项通过、0 失败**，已成功下载 PDF、Excel 和分页 ZIP；三处界面细节也已补拍确认，详见最后一节。两批结果分开记录，不相加成一次全量检查。

## 已看截图与判断

以下文件名均对应上述目录。

| 流程 | 实际查看的截图 | 视觉判断 |
| --- | --- | --- |
| 测评列表与创建 | `tgmd-list.png`、`tgmd-create.png`、`tgmd-create-student-selector.png` | 列表卡与底部操作左右对齐；创建分成班级、测评信息、参加学生三块。班级控件已正确显示选中班级。创建表单旧校验和选择器局部留白两处问题见下表。 |
| 全动作评分 | `tgmd-score.png`、`tgmd-missing-reasons.png`、`tgmd-score-note.png`、`tgmd-score-readonly.png` | 标准文字、两次评分与 0/1 分值层次清楚；底部只有定位空缺和下一位。缺项原因与备注在评分后展开；只读仍显示原内容并禁用修改。 |
| 班级与学生 | `tgmd-roster-students.png`、`tgmd-roster-edit.png`、`tgmd-roster-add.png`、`tgmd-rosters.png`、`tgmd-roster-create.png` | 名字、编号、个人资料和编辑按钮不挤在同一段文字内；表单、日期和保存/取消可见。班级卡的操作栏灰底纳入微调。 |
| 导入 | `tgmd-import-source.png`、`tgmd-import-preview.png` | 来源输入与预览分步，核对信息没有挤进名单主页面；确认导入与返回固定在弹窗底部。 |
| 老师与协作 | `tgmd-management.png`、`tgmd-invitation-inbox.png`、`tgmd-handoff-teacher-picker.png`、`tgmd-pending-handoff.png`、`tgmd-end-blocked.png`、`tgmd-assignment-teacher-picker.png` | 组织者、邀请、交接和分配归属明确，弹窗按钮够大，待交接结束阻断有可见理由。交接中学生展开后的空操作栏需去掉。 |
| 结束与归档 | `tgmd-finish-confirm.png`、`tgmd-completed-assessment.png`、`tgmd-archive-confirm.png`、`tgmd-archived-list.png` | 确认文案与主按钮分区清楚；已完成列表以报告为主，归档入口与恢复逻辑可辨。 |
| 报告及导出 | `tgmd-person-report.png`、`tgmd-a4-person.png`、`tgmd-a4-page2.png`、`tgmd-export-menu.png`、`reports-failure.png` | 屏幕报告单列，PDF 是唯一主导出按钮；Excel/图片/分享按需展开。A4 两页在手机内完整等比预览，细字适合下载后放大阅读。失败截图真实显示旧构建的 Excel 错误；修复及最终构建复验见末节。 |

## 三种宽度逐页审查

下表每行的三个文件都已经打开查看，共 33 张；加上前表 29 张为 62 张。

| 页面 | 320×568 | 390×844 | 430×932 | 判断 |
| --- | --- | --- | --- | --- |
| 列表 | `tgmd-list-320.png` | `tgmd-list-390.png` | `tgmd-list-430.png` | 320px 左右约 16px，390/430px 约 18px；卡片和底栏共用边线。 |
| 创建 | `tgmd-create-320.png` | `tgmd-create-390.png` | `tgmd-create-430.png` | 小屏滚动正文，主按钮固定。320px 原生下拉的长说明截短，但“个人/协作测评”仍可辨，不出现横向页面溢出。 |
| 选择学生 | `tgmd-selector-320.png` | `tgmd-selector-390.png` | `tgmd-selector-430.png` | 搜索、已选、确认均可达；320px 名单在中部滚动。旧构建右侧固定滚动槽造成约 15px 额外留白，已作本演示局部修正；最终三种宽度补图见末节。 |
| 班级 | `tgmd-rosters-320.png` | `tgmd-rosters-390.png` | `tgmd-rosters-430.png` | 查看名单与用本班测评保持并排且不挤字；主要创建/导入操作始终可见。 |
| 学生列表 | `tgmd-students-320.png` | `tgmd-students-390.png` | `tgmd-students-430.png` | 姓名、性别、生日有独立行；两侧留白一致；超出可视高度的学生通过中部滚动查看。 |
| 学生表单 | `tgmd-student-form-320.png` | `tgmd-student-form-390.png` | `tgmd-student-form-430.png` | 编号与姓名两列仍可辨；性别和生日全宽，按钮没有被表单压出边界。 |
| 本场 | `tgmd-assessment-320.png` | `tgmd-assessment-390.png` | `tgmd-assessment-430.png` | 学生姓名、负责人/进度、主操作分行；避免旧版一行塞多个按钮。 |
| 管理 | `tgmd-manage-320.png` | `tgmd-manage-390.png` | `tgmd-manage-430.png` | 老师、邀请、本场信息、收尾按段落分开；320px 中部可滚动，完成本场固定可达。 |
| 评分 | `tgmd-scoring-320.png` | `tgmd-scoring-390.png` | `tgmd-scoring-430.png` | 两次并列、标准自然换行；320px 仍保留宽约 60px、高 56px 的分值按钮，未靠缩小字体或触区容纳内容。 |
| 报告 | `tgmd-report-320.png` | `tgmd-report-390.png` | `tgmd-report-430.png` | 报告主体单列、信息自然换行，PDF与其他导出在底部，无横向页面溢出。 |
| 导出菜单 | `tgmd-report-exports-320.png` | `tgmd-report-exports-390.png` | `tgmd-report-exports-430.png` | 每项单独一行；320px 全部选项及返回按钮仍处在弹窗内。 |

对应浏览器断言确认三种宽度的评分按钮至少 51.5×55.5 CSS px（设计值至少 52×56，容纳测量小数误差）、正文两侧边距至少 15px、底部评分操作在视口内、文档无横向或纵向溢出。截图目测只支持“布局有无挤压/遮挡”，精确触区以这些实际 DOM 测量为准。

430px 的部分弹窗贴近触发按钮一侧，左右外部空白不完全相等，这是复用原锚点展开方式；弹窗内部的左右内边距和底部操作边线一致。未为强行居中改变原展开/收回行为。

## 问题、修正与当前证据边界

| 问题 | 依据 | 已做修改 | 验证状态 |
| --- | --- | --- | --- |
| 原列表/评分右侧额外 15px 固定滚动槽 | build-01 卡片右边距约 33px，左约 18px | 只在独立演示给主列表、名单和弹窗滚动区覆盖 `scrollbar-gutter:auto; scrollbar-width:thin` | build-02 三种视口截图已看到正文与底栏对齐。 |
| 班级显示“请选择”、备注输入刷新丢失 | 旧构建实际 Chrome：控件显示与本机状态不一致；备注 DOM 有值，持久状态仍为空 | 演示组件显式 `modelValue` 与事件绑定改为公共组件要求的精确形式 | build-02 创建/评分旅程通过，备注刷新保留。 |
| 待交接学生展开后显示空灰条 | `tgmd-pending-handoff.png` | 无次操作时不渲染操作栏；卡内操作栏背景透明 | build-03 真实界面核对：展开区操作栏数量为 0，截图没有空灰条。 |
| 填入名称后仍显示此前“请填写测评名称” | `tgmd-create.png` | 准备表单输入/选择后清除旧校验 | build-03 点击创建触发必填提示，再填写名字，提示随即消失；截图确认。 |
| 选择学生弹窗名单区仍保留滚动槽 | `tgmd-selector-320/390/430.png` | 在 `.complete-demo` 下局部覆盖选择器名单滚动区，不改正式组件 | build-03 三种宽度均测得 `scrollbar-gutter:auto`，列表 `scrollWidth === clientWidth`；截图中的分隔线与表单内边线对齐。 |
| Excel 导出失败 | `reports-failure.png`、同目录失败文本；缺 `studentVersions`，正式协作工作表读取时异常 | 演示状态补齐学生本机编辑计数，初始/旧快照以 0 为基线，之后每次学生编辑递增；保留原成绩、来源教师和备注 | 内存验证覆盖三种导出与旧演示恢复；build-03 浏览器已实际下载 Excel 55,147B，个人/班级 PDF 和分页 ZIP 也成功。 |

学生本机编辑计数是**演示状态版本**，不是服务器业务版本；旧演示无历史计数，不追造过去编辑次数。正式导出组件、正式状态库和业务接口没有改动。

## 最终 build-03 定向复核

本机地址仍为 `http://127.0.0.1:4320/design/feature-trim-refined-20261030-a7c9/`，仅使用新建浏览器上下文的虚构资料，通过界面完成操作，没有写入真实业务资料，也没有为截图直接改演示状态。

三处微调的证据在 `evidence/tgmd-visual-final/checks.json`，以下 5 张均实际打开查看：

- `create-error-cleared-390.png`：必填错误在输入后消失；表单三段仍保持原间距。
- `selector-gutter-fixed-320.png`、`selector-gutter-fixed-390.png`、`selector-gutter-fixed-430.png`：选择器名单与搜索框/底栏内边线一致；320px 名单独立滚动，确认与取消不被挤出。
- `pending-handoff-no-empty-bar-390.png`：待交接区显示撤回操作，学生展开区只保留状态说明，没有空的操作栏或灰色占位。

报告补验见 `evidence/tgmd-reports-local-04.log` 与 `evidence/tgmd/2026-10-30T11-31-22-585Z/checks.json`（13 通过、0 失败）。该目录以下 5 张均实际打开查看：`tgmd-person-report.png`、`tgmd-a4-person.png`、`tgmd-a4-page2.png`、`tgmd-export-menu.png`、`tgmd-class-report.png`。个人与班级报告保持单列，统计说明自然换行；A4 预览两页没有文字/图表越过纸张边界；导出菜单与返回按钮保持可见。

实际下载文件：个人 PDF 598,816B、班级 PDF 760,131B、Excel 55,147B、分页图片 ZIP 742,390B。文件落盘与下载失败状态已由报告组检查；本视觉记录不将截图查看扩大为打印效果或 Office 全功能兼容验收。

本记录查看的是本机 Chrome 截图与对应可见区域，不等于真实手机软键盘、浏览器分享面板、长名单全部滚动位置、多设备同步或用户审美验收。桌面手机框的代表页及公网全量旅程由父任务另行记录，不能将本机通过写成服务器已验证。
