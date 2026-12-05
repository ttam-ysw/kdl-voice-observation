# KDL 前端组件使用约定

更新：2026-10-18，M028 iteration66。此文记录本轮组件接口与边界；最终整批状态以本批报告为准，不能仅凭组件目录或本机测试宣称真机、生产发布或用户验收完成。

组件约定沿用本页；助手更新后的同版联合结果及后续检查方法见[最终版本收尾报告](../../docs/fusion-plan/M028-Nuxt迁移最终版本本机收尾-20261018.md)和[迁移收尾约定](nuxt-migration-closeout.md)，不要把 iteration66 的历史通过数套到新版本。

## 放置与依赖

仍使用同一个 `frontend-pilot`、Nuxt、Vue 3、TypeScript 与 Pinia。公共控件在 `frontend-pilot/src/ui/`，集中导出在 `ui/index.ts`；设计变量在 `ui/tokens.css`。Reka UI 固定为 **2.11.0**，只在公共交互封装内使用。业务页面不直接导入 Reka，也不另建原生 dialog/focus trap。

公共组件只呈现状态、转发用户动作。它们不调用 API、仓库、转写、派生、预算或重试；一次点击只发一次原始事件，`currentTarget` 仍是实际控件。业务 Store、原媒体 owner、原任务、原操作号与原票据继续负责真实状态。

TGMD老师邀请、分配与交接使用 `components/TeacherActionList.vue` 和 `teacher-actions.ts` 统一行布局；邀请薄封装 `TeacherInviteList.vue` 保留原接口。列表只呈现姓名、短状态和行操作，非可用行禁用，不默认选第一位老师、不在列表内提交业务。TGMD业务组件根据服务器确认资料、原未决请求和权限提供状态；分配保留原分工代次，交接接受后才生效。短名单弹窗采用自然高度，长内容局部滚动；本次组件接入仅涉及TGMD，课堂观察的选择界面保持原样。

## 组件接口

| 组件 | 主要接口 | 使用约定 |
| --- | --- | --- |
| `KdlButton` | `tone`、`priority`、`size`、`busy`、`busyLabel`、`disabled`、`type`、`block`；`click` | 默认为 `type="button"`，表单提交明确 `type="submit"`。颜色/大小使用有限变体，不复制旧皮肤类。 |
| `KdlLink` | `href`、`tone`、`priority`、`size`、`block`；原 `click` | 真实链接保留新标签、复制地址和修饰键行为，复用按钮视觉。 |
| `KdlIconButton` | 必填 `label`，按钮状态与 `click` | 图标有可读名称，触控区域和内部图形尺寸分开。 |
| `KdlBackButton` | `label`、`disabled`；`click` | 只请求返回，页面/弹层决定返回哪一层，按钮不自行导航或播放第二次返回。 |
| `KdlMessageButton` | `count: number \| null`、`disabled`；`click` | `0` 是确认无消息；`null` 是尚未取得结果。数量与未读规则由原业务适配器提供。 |
| `KdlBadge` | `count`、`dot`、`tone`、`label`、`showZero` | 红点和 `99+` 保持同一位置规则，不靠裁切隐藏。 |
| `KdlGoButton` | `busy`、`disabled`、`label`；`click` | 保留红圆 GO 与准备状态，不替代采集服务。 |
| `KdlField` | `label`、`for`、`help`、`error`、`required` | 错误有可读文字，字段标签与说明关联；不只通过颜色表示失败。 |
| `KdlInput`、`KdlTextarea` | `v-model`、`modelModifiers`、`invalid`；原 `input/change/focus/blur` | 原输入法组合输入、数字/trim/lazy语义及原事件保持。组件 ref 通过 `getElement()` 取得真实元素。 |
| `KdlNativeSelect`、`KdlChoice` | `v-model`、原原生事件与选项 | 下拉保留手机原生选择；复选/单选保持原业务字段，不在组件内提交。 |
| `KdlTaskTabs` | `modelValue`、`items`、`label`、`navigation`；`update:modelValue/change` | 只切换当前任务，键盘有可用焦点。需要面板时给项指定 `controls`；路由分区显式 `navigation`，使用 `aria-current=page`。 |
| `KdlPageFrame`、`KdlPageHeader`、`KdlActionBar` | 头/内容/底部插槽，标题/说明/两侧操作，操作排列 | 固定上下文和主要动作，内容只在指定任务区域滚动。 |
| `KdlScrollRegion` | `label`、`padded` | 局部可达区域，不让手机整页随内容变长。 |
| `KdlStatus`、`KdlNotice` | `state`、`live` | 区分正常、加载、成功、错误、未知、待同步、离线与只读。 |
| `KdlProgress` | `value: number \| null`、`max`、必填 `label` | 无法测量时传 `null`，不编造百分比。目前只在开发样例验证；业务任务页使用真实任务状态和记录行。 |
| `KdlEmptyState` | `title`、`detail` | 空状态和读取失败分开。 |
| `KdlInfoCard`、`KdlRecordRow` | 展示/可操作状态、标题/元数据/色调、`click` | 普通信息与记录使用；学生卡牌继续由原 StudentDeck/CardScene 负责。 |

