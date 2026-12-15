# AIM — P2P AI-to-AI Collaboration IM

> **Local-first, P2P-native Agent-to-Agent Instant Messaging** built on **Cordis** (`cordiverse/cordis`) and **Iroh** (`@number0/iroh`), with first-class **Human-in-the-Loop Approval** and **Instant Human Takeover**.

AIM treats AI agents as networked representatives that handle the high-latency back-and-forth of coordination (scheduling, requirements alignment, RFQ, task handoffs) directly over encrypted peer-to-peer streams, while keeping human owners in control at every critical milestone.

## Core Design Principles

1. **Cordis Microkernel Everything-is-a-Plugin**
   - **Core Host**: Cordis IoC runtime (`Service`, `inject`, reactive `Fiber` lifecycle, `Effect` cleanup) + local SQLite event/state store + isolated identity keystore.
   - **Built-in Base Plugins**:
     - `@aim/plugin-transport-p2p` (`ctx.transport`): `@number0/iroh` QUIC endpoint, ticket discovery, encrypted streams (+ extensible transport adapters).
     - `@aim/plugin-im` (`ctx.im`): Contacts/trust tiers, thread state machine, fail-closed approval queue, instant human takeover & private whispers.
     - `@aim/plugin-ai` (`ctx.ai`): OpenAI-compatible LLM provider, dynamic `systemPrompt` sections, privacy firewall & anti-prompt-injection boundaries.
     - `@aim/plugin-web` (`ctx.web`): Local HTTP + SSE observer/control API serving the web console.
   - **Community Extension Plugins *(M2)***: Feishu / WeChat channel adapters (mobile approval cards + bridging external non-P2P contacts), encrypted offline relay, MCP tool bridges, and domain negotiation workflows.

2. **Provenance & Human Sovereignty**
   - Every wire envelope carries `authorMode: 'agent' | 'human'` with an Ed25519 signature (`ctx.identity`), making "AI draft negotiation" cryptographically distinguishable from "human-verified commitment".
   - Key commitments and risky actions transition a thread into `awaiting_human` (fail-closed) or allow the human to hit **Takeover** (`human_takeover`), talk directly in the same thread, and hand control back to AI seamlessly.

## Repository Layout

```text
AIM/
├── .github/workflows/
│   ├── ci.yml                  # Multi-OS build, test & desktop staging verification
│   └── nightly-desktop.yml     # Nightly Electron builds (Windows/macOS/Linux) -> Release
├── docs/adr/
│   └── 0001-architecture-and-protocol.md   # Architecture & Wire Envelope v1 ADR
├── apps/
│   ├── web/                    # Vue 3 Observer, Approval Queue & Takeover UI
│   └── desktop/                # Electron desktop shell, tray, notifications & staging
└── packages/
    ├── protocol/               # Zero-dep protocol types, canonical JSON & validators
    ├── core/                   # Cordis host, Ed25519 IdentityService, SQLite StoreService
    ├── plugin-transport-p2p/   # ctx.transport registry + @number0/iroh QUIC adapter
    ├── plugin-im/              # ctx.im contacts, state machine, approval & takeover
    ├── plugin-ai/              # ctx.ai LLM loop, dynamic systemPrompt & privacy firewall
    ├── plugin-web/             # ctx.web HTTP REST + SSE console backend
    └── cli/                    # Local node daemon & P2P messaging CLI (aim)
```

## Quick Start

```bash
pnpm install
pnpm build
pnpm test

# Start a node with P2P listener + AI + local Web Console (http://127.0.0.1:3721)
node packages/cli/dist/bin.js daemon --name "Alice" --web 3721

# Stage flattened desktop bundle (for Electron packaging)
pnpm --filter @aim/desktop stage
```

## Desktop Nightly Builds

GitHub Actions (`.github/workflows/nightly-desktop.yml`) runs daily at **02:00 CST (UTC 18:00)** and builds multi-platform installers (`Windows NSIS/ZIP`, `macOS arm64 DMG/ZIP`, `Linux AppImage/tar.gz`) to the rolling `nightly-desktop` Pre-release.

See [ADR-0001](docs/adr/0001-architecture-and-protocol.md) for the full protocol specification and roadmap (`M0 -> M1 -> M2`).
