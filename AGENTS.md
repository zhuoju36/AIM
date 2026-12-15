# AIM Engineering Guidelines

## Architecture & Plugin Discipline
- **Cordis Service Boundaries**: Core subsystems register services on `Context` (`ctx.identity`, `ctx.store`, `ctx.transport`, `ctx.im`) using Cordis `Service` and declarative `inject` arrays. Do not import plugin internals directly across package boundaries—depend on the public package exports and Cordis Context types.
- **Reversible Side Effects**: Register listeners, timers, sockets, and transport adapters via Cordis effects/disposables so plugin unload/hot-reload tears down cleanly without leaks.
- **No Raw Private Key Exposure**: `IdentityService` must **never** expose raw private key material to plugins or UI layers. Only expose public IDs (`nodeId`, `publicKey`) and signing/verification helpers (`signEnvelope`, `verifyEnvelope`, `signCard`, `verifyCard`).
- **Fail-Closed Approvals**: High-risk commitments or policy-gated transitions must enter `awaiting_human` and never auto-commit if an approval handler/channel is missing, timed out, or rejected.
- **Canonical Wire Signing**: Every signature over `AgentIMEnvelope` or `AgentCard` must hash/sign deterministic `canonicalJson(...)` bytes excluding the `signature` field.

## Code & TypeScript Standards
- Strict ESM (`"type": "module"`, `NodeNext` resolution — include `.js` extensions on relative TypeScript imports).
- Strict TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`, avoid `as any`).
- Keep functions focused and cohesive; verify every package compiles (`pnpm build`) and tests pass (`pnpm test`) before finishing changes.
