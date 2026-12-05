# 课堂与访谈界面视觉检查

日期：2026-10-30。范围：独立 refined demo；不访问正式业务 API，不使用真实学生资料。本文为技术检查记录，用户验收待完成。

已逐张实际打开并查看 80 张不同截图：首轮课堂/访谈 64 张，加 build-02 的 320 宽补充 14 张，以及最终 build-03 的建课步骤补验 2 张。未把主套件的截图索引当作最终清单（该索引可能被定向重跑覆盖）；本次固定清单见 [visual-classroom-reviewed-manifest.json](evidence/visual-classroom-reviewed-manifest.json)。TGMD 由独立审查记录覆盖。

## 结论与修正

|编号|实际问题|处理与证据|状态|
|---|---|---|---|
|V01|访谈列表、资料、原话页右边额外占 15px，视觉左右失衡。|覆盖滚动容器 stable gutter；build-02 窄屏正文左右均 16px。|已修并实测|
|V02|结束确认的取消按钮写“继续访谈”，实际返回暂停页，含义不准确。|改为“返回访谈”；检查返回仍为已暂停。|已修并实测|
|V03|320×568 卡片最低点 462.23px，GO 顶 441px，重叠约 21.23px。|仅收紧短屏页头、上下文与辅助区域空白，保留卡片尺寸、角度、翻面和抬升；build-02 卡底 427.21px、GO 顶 446px，净距 18.79px，GO 底 528px。|已修并实测|
|V04|候选对象“×”视觉很小，原点击宽不足 44px。|定向扩大移除按钮触区到至少 44×44px；所有候选逐项量测通过。|已修并实测|
|V05|窄屏建课第一步滚至底部后下一步继承 scrollTop，第二步初始卡牌上部不在视口。|上下步切换各自 nextTick 后把内部滚动归零，字段和选卡草稿不变；最终 build-03 实测两步 scrollTop 均为 0，卡牌完整显示，名称草稿保留。|已修并在最终产物复验|

## 首轮逐页覆盖（64 张）

固定目录：`evidence/browser/2026-10-30T11-13-56-189Z/`。以下每张均实际打开查看。

