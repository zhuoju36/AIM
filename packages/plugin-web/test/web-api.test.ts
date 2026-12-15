import { createAimHost } from '@aim/core'
import { AIService, type LLMProvider } from '@aim/plugin-ai'
import { IMService } from '@aim/plugin-im'
import {
  createMemoryTransportBus,
  MemoryTransportPlugin,
  TransportService,
} from '@aim/plugin-transport-p2p'
import { describe, expect, it } from 'vitest'
import { WebConsoleService } from '../src/index.js'

const mockProvider: LLMProvider = {
  id: 'web-test-mock',
  async complete() {
    return JSON.stringify({
      action: 'commit',
      text: 'Ready to lock Thursday 16:00!',
      reason: 'Need owner approval before commitment',
    })
  },
}

describe('@aim/plugin-web REST & SSE console API', () => {
  it('handles contacts, threads, AI step -> pending approval -> resolve, takeover & settings', async () => {
    const bus = createMemoryTransportBus()

    const peer = await createAimHost()
    await peer.ctx.use(TransportService)
    await peer.ctx.use(MemoryTransportPlugin, { bus })
    await peer.ctx.use(IMService)
    const peerCard = peer.ctx.im.createLocalCard('Supplier AI', 'B2B partner')

    const local = await createAimHost()
    await local.ctx.use(TransportService)
    await local.ctx.use(MemoryTransportPlugin, { bus })
    await local.ctx.use(IMService)
    await local.ctx.use(AIService, { autoReply: false, provider: mockProvider })
    await local.ctx.use(WebConsoleService, { port: 0, displayName: 'Owner Node' })

    try {
      const base = local.ctx.web.url

      // 1. Query node info
      const nodeRes = await fetch(`${base}/api/node`)
      expect(nodeRes.status).toBe(200)
      const nodeInfo = (await nodeRes.json()) as { nodeId: string; aiMounted: boolean }
      expect(nodeInfo.nodeId).toBe(local.nodeId)
      expect(nodeInfo.aiMounted).toBe(true)

      // 2. Add contact via AgentCard
      const addContactRes = await fetch(`${base}/api/contacts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ card: peerCard, trustTier: 'trusted' }),
      })
      expect(addContactRes.status).toBe(200)

      // 3. Create thread & run AI step (which gates 'commit' into pending approval!)
      const createThreadRes = await fetch(`${base}/api/threads`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ peerId: peer.nodeId, title: 'Contract Sync' }),
      })
      const thread = (await createThreadRes.json()) as { id: string }

      const aiStepRes = await fetch(`${base}/api/threads/${thread.id}/ai-step`, { method: 'POST' })
      const stepOutcome = (await aiStepRes.json()) as { approvalRequestedId?: string }
      expect(stepOutcome.approvalRequestedId).toBeTruthy()

      const approvalsRes = await fetch(`${base}/api/approvals`)
      const approvals = (await approvalsRes.json()) as Array<{ id: string }>
      expect(approvals).toHaveLength(1)

      // 4. Approve via API (transmits human-signed commit over transport!)
      const resolveRes = await fetch(`${base}/api/approvals/${approvals[0]!.id}/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision: 'approved' }),
      })
      expect(resolveRes.status).toBe(200)
      expect(peer.ctx.im.listMessages(thread.id)).toHaveLength(1)
      expect(peer.ctx.im.listMessages(thread.id)[0]?.authorMode).toBe('human')

      // 5. Update AI settings safely
      const putAiRes = await fetch(`${base}/api/ai/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: 'sk-web-secret-9988', temperature: 0.4 }),
      })
      const updatedAi = (await putAiRes.json()) as { apiKeyPreview?: string; temperature: number }
      expect(updatedAi.apiKeyPreview).toBe('sk-...9988')
      expect(updatedAi.temperature).toBe(0.4)
    } finally {
      await local.dispose()
      await peer.dispose()
    }
  })
})