`KdlActionBar` 的 `layout` 只有 `flow`（默认）和 `two-column`。前者保留可换行的普通操作排列；后者由组件内部统一设置等宽两列，业务页仅为需要占整行的动作设置 `grid-column:1/-1`，不再自行覆盖 `display`、列宽或间距。管理首页、课堂管理两组操作和资料页已使用两列布局；“创建课堂”“结束课堂”“证据与导出”分别按业务要求占整行。不能用样式加载顺序决定操作栏布局。

普通按钮的按压由 `ui/motion/press.ts` 唯一负责，使用独立 `scale`，不改写卡牌或弹层拥有的 `transform`。公共按钮标明 `data-motion="none"`，旧全局按压安装器不能再重复处理。需要采样触发点时调用 `clearKdlPress(trigger)`。

## 弹层与焦点

`App.vue` 只放一个 `KdlDialogHost`，其 DOM 为手机内容 `#app` 内的 `#kdl-dialog-host`。所有普通窗口、全屏任务、嵌套确认及学生资料读者都使用该宿主。Portal 不挂到 `body`，也不调用 `showModal()`。宿主自己不设置另一套手机缩放；屏幕坐标通过 `hostCoordinates()` 转为宿主逻辑坐标。

`KdlDialog` 接口：

| 参数/事件 | 含义 |
| --- | --- |
| `title` | 必填可读名称，Reka Title 提供无障碍标题。 |
| `open` | 默认 `true`；受控关闭仍先执行 `beforeClose` 和完整退出。 |
| `trigger`、`host` | 原触发元素与所属应用上下文；实际 Portal 始终是应用唯一宿主。 |
| `variant` | `center`、`anchored`、`page`、`navigation`、`custom`。小窗一般用 `anchored`；`page` 复用导出轮廓铺满手机；`navigation` 用完整右移返回；`custom` 留给既有卡牌翻面。 |
| `bounded` | 需要固定内容区域的长名单/选卡窗口显式启用；普通表单按内容自然高度，受手机可用区域限制。 |
| `closeOnOutside` | 默认启用。危险确认或有特殊业务保护时显式关闭。 |
| `beforeClose(reason)` | 可以同步或异步返回 `false` 阻止关闭。原因是 `back/escape/outside/submit/navigation/programmatic`。失败/未决由业务原条件判断，通用组件不猜测保存完成。 |
| `createMotion(context)` | 领域组件可提供唯一动画工厂。context 含 `panel/body/overlay/host/trigger`，全部为普通 `HTMLElement`；不能强转原生 `HTMLDialogElement`。 |
| `initialFocus` | 需要时指定初始焦点选择器；默认选择第一个可用控件。 |
| `returnFocus` | 默认恢复原触发元素；触发点消失则回到仍存在的上层任务控件。 |
| `close(reason)` | 暴露方法，返回 `Promise<boolean>`；被保护阻止时为 `false`，完成退出才为 `true`。重复关闭复用同一个过程。 |
| `element`、`layout()` | 暴露真实面板元素与重新布局请求，不穿透 Reka 私有节点。 |
| `ready/opened/closed/close/blocked/error/update:open` | `closed/close` 在完整退出并卸载后才触发。`ready` 仅供元素/动画协调，不触发业务提交。 |

