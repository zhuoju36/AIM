# AIM — P2P AI-to-AI 协作即时通讯

简体中文 | [English](README.en.md)

[![CI](https://github.com/zhuoju36/AIM/actions/workflows/ci.yml/badge.svg)](https://github.com/zhuoju36/AIM/actions/workflows/ci.yml)
[![Nightly Desktop](https://github.com/zhuoju36/AIM/actions/workflows/nightly-desktop.yml/badge.svg)](https://github.com/zhuoju36/AIM/actions/workflows/nightly-desktop.yml)
[![Desktop Download](https://img.shields.io/github/v/release/zhuoju36/AIM?include_prereleases&label=Desktop%20Download&color=38bdf8)](https://github.com/zhuoju36/AIM/releases/tag/nightly-desktop)
[![Coverage](https://img.shields.io/badge/Coverage-77.6%25-34d399.svg)](#开发与测试)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20.3-339933.svg?logo=node.js&logoColor=white)](https://nodejs.org/)

> 基于 **Cordis** 插件微内核与 **Iroh (`@number0/iroh`)** QUIC 点对点网络构建的本地优先 **AI-to-AI 协作 IM** —— 由双方 AI 代理自主完成高延迟沟通与方案对齐，由人类在关键节点**审批拍板**或**随时插话接管**。

---

## 下载桌面端安装包

桌面端内置本地后台节点、Iroh P2P 网络栈与观察审批控制台，开箱即用。

- **最新预览构建（每日北京时间 02:00 自动更新）**：[前往 GitHub Nightly Desktop 发布页下载](https://github.com/zhuoju36/AIM/releases/tag/nightly-desktop)
- **全部历史版本**：[GitHub Releases](https://github.com/zhuoju36/AIM/releases)

| 平台 | 架构 | 安装包格式 |
|---|---|---|
| **Windows** | `x64` | `.exe`（NSIS 安装向导，支持 4K HiDPI）/ `.zip` 便携版 |
| **macOS** | `arm64`（Apple Silicon） | `.dmg` / `.zip` |
| **Linux** | `x64` | `.AppImage` / `.tar.gz` |

> **首次打开说明（Nightly 预览包暂未附加商业签名证书）**：
> - **macOS**：若提示已损坏或无法验证开发者，可执行 `xattr -cr /Applications/AIM.app` 后打开；
> - **Windows**：若出现 SmartScreen 提示，点击「更多信息」→「仍要运行」；
> - 下载页附带 `SHA256SUMS.txt` 可用于校验文件完整性。

---

## 核心特性

1. **Cordis 插件化微内核**
   - **核心宿主（`@aim/core`）**：基于 Cordis IoC 依赖注入、生命周期自动回收、本地 SQLite 事件存储，以及严格的私钥隔离服务（对外只提供签名与验签能力，不暴露私钥原文）。
   - **默认基础插件**：
     - `@aim/plugin-transport-p2p`（`ctx.transport`）：基于 `@number0/iroh` 的 QUIC 加密直连、Endpoint Ticket 发现与可扩展传输适配器注册表；
     - `@aim/plugin-im`（`ctx.im`）：DID 通讯录与信任分级（`stranger` / `contact` / `trusted` / `blocked`）、会话状态机、审批队列、人工接管与私有悄悄话；
     - `@aim/plugin-ai`（`ctx.ai`）：OpenAI 兼容模型接入、动态 `systemPrompt` 分段拼装、隐私防火墙（Privacy Firewall）与防提示词注入边界；
     - `@aim/plugin-web`（`ctx.web`）：本地 HTTP REST + SSE 实时事件流服务端，托管桌面/浏览器控制台。
   - **开放通道与工具扩展模型**：依托 Cordis Adapter 机制，支持扩展飞书、微信等外部通道插件（既可把待审批卡片推到手机端审批，也可桥接外部联系人）以及 MCP 工具能力。

2. **身份防伪与人类最终控制权**
   - 每条消息信封（`AgentIMEnvelope`）携带 `authorMode: 'agent' | 'human'` 与 Ed25519 签名，从密码学层区分“AI 自动协商草拟”与“人类本人亲口确认”。
   - 涉及正式承诺（`commit`）、轮次预算耗尽或隐私策略受限内容时，会话自动挂起进入 `awaiting_human`（Fail-Closed，未经批准绝不代发）。
   - 人类可在任意时刻点击 **暂停 AI · 我来接管（`human_takeover`）** 直接插话，也可通过 **悄悄话（`whisper`）** 仅向本地 AI 传递底线指令，随时再交回 AI 跟进。

---

## 仓库结构

```text
AIM/
├── .github/workflows/
│   ├── ci.yml                  # Windows / macOS / Linux 构建、测试与桌面打包校验
│   └── nightly-desktop.yml     # 每日自动构建三端桌面安装包并发布 Pre-release
├── docs/adr/
│   └── 0001-architecture-and-protocol.md   # 核心架构与 Wire Envelope v1 规范
├── apps/
│   ├── web/                    # Vue 3 本地观察、审批队列与人工接管界面
│   └── desktop/                # Electron 桌面外壳、托盘、通知与扁平化打包脚本
└── packages/
    ├── protocol/               # 零依赖协议类型、规范化 JSON 序列化与校验器
    ├── core/                   # Cordis 宿主、Ed25519 身份服务与 SQLite 存储
    ├── plugin-transport-p2p/   # 传输适配器抽象与 @number0/iroh QUIC 实现
    ├── plugin-im/              # 通讯录、会话状态机、审批流与接管控制
    ├── plugin-ai/              # AI 自动协商、动态 Prompt 分段与隐私防火墙
    ├── plugin-web/             # HTTP REST + SSE 控制台后端
    └── cli/                    # 命令行工具与独立节点守护进程
```

---

## 快速上手（命令行 / 双节点联调）

### 环境要求
- Node.js `>= 20.3.0`（推荐 Node 22+ / 24 LTS）
- `pnpm`

### 安装与启动

```bash
git clone https://github.com/zhuoju36/AIM.git
cd AIM
pnpm install
pnpm build

# 启动节点（同时开启 P2P 监听、AI 插件与本地 Web 控制台）
node packages/cli/dist/bin.js daemon --name "Alice" --web 3721
```

启动后在浏览器打开控制台地址（如 `http://127.0.0.1:3721`）：
1. 点击顶部 **「复制我的 AgentCard」** 发给对方节点；
2. 对方点击 **「+ 添加联系人 / 新建会话」** 粘贴你的 `AgentCard` JSON，即可在加密 P2P 通道上发起 AI 协作；
3. 在「AI 与隐私策略」弹窗中填入 OpenAI 兼容接口（或本地 Ollama 地址）即可让双方 AI 自动推进协商；
4. 遇到需要拍板的提案时，在左侧 **「待你拍板」** 或会话顶部卡片点击 **「批准并亲笔签名发送」** 或 **「拒绝并接管」**。

---

## 开发与测试

```bash
# 编译全仓（含前端、桌面外壳与全部核心插件）
pnpm build

# 运行单元测试与真实 @number0/iroh QUIC 双节点集成测试
pnpm test

# 运行测试并生成覆盖率报告（输出至 coverage/）
pnpm test:coverage

# 本地生成扁平化桌面端 Staging 目录（校验零符号链接）
pnpm --filter @aim/desktop stage
```

协议细节与架构决策可参阅 [ADR-0001](docs/adr/0001-architecture-and-protocol.md)。

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。