|页面分组|已查看的截图|视觉结论|
|---|---|---|
|工作台与辅助入口|[observer-home](evidence/browser/2026-10-30T11-13-56-189Z/observer-home.png)、[admin-home](evidence/browser/2026-10-30T11-13-56-189Z/admin-home.png)、[local-candidates](evidence/browser/2026-10-30T11-13-56-189Z/local-candidates.png)、[local-create](evidence/browser/2026-10-30T11-13-56-189Z/local-create.png)、[my-contribution](evidence/browser/2026-10-30T11-13-56-189Z/my-contribution.png)、[help](evidence/browser/2026-10-30T11-13-56-189Z/help.png)、[demo-options](evidence/browser/2026-10-30T11-13-56-189Z/demo-options.png)、[suggestion-guide](evidence/browser/2026-10-30T11-13-56-189Z/suggestion-guide.png)|层级清楚，工作台无访谈入口和底部三导航；本地对象列表和表单留白统一。候选移除控件原触区偏小，见 V04。|
|课堂卡牌、交接与管理|[original-cards](evidence/browser/2026-10-30T11-13-56-189Z/original-cards.png)、[class-observe-tab](evidence/browser/2026-10-30T11-13-56-189Z/class-observe-tab.png)、[class-handoff-tab](evidence/browser/2026-10-30T11-13-56-189Z/class-handoff-tab.png)、[class-materials-tab](evidence/browser/2026-10-30T11-13-56-189Z/class-materials-tab.png)、[handoff](evidence/browser/2026-10-30T11-13-56-189Z/handoff.png)、[class-management](evidence/browser/2026-10-30T11-13-56-189Z/class-management.png)、[closed-class-management](evidence/browser/2026-10-30T11-13-56-189Z/closed-class-management.png)、[class-delegated-handoff](evidence/browser/2026-10-30T11-13-56-189Z/class-delegated-handoff.png)|扇形、翻转入口和 GO 保留；课堂观察/交接/资料各自有明确责任。在线管理已关课状态和操作禁用一致。390 宽未见裁牌。|
|观察、记录与复核|[local-observation](evidence/browser/2026-10-30T11-13-56-189Z/local-observation.png)、[class-readonly-observe](evidence/browser/2026-10-30T11-13-56-189Z/class-readonly-observe.png)、[record-review](evidence/browser/2026-10-30T11-13-56-189Z/record-review.png)、[record-text-edit](evidence/browser/2026-10-30T11-13-56-189Z/record-text-edit.png)、[student-card-detail](evidence/browser/2026-10-30T11-13-56-189Z/student-card-detail.png)、[class-record-list](evidence/browser/2026-10-30T11-13-56-189Z/class-record-list.png)|学生条、记录卡及底部操作未互相遮挡；复核和文字编辑弹窗有独立标题、滚动区与确认动作。只读页边距与普通页一致。|
|班级与学生管理|[class-rosters](evidence/browser/2026-10-30T11-13-56-189Z/class-rosters.png)、[class-roster-create](evidence/browser/2026-10-30T11-13-56-189Z/class-roster-create.png)、[class-roster-empty](evidence/browser/2026-10-30T11-13-56-189Z/class-roster-empty.png)、[class-roster-import-preview](evidence/browser/2026-10-30T11-13-56-189Z/class-roster-import-preview.png)、[class-students](evidence/browser/2026-10-30T11-13-56-189Z/class-students.png)、[class-student-edit](evidence/browser/2026-10-30T11-13-56-189Z/class-student-edit.png)|列表、空状态、导入预览和编辑表单边框层次可辨，未出现窄列挤压或底部操作被正文覆盖。|
|教师管理|[teacher-list](evidence/browser/2026-10-30T11-13-56-189Z/teacher-list.png)、[teacher-create](evidence/browser/2026-10-30T11-13-56-189Z/teacher-create.png)|列表操作与创建弹窗均有统一留白；简单表单保留少量纵向空白，可接受。|
|在线建课|[online-create-step1](evidence/browser/2026-10-30T11-13-56-189Z/online-create-step1.png)、[online-create-step2](evidence/browser/2026-10-30T11-13-56-189Z/online-create-step2.png)|两步标题、步骤条和底部主操作清晰；长内容使用内部滚动。320 宽从第一步底部进入第二步的滚动继承问题见 V05。|
|课堂设置、分配与邀请|[class-settings](evidence/browser/2026-10-30T11-13-56-189Z/class-settings.png)、[class-allocation](evidence/browser/2026-10-30T11-13-56-189Z/class-allocation.png)、[class-invite-teachers](evidence/browser/2026-10-30T11-13-56-189Z/class-invite-teachers.png)|设置长表单与分配/邀请列表分别承担独立任务；底部保存/确认可见。初始截图底部截断的是可继续滚动正文，而非被遮挡的控件。|
|通知与结束课堂|[class-invitation-notice](evidence/browser/2026-10-30T11-13-56-189Z/class-invitation-notice.png)、[class-end-confirm](evidence/browser/2026-10-30T11-13-56-189Z/class-end-confirm.png)|确认信息与主要操作区分明确；结束课堂危险操作有清楚提示。|
|课堂资料与导出|[class-materials](evidence/browser/2026-10-30T11-13-56-189Z/class-materials.png)、[class-export-dialog](evidence/browser/2026-10-30T11-13-56-189Z/class-export-dialog.png)、[class-materials-2](evidence/browser/2026-10-30T11-13-56-189Z/class-materials-2.png)、[class-export-dialog-2](evidence/browser/2026-10-30T11-13-56-189Z/class-export-dialog-2.png)|资料入口和导出弹窗保持相同横向对齐；未发现多层边框造成明显拥挤。|
|课堂访谈|[interview-list](evidence/browser/2026-10-30T11-13-56-189Z/interview-list.png)、[interview-timeline](evidence/browser/2026-10-30T11-13-56-189Z/interview-timeline.png)、[interview-end-confirm](evidence/browser/2026-10-30T11-13-56-189Z/interview-end-confirm.png)、[interview-sentence-edit](evidence/browser/2026-10-30T11-13-56-189Z/interview-sentence-edit.png)、[interview-revision-history](evidence/browser/2026-10-30T11-13-56-189Z/interview-revision-history.png)、[interview-tools](evidence/browser/2026-10-30T11-13-56-189Z/interview-tools.png)、[interview-materials](evidence/browser/2026-10-30T11-13-56-189Z/interview-materials.png)、[interview-details](evidence/browser/2026-10-30T11-13-56-189Z/interview-details.png)、[interview-list-2](evidence/browser/2026-10-30T11-13-56-189Z/interview-list-2.png)、[interview-roles-failure](evidence/browser/2026-10-30T11-13-56-189Z/interview-roles-failure.png)、[class-interview-from-materials](evidence/browser/2026-10-30T11-13-56-189Z/class-interview-from-materials.png)|访谈列表只有一条返回课堂页头；时间线、整理句子、工具、资料和修订记录分别有内部返回。旧构建正文右侧额外 15px 槽见 V01；结束确认返回文案见 V02。interview-roles-failure 仅为已查看的失败现场截图，不代表该用例通过。|
|响应式卡牌、观察、详情|[cards-320](evidence/browser/2026-10-30T11-13-56-189Z/cards-320.png)、[observe-320](evidence/browser/2026-10-30T11-13-56-189Z/observe-320.png)、[detail-320](evidence/browser/2026-10-30T11-13-56-189Z/detail-320.png)、[cards-390](evidence/browser/2026-10-30T11-13-56-189Z/cards-390.png)、[observe-390](evidence/browser/2026-10-30T11-13-56-189Z/observe-390.png)、[detail-390](evidence/browser/2026-10-30T11-13-56-189Z/detail-390.png)、[cards-430](evidence/browser/2026-10-30T11-13-56-189Z/cards-430.png)、[observe-430](evidence/browser/2026-10-30T11-13-56-189Z/observe-430.png)、[detail-430](evidence/browser/2026-10-30T11-13-56-189Z/detail-430.png)、[cards-1280](evidence/browser/2026-10-30T11-13-56-189Z/cards-1280.png)、[observe-1280](evidence/browser/2026-10-30T11-13-56-189Z/observe-1280.png)、[detail-1280](evidence/browser/2026-10-30T11-13-56-189Z/detail-1280.png)|390/430 和桌面 1280 卡牌与 GO 完整，桌面手机壳居中；320 观察底栏和详情弹窗完整。320×568 卡牌与 GO 原重叠，见 V03。|