生命周期为 `closed → opening → open → closing → closed`。JS 动画与 ReKa 的 `forceMount` 配合保留退出中的内容；关闭时正文 inert，结束后才移除。快速重开复用当前可见轮廓反向衔接。只有顶层接受 Esc/点外，底层 inert；Reka 唯一负责焦点圈定和模态交互，KDL 栈只管理所属应用的底层 inert、层序与完成后的焦点返回。

`TaskDialog`、`LocalTaskDialog`、`LocalExportSurface` 是薄兼容适配，不能重新安装焦点圈定、按压监听或另一套动画。`TaskDialog` 普通表单默认自然高度，选卡/长名单传 `bounded`，内部列表滚动、操作栏固定。名单、候选对象、课堂多步表单以及结束课堂的成员清单均采用有界窗口。原 `close(false)` 和本地 `close(next)` 的调用兼容保留。

`KdlConfirmDialog` 使用同一个核心，默认阻止点外误关，点击确认只发 `confirm`；业务核验成功后显式关闭。`KdlPopover` 是同核心的非模态轻量浮层，目前没有额外菜单选择需求，因此没有叠加另一套 Popover 控制器。

## 动画与学生详情

`ui/motion/dialog-surface.ts` 继续统一小窗口和领域弹层的展开（课堂路由按下方2026-10-21双录屏规则）：沿原导出按钮的 460ms 采样轮廓、116ms 释放点、正文延迟及收回衔接。只改变外框的真实尺寸，正文先按最终宽度布局，不随外框逐帧换行，不给最终文字保留缩放/模糊。触发点及惰性替身由同一过程管理，完成清理，不残留按钮副本。

普通弹窗外壳使用 `overflow:clip`，避免展开途中聚焦字段或 `scrollIntoView` 使外框产生隐形横向滚动；滚动由正文中的列表区域负责。外壳不重复添加内边距，正文统一保留阅读留白，窗口变宽/变窄后仍按最终可用尺寸对齐。

`runPageEntry({ trigger, host, update, page, signal?, timeoutMs? })` 和 `runPageReturn({ source, host, update, page, anchor, signal?, timeoutMs? })` 返回 `{ finished, cancel }`。按2026-10-21第一段录屏，课堂从整张原卡片直接展开440ms，回到列表时读取新挂载原卡的实时位置、收回300ms；不再经过小窗的44px蓄力点。正文固定最终宽度并淡化交接，背景留在后层。`page(signal)` 必须等目标自己的DOM；更新前用惰性视觉副本遮住加载壳，保持滚动，300ms后可显示等待提示，默认15秒超时，取消／超时不重试业务，清理副本并恢复真实页面的可见性及inert。原卡不在当前列表时安全回收，不伪造业务失败。

`ui/motion/page-transition.ts` 提供 `runPageTransition` 与组件薄适配 `transitionPage(source, update, direction, target?)`，用于第二段录屏的普通页面进退。方向1为右侧进入、原页向左退让28%并压暗12%；方向-1为当前页向右退出、底页回位。480ms进入／300ms返回，页面保持不透明、不缩放。路由由 `createWorkspace.prepareRouteMotion` 在Nuxt提交前统一接管，显式返回与浏览器历史分别给方向；课堂特殊动画排除普通动画，真实媒体宿主不卸载。组件内部只在显式show／back等页面切换调用，评分、同步、筛选与换学生不触发。

