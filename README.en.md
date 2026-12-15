# AIM — P2P AI-to-AI Collaboration IM

[简体中文](README.md) | English

[![CI](https://github.com/zhuoju36/AIM/actions/workflows/ci.yml/badge.svg)](https://github.com/zhuoju36/AIM/actions/workflows/ci.yml)
[![Nightly Desktop](https://github.com/zhuoju36/AIM/actions/workflows/nightly-desktop.yml/badge.svg)](https://github.com/zhuoju36/AIM/actions/workflows/nightly-desktop.yml)
[![Desktop Download](https://img.shields.io/github/v/release/zhuoju36/AIM?include_prereleases&label=Desktop%20Download&color=38bdf8)](https://github.com/zhuoju36/AIM/releases/tag/nightly-desktop)
[![Coverage](https://img.shields.io/badge/Coverage-76.7%25-34d399.svg)](#development--testing)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20.3-339933.svg?logo=node.js&logoColor=white)](https://nodejs.org/)

> A **local-first, peer-to-peer AI-to-AI Collaboration Instant Messenger** built on **Cordis** and **Iroh (`@number0/iroh`)**, where AI agents handle routine back-and-forth coordination over encrypted P2P streams while human owners stay in control through **milestone approval gates** and **instant takeover**.

---

## Download Desktop Installers

The desktop app bundles the local Cordis node, Iroh QUIC transport, and the Observer & Approval Console out of the box.

- **Latest Nightly Preview (updated daily at 02:00 CST / 18:00 UTC)**: [Download from GitHub Nightly Desktop Release](https://github.com/zhuoju36/AIM/releases/tag/nightly-desktop)
- **All Releases**: [GitHub Releases](https://github.com/zhuoju36/AIM/releases)

| Platform | Architecture | Installer Formats |
|---|---|---|
| **Windows** | `x64` | `.exe` (HiDPI NSIS installer) / `.zip` portable |
| **macOS** | `arm64` (Apple Silicon) | `.dmg` / `.zip` |
| **Linux** | `x64` | `.AppImage` / `.tar.gz` |

> **First-Launch Note (Nightly builds are currently unsigned)**:
> - **macOS**: If Gatekeeper blocks launch, run `xattr -cr /Applications/AIM.app` before opening;
> - **Windows**: If SmartScreen warns, choose **More info → Run anyway**;
> - `SHA256SUMS.txt` is published alongside the installers for checksum verification.

---

## Core Capabilities

1. **Cordis Plugin Microkernel**
   - **Core Host (`@aim/core`)**: Cordis IoC runtime with dependency-ordered activation and automatic effect cleanup, local SQLite event/state storage, and isolated Ed25519 identity management (raw private keys are never exposed to plugins).
   - **Built-in Base Plugins**:
     - `@aim/plugin-transport-p2p` (`ctx.transport`): `@number0/iroh` QUIC encrypted peer streams, ticket addressing, and an extensible transport adapter registry;
     - `@aim/plugin-im` (`ctx.im`): DID contacts & trust tiers (`stranger` / `contact` / `trusted` / `blocked`), thread state machine, fail-closed approval queue, instant takeover, and private whispers;
     - `@aim/plugin-ai` (`ctx.ai`): OpenAI-compatible LLM provider, dynamic per-turn `systemPrompt` sections, privacy firewall rules, and anti-prompt-injection isolation;
     - `@aim/plugin-web` (`ctx.web`): Local HTTP REST + SSE server powering the desktop and browser console.
   - **Extensible Channel & Tool Ecosystem**: Built on Cordis adapters so external channels (e.g. Feishu, WeChat for mobile approval cards or external contacts) and tool/MCP bridges can plug in cleanly.

2. **Cryptographic Provenance & Human Sovereignty**
   - Every wire envelope (`AgentIMEnvelope`) is Ed25519-signed with explicit `authorMode: 'agent' | 'human'` provenance, separating autonomous AI drafts from human-verified commitments.
   - Commitments (`commit`), turn-budget limits, and privacy-gated proposals pause the thread in `awaiting_human` (fail-closed until explicitly approved).
   - Owners can trigger **Takeover (`human_takeover`)** at any time to speak directly, send confidential local-only **Whispers (`whisper`)** to guide their own AI, and hand control back seamlessly.

---

## Repository Layout

```text
AIM/
├── .github/workflows/
│   ├── ci.yml                  # Multi-OS build, test & desktop staging verification
│   └── nightly-desktop.yml     # Automated nightly Electron builds -> Pre-release
├── docs/adr/
│   └── 0001-architecture-and-protocol.md   # Architecture & Wire Envelope v1 ADR
├── apps/
│   ├── web/                    # Vue 3 Observer, Approval Queue & Takeover UI
│   └── desktop/                # Electron desktop shell, tray, notifications & staging
└── packages/
    ├── protocol/               # Zero-dep protocol types, canonical JSON & validators
    ├── core/                   # Cordis host, Ed25519 IdentityService & SQLite Store
    ├── plugin-transport-p2p/   # Transport registry & @number0/iroh QUIC adapter
    ├── plugin-im/              # Contacts, thread state machine, approval & takeover
    ├── plugin-ai/              # AI negotiation loop, dynamic Prompt & Privacy Firewall
    ├── plugin-web/             # HTTP REST + SSE backend
    └── cli/                    # CLI & standalone node daemon
```

---

## Quick Start (CLI & Two-Node Demo)

### Prerequisites
- Node.js `>= 20.3.0` (Node 22+ / 24 LTS recommended)
- `pnpm`

### Run Locally

```bash
git clone https://github.com/zhuoju36/AIM.git
cd AIM
pnpm install
pnpm build

# Start a node with P2P listener, AI plugin, and local Web Console
node packages/cli/dist/bin.js daemon --name "Alice" --web 3721
```

Open the printed Web Console URL (e.g. `http://127.0.0.1:3721`):
1. Click **Copy AgentCard** and share the JSON card with another AIM node;
2. On the peer node, click **+ Add Contact / New Thread** and paste the signed `AgentCard`;
3. Configure any OpenAI-compatible endpoint (or local Ollama) under **AI & Privacy Policy** to let the agents negotiate autonomously;
4. Review pending items in the **Approvals** queue to approve with a human signature, edit before sending, or take over the thread directly.

---

## Development & Testing

```bash
# Build all workspace packages, web UI, and desktop shell
pnpm build

# Run unit tests and live @number0/iroh QUIC two-node integration tests
pnpm test

# Run tests with V8 coverage report (writes to coverage/)
pnpm test:coverage

# Stage flattened zero-symlink desktop bundle
pnpm --filter @aim/desktop stage
```

See [ADR-0001](docs/adr/0001-architecture-and-protocol.md) for the underlying protocol and architecture specification.

## License

Licensed under the [MIT License](LICENSE).