## build-02 窄屏补充（14 张）

固定目录：`evidence/visual-classroom-2026-10-30T11-25-23-631Z/`。320×568；另有明确标注的 320×430 短视口。

|界面|截图|逐张结论|
|---|---|---|
|卡牌与 GO|[cards-320-final](evidence/visual-classroom-2026-10-30T11-25-23-631Z/cards-320-final.png)|扇形卡完整；选中卡仍抬升，GO 与所有卡片净距 18.79px，底部辅助文字完整。|
|本地候选对象|[candidates-320-final](evidence/visual-classroom-2026-10-30T11-25-23-631Z/candidates-320-final.png)|输入行、编号和移除按钮对齐，所有移除触区 44×44px。|
|课堂访谈列表|[interview-list-320-final](evidence/visual-classroom-2026-10-30T11-25-23-631Z/interview-list-320-final.png)|唯一返回、标题和课堂名完整；卡片距左右边缘均 16px。|
|访谈时间线|[interview-timeline-320-final](evidence/visual-classroom-2026-10-30T11-25-23-631Z/interview-timeline-320-final.png)|发言身份与气泡层级清楚，正文正常换行；底部资料与导出固定可见。|
|整理句子|[interview-edit-320-final](evidence/visual-classroom-2026-10-30T11-25-23-631Z/interview-edit-320-final.png)|弹窗四边留白清楚，正文/发言人/历史/保存排列完整。|
|短视口整理句子|[interview-edit-short-320x430](evidence/visual-classroom-2026-10-30T11-25-23-631Z/interview-edit-short-320x430.png)|保存按钮完整；发言人及更下方信息需在弹窗内滚动。这是 Chrome 视口缩短检查，不是真机键盘检查。|
|访谈资料与导出|[interview-materials-320-final](evidence/visual-classroom-2026-10-30T11-25-23-631Z/interview-materials-320-final.png)|保存状态、音频示例和导出内容块等距；固定导出按钮完整，剩余正文可滚动。|
|原话与修订记录|[interview-details-320-final](evidence/visual-classroom-2026-10-30T11-25-23-631Z/interview-details-320-final.png)|标题、说明、版本与原话正常换行；长内容纵向滚动，没有右侧多余槽。|
|结束访谈确认|[interview-end-320-final](evidence/visual-classroom-2026-10-30T11-25-23-631Z/interview-end-320-final.png)|双按钮和警示内容完整；取消文案为“返回访谈”，回到原暂停状态。|
|建课第一步顶部|[online-create-step1-320-final](evidence/visual-classroom-2026-10-30T11-25-23-631Z/online-create-step1-320-final.png)|标题、步骤条、保留草稿提示和输入项对齐；下一步固定可见。|
|建课第一步底部|[online-create-step1-bottom-320-final](evidence/visual-classroom-2026-10-30T11-25-23-631Z/online-create-step1-bottom-320-final.png)|时间与名册下拉完整，滚动到末尾可操作；下一步仍可见。|
|建课第二步初始现场|[online-create-step2-320-final](evidence/visual-classroom-2026-10-30T11-25-23-631Z/online-create-step2-320-final.png)|发现 V05：继承第一步滚动位置，卡牌上半部未初始显示。该图保留问题现场；已在 build-03 修正并补两张确认图。|
|建课第二步底部|[online-create-step2-bottom-320-final](evidence/visual-classroom-2026-10-30T11-25-23-631Z/online-create-step2-bottom-320-final.png)|指标列表、上一步与创建课堂完整，未压小文字或触区。|
|建课草稿恢复|[online-create-draft-320-final](evidence/visual-classroom-2026-10-30T11-25-23-631Z/online-create-draft-320-final.png)|收起后重新创建恢复名称和第一步，提示与实际行为一致。|

