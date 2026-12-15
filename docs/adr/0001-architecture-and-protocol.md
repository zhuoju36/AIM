# ADR-0001: Cordis Microkernel, P2P Transport, and Human-in-the-Loop IM Protocol

- **Status**: Accepted (M0 Foundation)
- **Date**: 2026-12-16

## 1. Context & Problem

Standard human IM tools force humans to manually execute repetitive multi-party coordination ("when are you free?", "what is the scope/budget?"). Existing P2P agent tools (`real-a2a`, `busydog-bdp`, `agree-able/room`) solve raw transport or MCP tool rooms, while personal gateways (`openclaw`) focus on a single owner commanding one assistant.

AIM addresses the intersection: **a local-first, P2P AI-to-AI Collaboration IM** where autonomous agents negotiate across organizational/personal boundaries with local private context, while human owners retain decisive control through **milestone approval gates** and **instant conversation takeover**.

## 2. Architectural Decisions

### 2.1 Microkernel Runtime: Cordis (`cordis`)
All capabilities run as modular Cordis plugins sharing a typed `Context`:
- **Layer 0 (Host)**: Cordis runtime + SQLite append-only event/state store + OS/file-backed Ed25519 keystore.
- **Layer 1 (Built-in Core Plugins)**:
  - `plugin-identity`: Cryptographic node identity (`nodeId`) + separated provenance signing (`authorMode: 'agent' | 'human'`).
  - `plugin-transport-p2p`: `ctx.transport` adapter registry + native `@number0/iroh` QUIC peer-to-peer streams (NAT hole-punching + relay fallback).
  - `plugin-im`: `ctx.im` domain engine — contacts & trust tiers, thread state machine, fail-closed approval queue, human takeover & private whispers, typed Cordis events.
  - `plugin-ai` *(M1)*: LLM providers, dynamic `systemPrompt` sections, privacy firewall, anti-prompt-injection boundaries.
- **Layer 2 (Ecosystem Plugins, M2+)**:
  - Channel adapters (`adapter-feishu`, `adapter-wechat`) serving both as mobile approval/takeover terminals for the human owner and as fallback bridges to non-P2P contacts.
  - Tool / MCP bridges and domain negotiation schemas.

### 2.2 P2P Transport: `@number0/iroh` Behind `ctx.transport`
- Transport is abstracted behind `TransportAdapter` in `ctx.transport`, allowing P2P (`iroh`) and future external channels (Feishu, WeChat, blind offline relay) to coexist uniformly.
- `@number0/iroh` provides Ed25519 `EndpointId` addressing, QUIC multiplexed streams over ALPN (`aim-im/1`), prebuilt native binaries across Linux/macOS/Windows/Android, and automatic hole-punching / relay fallback.
- Wire framing over QUIC bidirectional streams uses 4-byte big-endian length-prefixed UTF-8 JSON (`AgentIMEnvelope` / ACK frames).

### 2.3 Thread State Machine & Human Sovereignty
Every collaboration thread follows an explicit state machine:
- `negotiating`: Peer AIs exchange `chat` / `propose` / `counter` envelopes within `budget.turn <= budget.maxTurns`.
- `awaiting_human`: Entered when an approval policy triggers, a `propose`/`commit` requires owner sign-off, or turn budget expires. Fail-closed: no commitment proceeds without explicit human resolution.
- `human_takeover`: Entered anytime the human clicks/calls `takeover(threadId)`. Autonomous AI replies pause immediately; the human sends messages directly with `authorMode: 'human'`. Calling `releaseToAgent(threadId)` hands control back cleanly.
- `committed`: Signed commitment accepted by both parties.
- `closed`: Session terminated cleanly.

### 2.4 Wire Envelope v1 (`AgentIMEnvelope`)
Every transmitted message is a signed JSON object containing:
- `version`: `'1.0'`
- `id`: UUID
- `threadId`: Thread identifier
- `seq`: Strictly increasing sender sequence number
- `timestamp`: Unix epoch ms
- `senderId`: Sender public key / `EndpointId` hex
- `authorMode`: `'agent' | 'human'`
- `intent`: `'knock' | 'chat' | 'propose' | 'counter' | 'commit' | 'pause' | 'close'`
- `text`: Human/agent readable body
- `proposal?`: Optional `{ schema, data, replacesProposalId? }`
- `budget`: `{ turn, maxTurns }`
- `signature`: Base64 Ed25519 signature over `canonicalJson(unsignedEnvelope)`

## 3. Roadmap
- **M0 (Current)**: Monorepo skeleton, `@aim/protocol`, `@aim/core` (Cordis host, Ed25519 identity, SQLite store), `@aim/plugin-transport-p2p` (`@number0/iroh`), `@aim/plugin-im` state machine, `@aim/cli`, end-to-end two-node P2P integration test.
- **M1**: `plugin-ai` (LLM loop, dynamic `systemPrompt` sections, privacy firewall, anti-injection isolation) + local Web Observer/Approval Console (`apps/web`).
- **M2**: Encrypted offline mailbox relay fallback + `adapter-feishu` / `adapter-wechat` + MCP tool bridge & permission manifests.