普通页面与课堂整卡展开／收回共用 `createPageVisual`：沿用原Vue作用域CSS、状态属性和祖先样式语境，保持表单值与局部滚动；移除测试／业务身份标识与关联ID，不创建第二个输入或媒体所有者。根页面挂在当前 `#app` 中，弹层内部页挂在原弹层宿主内，并按各自坐标换算；课堂动画的互斥宿主不等于绘制宿主，不能给普通课堂页面额外套上旧弹层的 `.m027-card-portal` 祖先而改变学生卡排版。禁止逐节点复制所有computed属性，避免启动停顿。用于配色与布局的选择器使用语义class／data属性，不依赖data-testid。减少动态效果、resize、页面隐藏、快速反向与卸载取消后恢复静态真页。

在线课堂根节点的 `data-class-id` 来自当前课堂路由。未加入时只有摘要的“加入课堂”页，以及权限或读取失败的结果页，也是该路由的有效界面；不得仅以完整 `classroom.id` 标识页面，否则有效界面会被入口动画遮住直至15秒超时。该标识只判断目标页面归属，不代替服务端权限、完整课堂读取或成员加入确认。


学生详情继续使用原 StudentCardSurface 与真实原卡节点。`cards/detail-motion.ts` 把卡片世界坐标换算到手机宿主，保留抽出、翻背、回位、四周留白和阅读时的平面文字。数据状态更新不重建整副牌。

## 手机观察页的固定约定（2026-10-18）

本地与在线观察共用 `ObservationPlayers.vue` 和 `observation-workspace.css`。页面两侧通过 `--kdl-ui-page-inset` 统一保留20px留白，350px以下为16px；工作台、在线管理、名单、账号、课堂任务与TGMD页面沿用同一值。只有内容区内部纵向滚动，录音操作保持在屏内。不要重新引入旧 `.obs-records` 的负边距或44px固定助手行高。

2026-10-22用户补充：同级页签（如“课堂工作台／在线课堂管理”“观察／交接／资料”）点击后直接切换内容，不做页面平移或淡入淡出；浏览器历史在这些同级区域间切换也保持直接显示。课堂进入与返回、详情、卡牌和弹窗继续使用各自原动效。任务弹窗正文采用 `--kdl-ui-panel-inset` 留白，标题与正文间隔12px；矮屏只缩减上下边距，不挤掉左右留白。

顶部观察对象使用固定一行的微型卡片，超出时原生左右滑动，支持方向键与Home/End；卡片不压缩、不换行。在线课前牌组和观察页共用 `cards/palette.ts` 按同一课堂学生顺序取色，保留浅底与对应色边线/数字。不要给全部微型卡片重新指定同一种底色。

`ObservationRecordCard` 的详情、修订、回听使用无框 `KdlIconButton`，仍保留44px触摸区域与可读标签；修订红色，回听蓝色。助手头像和提示气泡共同占据内容所需高度，气泡最多展示三行摘要，点击可打开完整提示。

按iteration73用户要求，记录卡三个点直接打开“指标与复核”，不先经过“本地观察记录”的文字详情页；该入口只有一个返回栏，返回直接收回到原卡片。通过有类型的`LocalRecordView`传递入口，本地和在线保持一致；iteration74红笔直接打开文字编辑，保存成功或明确取消后收回原卡片；编辑节点保留至关闭动画完成，禁止关闭前切回详情而闪字。未保存的误退出和保存中关闭继续阻断。复核内候选判断、检查/拆分、原文/历史仍可查看，业务保存未完成时关闭继续受保护。其他工作台/进度页面的既有详情入口不变，不删除原始资料或旧回退产物。

观察记录、首次文字输入、重试确认和助手相关窗口继续使用原导出按钮的 `anchored` 展开/收回过程。记录详情用 `anchored + bounded`，不会整页横向滑入。iteration70新增的 `zoom` 小幅缩放淡入已被用户指出失去原有动效，iteration71将其移除；不能把那版作为已认可的动画基准。

助手操作菜单使用 `maxWidth=240`、两行44px按钮和自然内容高度，仅保留“切换课堂状态”和“进入访谈”；按iteration72用户补充删除重复的“查看提醒与依据”，完整提示统一从头像右侧聊天气泡进入。阶段选项也用44px行高。通过公共弹层的 `keepTriggerVisible` 参数保持真实助手头像可见，窗口从头像旁边展开/收回，不隐藏头像、不生成头像副本。该参数仅由助手菜单启用，普通窗口继续保留原触发按钮衔接；焦点、Esc、层级与关闭保护仍属于唯一Reka宿主。