## 本轮实测与边界

[build-02 补充检查](evidence/visual-classroom-2026-10-30T11-25-23-631Z/checks.json)共 10 项通过：卡牌与 GO 至少 12px 净距、GO 完整显示、候选移除至少 44×44px、短视口编辑保存可见、访谈正文等距及最小 16px、结束取消保持暂停、建课底部主按钮可见、上一步保留名称、关闭后恢复草稿。另行断言页面错误为 0、站外请求为 0，见同目录 [screen-index.json](evidence/visual-classroom-2026-10-30T11-25-23-631Z/screen-index.json)。这些数据仅属于该次独立补充运行，不累加主套件历史数。

- 所查看页头、主体和弹窗采用普通 20px / 窄屏 16px 主要边距；原卡牌区域保留其既定几何设计。
- 长表单、长访谈在固定页头/底栏之间滚动；不会要求在一屏同时显示全部字段。截图中滚动区域边缘出现后续内容的一部分不等于操作被固定底栏遮挡。
- Chrome 视口模拟不等于实体 iOS/Android 或软键盘、触摸手感验收；扇形/翻转/进退动画由主流程检查覆盖，本文件记录静态视觉结果。
- 独立 demo 使用虚构数据和模拟访谈；此记录不表示正式系统、真实录音、语音识别或后端流程通过。
- 用户仍需确认布局和信息层级符合实际课堂习惯。当前没有将这些技术结果记作用户验收。

## 最终产物补验

最终 build-03 本机静态产物补验已完成，V05 两个方向的滚动位置都为 `0`。7 项定向检查通过：切步前确实已滚动、第二步初始置顶、返回前确实已滚动、第一步返回置顶、名称草稿保留、无页面错误、无站外请求。见 [最终两步检查](evidence/visual-classroom-creation-2026-10-30T11-31-24-043Z/checks.json)。未重复此前全量视觉截图。

已实际打开查看两张最终图：

- [第二步顶部](evidence/visual-classroom-creation-2026-10-30T11-31-24-043Z/online-create-step2-top-final.png)：弹窗标题、步骤条和全部五张扇形卡都可见；没有从指标中间开始；底部上一步/创建课堂完整。
- [第一步顶部](evidence/visual-classroom-creation-2026-10-30T11-31-24-043Z/online-create-step1-top-final.png)：返回后标题、步骤条、草稿提示与课堂名称从顶部显示，输入内容保留，下一步固定可见。

本审查范围内的 V01—V05 均已修正并有对应实际浏览器证据。未发现还需阻断本次独立演示交付的课堂/访谈视觉问题；真机体验和用户审美验收仍需分别确认。

## 后续跨页功能修正

视觉检查后，a7c9 公网整旅程发现候选同步监听造成的跨页状态回写。该问题属于状态逻辑，不改变上述已查看布局。已定位并只修正候选内容监听，新不可变 b2f6 使用独立存储键；三轮本机关课、补录、收尾定向复验通过，详见 [跨页诊断](CROSS-TAB-DIAGNOSIS.md)。原 a7c9 截图和失败证据保留；本文件不把旧版跨页失败改记为通过。
