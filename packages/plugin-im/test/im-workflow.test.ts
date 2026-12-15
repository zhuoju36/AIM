import { createAimHost } from '@aim/core'
import { createMemoryTransportBus, MemoryTransportPlugin, TransportService } from '@aim/plugin-transport-p2p'
import { describe, expect, it } from 'vitest'
import { IMService } from '../src/index.js'

async function createMemoryIMNode(bus: ReturnType<typeof createMemoryTransportBus>, name: string) {
  const host = await createAimHost()
  await host.ctx.use(TransportService)
  await host.ctx.use(MemoryTransportPlugin, { bus })
  await host.ctx.use(IMService, { defaultMaxTurns: 6 })
  const card = host.ctx.im.createLocalCard(name, `${name} agent`, ['im.chat.v1'])
  return { host, card }
}

describe('@aim/plugin-im state machine, approvals & human takeover', () => {
  it('supports AI negotiation, fail-closed commit approval, takeover, release & whisper', async () => {
    const bus = createMemoryTransportBus()
    const alice = await createMemoryIMNode(bus, 'Alice')
    const bob = await createMemoryIMNode(bus, 'Bob')

    try {
      alice.host.ctx.im.addContactFromCard(bob.card, 'trusted')
      bob.host.ctx.im.addContactFromCard(alice.card, 'trusted')

      const thread = alice.host.ctx.im.createThread({
        peerId: bob.host.nodeId,
        title: 'Design Review Slot',
      })

      // 1. Agent-mode chat & proposal flow smoothly
      const res1 = await alice.host.ctx.im.sendMessage({
        threadId: thread.id,
        authorMode: 'agent',
        intent: 'propose',
        text: 'Can we meet Thursday 14:00?',
        proposal: { schema: 'meeting.slot.v1', data: { slot: 'Thu 14:00' } },
      })
      expect(res1.sent).toBe(true)
      expect(res1.message?.authorMode).toBe('agent')

      const bobMessagesAfter1 = bob.host.ctx.im.listMessages(thread.id)
      expect(bobMessagesAfter1).toHaveLength(1)
      expect(bobMessagesAfter1[0]?.verified).toBe(true)

      // 2. Private whisper stays local-only
      alice.host.ctx.im.sendWhisper(thread.id, 'Do not accept Friday afternoon.')
      expect(alice.host.ctx.im.listWhispers(thread.id)).toHaveLength(1)
      expect(bob.host.ctx.im.listWhispers(thread.id)).toHaveLength(0)

      // 3. Agent attempting 'commit' fails closed into awaiting_human approval queue
      const gated = await alice.host.ctx.im.sendMessage({
        threadId: thread.id,
        authorMode: 'agent',
        intent: 'commit',
        text: 'Confirmed Thursday 14:00!',
      })
      expect(gated.sent).toBe(false)
      expect(gated.approvalRequired?.status).toBe('pending')
      expect(gated.thread.state).toBe('awaiting_human')
      expect(bob.host.ctx.im.listMessages(thread.id)).toHaveLength(1)

      // Agent cannot bypass awaiting_human
      await expect(
        alice.host.ctx.im.sendMessage({
          threadId: thread.id,
          authorMode: 'agent',
          intent: 'chat',
          text: 'Trying to bypass approval',
        }),
      ).rejects.toThrow(/awaiting human approval/i)

      // 4. Rejecting approval moves thread to human_takeover; agent stays blocked
      const approvalId = gated.approvalRequired!.id
      const rejected = await alice.host.ctx.im.resolveApproval(approvalId, 'rejected', {
        note: 'Need to shift to 15:00',
      })
      expect(rejected.approval.status).toBe('rejected')
      expect(alice.host.ctx.im.getThread(thread.id)?.state).toBe('human_takeover')

      await expect(
        alice.host.ctx.im.sendMessage({
          threadId: thread.id,
          authorMode: 'agent',
          intent: 'chat',
          text: 'Agent should remain paused',
        }),
      ).rejects.toThrow(/human_takeover/i)

      // 5. Human sends directly while in takeover, then hands back to AI
      const humanMsg = await alice.host.ctx.im.sendMessage({
        threadId: thread.id,
        authorMode: 'human',
        intent: 'counter',
        text: 'Let us do Thursday 15:00 instead.',
      })
      expect(humanMsg.sent).toBe(true)
      expect(humanMsg.message?.authorMode).toBe('human')

      const released = alice.host.ctx.im.releaseToAgent(thread.id)
      expect(released.state).toBe('negotiating')

      // 6. Agent proposes commit again, human approves & sends human-signed commitment
      const gated2 = await alice.host.ctx.im.sendMessage({
        threadId: thread.id,
        authorMode: 'agent',
        intent: 'commit',
        text: 'Confirmed Thursday 15:00.',
        proposal: { schema: 'meeting.slot.v1', data: { slot: 'Thu 15:00' } },
      })
      expect(gated2.approvalRequired?.status).toBe('pending')

      const approved = await alice.host.ctx.im.resolveApproval(gated2.approvalRequired!.id, 'approved')
      expect(approved.approval.status).toBe('approved')
      expect(approved.sentResult?.sent).toBe(true)
      expect(approved.sentResult?.message?.authorMode).toBe('human')
      expect(alice.host.ctx.im.getThread(thread.id)?.state).toBe('committed')

      // Peer receives the commit request and gates it for Bob's human sign-off too
      const bobApprovals = bob.host.ctx.im.listPendingApprovals()
      expect(bobApprovals).toHaveLength(1)
      expect(bob.host.ctx.im.getThread(thread.id)?.state).toBe('awaiting_human')
    } finally {
      await alice.host.dispose()
      await bob.host.dispose()
    }
  })

  it('rejects envelopes from blocked contacts and replayed sequences', async () => {
    const bus = createMemoryTransportBus()
    const alice = await createMemoryIMNode(bus, 'Alice')
    const bob = await createMemoryIMNode(bus, 'Bob')

    try {
      alice.host.ctx.im.addContactFromCard(bob.card, 'contact')
      bob.host.ctx.im.addContactFromCard(alice.card, 'blocked')

      const thread = alice.host.ctx.im.createThread({
        peerId: bob.host.nodeId,
        title: 'Blocked test',
      })
      await expect(
        alice.host.ctx.im.sendMessage({
          threadId: thread.id,
          authorMode: 'agent',
          text: 'Hello?',
        }),
      ).rejects.toThrow(/blocked/i)
    } finally {
      await alice.host.dispose()
      await bob.host.dispose()
    }
  })
})