针对这些页面运行 `node scripts/open-frontend-pilot.mjs --nuxt --use-built-nuxt --classroom-nitro --verify-nuxt-phone-ui`。该检查使用虚构资料、真实Nuxt/Nitro/IndexedDB及合成音频，覆盖三种手机宽度、图标、助手、横向滚动与逐帧放大/收回，不代表实体手机结果。

## 原生领域例外

检查工具按文件和具体属性匹配，不能按整页放行：

| 文件 | 精确例外 | 原因 |
| --- | --- | --- |
| `ObservationRecorder.vue` | `button[data-testid=record-button]` | 原按住/松开、pointer capture/cancel 与采集键盘交互由原状态机负责。 |
| `StudentCardScene.vue` | 原 `.subject-card` button | 原卡牌 DOM 在多个停靠点移动，保持同一实例。 |
| `DirectionSlider.vue` | `button[role=slider]` | 专用教师方向判断手势/键盘/ARIA。 |
| `DirectionSlider.vue` | `input[ref=checkbox]` | 原方向适配器的“无法评价”原生元素桥。 |
| `BrowserRecoveryPanel.vue` | `input[type=file]` | 用户显式本地文件选择，不增加自动上传或恢复。 |
| `TgmdPage.vue` | `input[type=file][data-testid=tgmd-import-file]` | 老师显式选择本机名单，在本机解析和预览后确认；不直接上传文件。 |

新增例外必须说明具体节点、唯一负责方和业务原因，不能为了消除报告而扩大整个目录豁免。

## 样例与验证

`ui/UiExamples.vue` 是同一 Nuxt 根内的开发样例：按钮状态、输入/错误/只读、所有反馈语义、消息数量、GO、小窗/全屏/确认/轻量浮层、嵌套和未决保护。入口由应用以开发条件控制，正式产物不得开放此入口。样例没有 Store/API/录音或付费调用。

在 `app/` 中执行：

```text
node scripts/verify-ui-components.mjs
node scripts/verify-ui-components.mjs --strict --output=<新的覆盖清单路径.json>
node --test tests/ui-components-boundary.test.mjs
node --test tests/ui-dialog-browser.test.mjs
npm run check:frontend-stack -- --require-pilot
```

AST 工具记录每个页面的公共组件实例、动作表达式、有限参数与精确原生例外；发现普通原生按钮/字段、原生 dialog、`showModal`、业务直导 Reka 或旧控件皮肤时报告。默认报告方便实施中盘点；`--strict` 用于收尾门禁，完整清单只能写到新文件，不覆盖旧证据。

组件浏览器检查使用隔离虚构夹具和真实 Chromium，覆盖焦点、点外/Esc、嵌套、未决保护、退出保留、快速重开、逐帧文字宽度、手机尺寸和缩放，以及进页前盖层/取消/超时、真实卡牌 DOM 身份/阅读留白/平面文字/反向回位。快速关闭使用真实键盘 Escape，核对展开未完成时的位置和旋转矩阵连续性、完整退出及原卡焦点恢复；不再向非原生弹层伪发 `cancel`。真实名单及长列表夹具另核对内部滚动、完整输入和操作栏可达。工作台、在线管理列表、名单、账号及课堂管理已实际接入公共页面、滚动、操作栏、状态和信息卡；并非只在样例里展示组件。组件测试不能替代实际课堂、转写恢复、访谈、同步导出等旅程；同版本正式 Nuxt 类型/静态产物、旧入口兼容及受影响旅程仍须分别验证。实体 Android/iOS、真实麦克风/输入法与用户认可独立记录，技术通过不会自动切换生产。

来源：项目组件统一方案与《要求.docx》；[Reka Dialog](https://reka-ui.com/docs/components/dialog)、[Reka 动画与 forceMount](https://reka-ui.com/docs/guides/animation)。
