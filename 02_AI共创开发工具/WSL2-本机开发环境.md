# 本机 WSL2 开发环境

配置与验证日期：2026-09-28。

## 环境和工作树

- WSL 2.9.13，`Ubuntu-24.04` 运行在 WSL2；默认普通用户为 `kdl`。
- Linux 中已安装 Node.js 24.21.0、npm 11.19.0、Git 2.43.0 和 Python 3.12.3。Linux 用户的密码只在本机设置，不进入项目文件。
- Windows 项目根为 `D:\codexproject\KDL_Intelligent_Observation_Clean`；Ubuntu 中为 `/mnt/d/codexproject/KDL_Intelligent_Observation_Clean`。在 PowerShell 输入 `wsl.exe -d Ubuntu-24.04 --cd /mnt/d/codexproject/KDL_Intelligent_Observation_Clean` 可进入项目。在 Ubuntu 交互式终端也可输入 `cdkdl`。
- 当前以 Windows 工作树为唯一源。共创 MCP 仍绑定 Windows `projectRoot` 和现有 `projectId`；Linux 命令在同一工作树上运行，不复制 `.co-creation/`，不创建另一份共创状态。

## 开发与验证

当前默认在 Windows 的 D 盘工作树中进行日常编辑、Git、文件搜索、Node/Python 构建和测试。需要核对 Linux 兼容性时再进入 Ubuntu；文件密集型验证优先在 Ubuntu 原生临时目录中进行，并保留 Windows 工作树为唯一源。

在 Ubuntu 中进入 `01_KDL语音观察网页/app` 后，运行 `npm test` 可执行网页 Node 测试。`npm run build` 会写入该目录现有的 `dist/`；核对 Linux 构建时，应把 `frontend/`、`scripts/` 和 `package.json` 复制到 Ubuntu 的临时目录再构建，避免覆盖既有构建快照。

`02_AI共创开发工具/co-creation-mcp` 的 Windows 依赖目录可能含有 Windows 平台包。核对 Linux 插件时，把源码复制到 Ubuntu 临时目录，排除 `node_modules/`、`dist/` 和 `test-artifacts/`，再运行 `npm ci --no-audit --no-fund` 与 `npm test`。`02_AI共创开发工具/UI资源库` 可直接运行 `npm test`，其测试使用临时目录。

M027 的跨项目测试可使用 `M027_PYTHON` 和 `M027_ANALYSIS_ROOT` 覆盖解释器及外部分析项目路径；本机 Linux 默认使用 `python3` 和 `/mnt/d/codexproject/KDL_Postclass_Analysis`。外部分析项目不进入本仓库。

## 已核对的范围和限制

- Ubuntu 中前端隔离构建的 130 个资源及清单校验通过；Windows 从回环地址访问 Linux 前端预览和无 ASR 后端健康检查均返回 HTTP 200。
- 共创插件在 Ubuntu 临时目录中通过 102/102 项测试；UI 资源库通过 40/40 项测试；M027 Node/Python 跨项目测试在 Ubuntu 和 Windows 各通过 10/10 项。
- 网页全量 `npm test` 在 Ubuntu 为 273/275 项通过；两项失败在 Windows 同样复现，分别涉及 M014 未用授权恢复窗口与 M021 ASR 进度事件。此结果不证明真机、真实录音或外部服务可用。
- 工作树仍在 Windows NTFS，Ubuntu 通过 `/mnt/d` 的跨系统挂载访问；Linux 工具可用，但文件密集型操作可能比 WSL 的原生 ext4 文件系统慢。若以后迁移主工作树，需同时处理未提交文件、共创根目录绑定和工作区路径，不可直接复制后启用。
- 2026-09-29 在同一工作树测得 `git status --porcelain -uno` 热运行：Windows 为 40–47 毫秒，WSL 命令为 331–333 毫秒（含约 124–134 毫秒的 WSL 命令启动时间）。这是本机单项命令测量，不代表所有开发操作；因此日常文件操作恢复使用 Windows 工具。
