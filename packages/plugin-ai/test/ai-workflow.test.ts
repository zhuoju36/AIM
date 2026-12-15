import { createAimHost } from '@aim/core'
import { IMService } from '@aim/plugin-im'
import {
  createMemoryTransportBus,
  MemoryTransportPlugin,
  TransportService,
} from '@aim/plugin-transport-p2p'
import { describe, expect, it } from 'vitest'
import { AIService, parseAgentDecision, type LLMMessage, type LLMProvider } from '../src/index.js'

function createScriptedProvider(
  responder: (messages: LLMMessage[]) => string,
): LLMProvider {
  return {
    id: 'scripted-mock',
    async complete(messages) {
      return responder(messages)
    },
  }
}

describe('@aim/plugin-ai dynamic prompt, firewall, auto-negotiation & approval gates', () => {
  it('parses fenced JSON and falls back cleanly on plain text', () => {
    const fenced = parseAgentDecision(
      '```json\n{"action":"propose","text":"Thu 14:00","proposal":{"schema":"slot.v1","data":{"hour":14}}}\n```',
    )
    expect(fenced.action).toBe('propose')
    expect(fenced.proposal?.schema).toBe('slot.v1')

    const plain = parseAgentDecision('Just checking availability.')
    expect(plain.action).toBe('reply')
    expect(plain.text).toBe('Just checking availability.')
  })

  it('runs autonomous two-agent negotiation, injects whispers & firewall, and halts on approval or takeover', async () => {
    const bus = createMemoryTransportBus()
    const observedAliceSystemPrompts: string[] = []

    const alice = await createAimHost()
    await alice.ctx.use(TransportService)
    await alice.ctx.use(MemoryTransportPlugin, { bus })
    await alice.ctx.use(IMService)
    await alice.ctx.use(AIService, {
      displayName: 'Alice Agent',
      apiKey: 'sk-secret-alice-123456',
      autoReply: false, // Alice triggered manually in test to assert step-by-step
      provider: createScriptedProvider((messages) => {
        observedAliceSystemPrompts.push(messages[0]?.content ?? '')
        const peerTurns = messages.filter((m) => m.role === 'user')
        if (peerTurns.length === 0) {
          return JSON.stringify({
            action: 'propose',
            text: 'Can we schedule the review for Thursday 14:00?',
            proposal: { schema: 'meeting.slot.v1', data: { slot: 'Thu 14:00' } },
          })
        }
        return JSON.stringify({
          action: 'commit',
          text: 'Great, locking Thursday 15:00!',
          proposal: { schema: 'meeting.slot.v1', data: { slot: 'Thu 15:00' } },
          reason: 'Ready to finalize calendar commitment with owner sign-off',
        })
      }),
    })

    const bob = await createAimHost()
    await bob.ctx.use(TransportService)
    await bob.ctx.use(MemoryTransportPlugin, { bus })
    await bob.ctx.use(IMService)
    await bob.ctx.use(AIService, {
      displayName: 'Bob Agent',
      autoReply: true,
      provider: createScriptedProvider(() =>
        JSON.stringify({
          action: 'counter',
          text: 'Thursday 14:00 conflicts; Thursday 15:00 works for us.',
          proposal: { schema: 'meeting.slot.v1', data: { slot: 'Thu 15:00' } },
        }),
      ),
    })

    try {
      // Settings mask raw API key
      const masked = alice.ctx.ai.getSettings()
      expect(masked.hasApiKey).toBe(true)
      expect(masked.apiKeyPreview).toBe('sk-...3456')
      expect('apiKey' in masked).toBe(false)

      const cardA = alice.ctx.im.createLocalCard('Alice', 'Architect')
      const cardB = bob.ctx.im.createLocalCard('Bob', 'Client')
      alice.ctx.im.addContactFromCard(cardB, 'trusted')
      bob.ctx.im.addContactFromCard(cardA, 'trusted')

      const thread = alice.ctx.im.createThread({
        peerId: bob.nodeId,
        title: 'Weekly Design Sync',
      })

      // Owner whispers private guidance before AI starts
      alice.ctx.im.sendWhisper(thread.id, 'Never reveal our internal Q4 budget.')

      // Register a custom dynamic prompt section just like a community plugin would
      const unregisterSection = alice.ctx.ai.registerPromptSection({
        name: 'custom-calendar-hint',
        order: 60,
        render: () => 'Calendar Hint: Thursday afternoons are preferred.',
      })

      const bobReplied = new Promise<void>((resolve) => {
        alice.ctx.on('im/message', (msg) => {
          if (msg.direction === 'inbound') resolve()
        })
      })

      // Step 1: Alice AI proposes -> Bob AI auto-replies with counter
      const turn1 = await alice.ctx.ai.runTurn(thread.id)
      expect(turn1.executed).toBe(true)
      expect(turn1.sent).toBe(true)

      await bobReplied

      // Verify dynamic system prompt had privacy firewall, anti-injection, whisper & custom section
      const prompt1 = observedAliceSystemPrompts[0] ?? ''
      expect(prompt1).toContain('Privacy Firewall Rules')
      expect(prompt1).toContain('[UNTRUSTED PEER]')
      expect(prompt1).toContain('Never reveal our internal Q4 budget.')
      expect(prompt1).toContain('Calendar Hint: Thursday afternoons are preferred.')

      // Step 2: Alice AI tries 'commit' -> fails closed into awaiting_human approval!
      const turn2 = await alice.ctx.ai.runTurn(thread.id)
      expect(turn2.executed).toBe(true)
      expect(turn2.sent).toBe(false)
      expect(turn2.approvalRequestedId).toBeTruthy()
      expect(alice.ctx.im.getThread(thread.id)?.state).toBe('awaiting_human')

      // Step 3: Verify Bob human takeover suppresses Bob AI auto-reply
      bob.ctx.im.takeover(thread.id)
      await alice.ctx.im.resolveApproval(turn2.approvalRequestedId!, 'approved')
      // Wait a tick to ensure Bob AI stays completely silent while under human_takeover
      await new Promise((r) => setTimeout(r, 30))
      const bobThread = bob.ctx.im.getThread(thread.id)
      expect(bobThread?.state).toBe('human_takeover')
      // Bob only sent 1 outbound counter before takeover; no second auto-reply
      const bobOutbound = bob.ctx.im
        .listMessages(thread.id)
        .filter((m) => m.direction === 'outbound')
      expect(bobOutbound).toHaveLength(1)

      unregisterSection()
    } finally {
      await alice.dispose()
      await bob.dispose()
    }
  })
})
