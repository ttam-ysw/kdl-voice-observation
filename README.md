# KDL Real-Time Voice & Classroom Observation Platform (KDL 实时语音观察与分析平台)

> **Part of the KDL (Know-Do-Love) Sports Education & AI Observation Ecosystem**
> - Real-Time Voice & Classroom Observation Platform: [`kdl-voice-observation`](https://github.com/ttam-ysw/kdl-voice-observation) *(this repository)*
> - Sports Behavior Analysis Workbench: [`kdl-sports-behavior-analysis`](https://github.com/ttam-ysw/kdl-sports-behavior-analysis)
> - 3D Community Motion Party Arena: [`kdl-motion-party-arena`](https://github.com/ttam-ysw/kdl-motion-party-arena)

An open-source, offline-first **mobile & desktop classroom voice observation, continuous interview transcription, speaker voiceprint identification, TGMD-3 gross motor assessment, and physical fitness check-in platform** built for physical education (PE) researchers and teachers. Built with **Nuxt / Vue 3 / TypeScript / Pinia, Nitro + Node.js/TypeScript backend services, IndexedDB, and SQLite WAL**.

---

## Key Highlights

- **Real-Time Voice Classroom Observation (`01_KDL语音观察网页/app/`)**:
  - **Mobile-First Offline-First Capture**: Records raw audio locally to IndexedDB before syncing, preserves original audio + first-pass transcript provenance independently from derived edits/analyses, and supports seamless offline-to-online recovery.
  - **Multi-Provider ASR & Continuous Interview Streaming**: Integrates streaming WebSocket PCM capture, live partial/final captions, pause/resume continuity, speaker-turn grouping, quick speaker confirmation, and multi-provider ASR adapters (iFlytek, Doubao, Aliyun) behind a unified backend contract.
  - **Speaker Voiceprint Enrollment & 1:N Identification**: Supports per-utterance playback snippet selection, voice duration gating, delayed voiceprint verification, and team profile management with strict backend-only secret isolation.
- **TGMD-3 Gross Motor Assessment Module**:
  - Full mobile dual-trial scoring grid across all 13 locomotor & ball-skill items, multi-teacher real-time collaborative assignment/handoff, norm-referenced standard score & developmental quotient calculation, and A4 PDF / PNG / Excel report export.
- **Physical Fitness Check-In & Voice Entry (`01_KDL语音观察网页/体测登记/`)**:
  - Standalone mobile module for attendance & fitness testing (1000m run, standing long jump, 50m sprint, 50×4 shuttle run) supporting hold-to-speak voice input, scroll-wheel picker, and manual editing with full audit history.
- **Reliability & Safe Operations Engineering**:
  - Write-lease & quiesce gating, WAL-consistent backup & isolated directory restore verification, idempotent receipt-tracked mutations, and an extensive automated test suite (Node unit/integration + real-browser Playwright/WebKit E2E journeys).
- **AI Co-Creation Tooling (`02_AI共创开发工具/`)**:
  - Includes a custom MCP server (`co-creation-mcp`) and traceability workflow tooling used to coordinate multi-step design, verification, and release governance.

---

## Architecture Overview

```text
├── 01_KDL语音观察网页/
│   ├── app/                  # Core Nuxt/Vue/TS frontend, Nitro API, Node workers & tests
│   ├── schemas/              # JSON Schemas for observation ledgers, audio indexes & fusion
│   ├── deployment/           # Sanitized server & proxy deployment templates
│   ├── 体测登记/              # Physical fitness check-in & voice entry module
│   ├── design/               # UI prototypes & motion specs
│   └── docs/                 # Technical design, architecture & verification reports
├── 02_AI共创开发工具/
│   └── co-creation-mcp/      # Custom MCP workflow & traceability tooling
├── KDL语音观察网页-项目目标与实施计划.md
└── 项目当前状态.md
```

---

## Quick Start

### Prerequisites
- Node.js (see `01_KDL语音观察网页/app/.node-version`)

### Install, Check & Preview Offline

```bash
cd "01_KDL语音观察网页/app"
npm ci

# Strict TypeScript, Nuxt build & contract checks
npm run check:frontend-stack -- --require-pilot

# Offline local preview (uses synthetic accounts/audio, zero external cloud API calls)
npm run preview:nuxt:offline

# Standalone local interview experience (http://127.0.0.1:4295/)
npm run preview:interview
```

### Run Automated Tests

```bash
cd "01_KDL语音观察网页/app"
npm run test:nuxt:browser
npm run test:nuxt:workspace
npm run test:interview
```

---

## 中文说明（原项目简介）

本项目是 **KDL 实时语音观察分析平台（含实时课堂观察、连续访谈与声纹识别、TGMD-3 大肌肉动作测评、体测语音登记与 AI 共创工具链）**，技术栈为 **Nuxt / Vue 3 / TypeScript / Pinia + Nitro + Node.js/TS + IndexedDB / SQLite WAL**。

- **课堂语音实时观察**：逐条录音与转写后支持对象匹配、指标复核、课堂提醒与证据回溯；原始音频、首次转写与派生修订严格分离，支持断网本地保全与重连同步。
- **连续访谈与声纹识别**：支持 PCM 持续采集与 WebSocket 实时字幕、同人连续发言合框、逐句回听选样与声纹登记/识别。
- **TGMD-3 动作发展测评**：内置 13 项动作双次评分、多人在线协作分配与交接、常模换算及个人/班级雷达 A4 报告与 Excel/PNG 导出。
- **体测语音登记（`01_KDL语音观察网页/体测登记/`）**：支持 1000 米、立定跳远、50 米、50×4 折返跑的语音/滚轮/手动三模录入与多端同步。
- **脱敏说明**：本公开仓库为脱敏源码版本，所有生产密钥（`.env` / 供应商 Key）、服务器真实 IP、真实学生名单、运行期 SQLite 数据库及真实课堂原音均已彻底剥离，离线预览与回归测试均仅使用虚构样例与合成音频。

更多详细文档与迭代记录见 [项目当前状态.md](项目当前状态.md) 与 [KDL语音观察网页-项目目标与实施计划.md](KDL语音观察网页-项目目标与实施计划.md)。
