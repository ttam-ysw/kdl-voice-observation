# UI资源库

工作区的独立 UI 资源，不是新插件，也不放在共创插件安装目录中。共创开发可以按需引用这里的资源，不新增门禁或拆出零碎产品目标。

内容按用户要求分为两类：

| 分类 | 内容 | 入口 |
| --- | --- | --- |
| 静态 UI | 品牌素材、样式变量、布局、表单、按钮、图标、记录卡与弹窗结构 | [静态 UI](静态UI/README.md) |
| 动态效果 | 品牌入场、GO 激活、字母飞行转场、弹窗变形、颜料喷射/成卡/显字、卡片退出 | [动态效果](动态效果/README.md) |

当前默认基准是 **[智能观察 · 手机卡牌 UI v1](基准/M027-手机卡牌-v1/UI基准.md)**，由用户于2026-09-29明确指定。包含39个冻结文件、7组可检索资源及完整独立预览，沿用原Logo和录音颜料效果。

首个基底 **智能观察 M025 已部署版本** 的35个原始文件继续保留，旧[来源清单](来源清单.json)及固定版本不变。新版本分别归档于两类的 `智能观察/M027-手机卡牌-v1/`，虚构适配器单独存放；均不含真实课堂数据、密钥或后端服务。

## 查看资源

在本目录运行：

```powershell
node scripts/serve.mjs
```

打开 <http://127.0.0.1:4236/>，默认显示新版基准。新版完整页面为 <http://127.0.0.1:4236/m027-mobile-v1/>。可切换两类、选择示例、重置重播。端口占用时使用 `node scripts/serve.mjs --port=4237`，不会自动终止其他服务。服务仅绑定本机。

预览适配层在 `preview/`，使用原组件/动画函数及明确的虚构数据。准备页直接使用原组件；卡片示例依据原组件结构组合，不冒充完整线上业务页面。预览无录音、ASR、模型、课堂存储、导出及外部请求；没有真实业务验证含义。部分静态 CSS 与动效共用，未为分类而拆改原 CSS。

## 给后续项目复用

共创接入已提供 [轻量资源索引](资源索引.json) 和 [调用规范](../co-creation-mcp/skills/co-creation-workflow/references/ui-resources.md)。本项目通过现有 `.co-creation/ui-resources.json` 绑定当前版本；配置属于本机项目状态，不修改 `workflow.json`，也不自动给其他项目绑定。

共创先依据[页面设计规则](页面设计规则.md)说明结构、操作归属、角色/状态和风格映射，再按类别/关键词检索，校验并导出所需依赖，实际使用后记录来源；无需你逐项选择或批准。完整页面和交互模式也要核对当前任务，不能因为资源可用就直接拼装。详见 [调用规范](../co-creation-mcp/skills/co-creation-workflow/references/ui-resources.md)。

1. 运行 `node <skill-dir>/scripts/ui-resources.mjs design --project-root <root>`，读取返回的 `references` 中 `role=rules` 的规则文件，按需读取 `role=example` 的案例；相对 `ref` 按项目根解析，`source` 为完整路径。命令不默认加载全文，可用 `--query 关键词` 筛选案例。先完成精简结构说明与风格映射；小改补变化项。未配置 `designGuidance` 的旧项目保留原有兼容行为。
2. 按两类索引选择资源；查询 `来源清单.json` 中的文件、版本和来源。当前课堂详情见[待改进实例](页面案例-待改进.md)，不作为认可模板；统一风格按现有认可基准与有效后续批注，不从该截图提取新的认可视觉值。
3. 基础 `tokens.css` 中的旧 `--kdl-primary` **不是**当前观察区主蓝。M021 页面以 `.m021-workspace, .m021-dialog` 作用域里的 `--m021-blue: #155eef` 等覆盖为准；必须保留作用域和样式加载顺序。统一风格要求同一语义一致，不要求不同状态、对象或操作都用同一颜色。
4. 原文件的相对 import 原本位于同一目录。分类归档后不要直接双击或单独拷贝一个 JS 期待运行。共创调用脚本支持选择性依赖导出，预览服务器用 `/source/` 虚拟路径保持原依赖关系；需要完整包时仍可使用原有命令：

```powershell
node scripts/export.mjs --out=导出/智能观察-M025
```

目标目录必须不存在，工具不会覆盖已有文件。导出包含 `ui.css`（原站加载顺序）、原 JS/CSS 和 Logo，不包含业务入口。使用普通静态服务或项目构建工具加载，不使用 `file://`。示例：

```html
<link rel="stylesheet" href="./智能观察-M025/ui.css">
<div class="m021-workspace" id="ui"></div>
```

```js
import { createHomePage } from './智能观察-M025/home-page.js';
const home = createHomePage({ onStart: values => console.log(values) });
document.querySelector('#ui').append(home.element);
// 卸载时 home.destroy()；录音/存储/网络必须另外实现并明确授权。
```

这些是原生 DOM + CSS + Canvas / Web Animations 资源，不是已发布的通用组件包。`createM021Workspace` 依赖业务 controller，`createM021Recorder` 依赖 adapter，不能把资源库的模拟适配器当正式录音实现。字体使用系统字体；不随库附带商业字体。KDL Logo 为项目品牌素材，收录不等于获得跨品牌使用或公开再分发授权。

## 维护边界

- 原始归档只读，衍生设计另建项目/版本目录，保留来源；不把资源库反向同步覆盖产品源码。
- 日后新增项目仍沿用“静态 UI / 项目名”和“动态效果 / 项目名”两类，不复制共创插件本体。
- 共创计划只记录采用哪个资源/版本，状态日志链接验证证据，不重复复制大段素材。
- `scripts/`、`preview/`、`验证/`、来源清单、页面设计规则与案例是支持文件，不是第三类 UI 内容。
- 用户已明确指定M027手机卡牌v1为新的UI制作基准；M025原字节与旧审批记录保留。设计参考的指定不代表完整产品目标验收或线上部署。

## 检查命令

```powershell
node --test scripts/library.test.mjs
node scripts/verify-online.mjs
node scripts/verify-browser.mjs
```

线上命令仅读取公开 UI 文件。浏览器命令需要已有 Playwright 与浏览器；可设置 `KDL_TEST_MODULES` 为已有 `node_modules`，`KDL_TEST_BROWSER` 为浏览器可执行路径；不自动联网安装。测试证据写到 `验证/`。
