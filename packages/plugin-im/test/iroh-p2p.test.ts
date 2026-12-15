import { createAimHost } from '@aim/core'
import { IrohTransportPlugin, TransportService } from '@aim/plugin-transport-p2p'
import { describe, expect, it } from 'vitest'
import { IMService } from '../src/index.js'

describe('@aim/plugin-transport-p2p over real @number0/iroh QUIC', () => {
  it('exchanges verified signed AgentIMEnvelopes bidirectionally between two live iroh nodes', async () => {
    const nodeA = await createAimHost()
    await nodeA.ctx.use(TransportService)
    await nodeA.ctx.use(IrohTransportPlugin, {
      transportSeedHandle: nodeA.transportSeedHandle,
      preset: 'minimal',
    })
    await nodeA.ctx.use(IMService)

    const nodeB = await createAimHost()
    await nodeB.ctx.use(TransportService)
    await nodeB.ctx.use(IrohTransportPlugin, {
      transportSeedHandle: nodeB.transportSeedHandle,
      preset: 'minimal',
    })
    await nodeB.ctx.use(IMService)

    try {
      const cardA = nodeA.ctx.im.createLocalCard('Node A', 'Client peer')
      const cardB = nodeB.ctx.im.createLocalCard('Node B', 'Server peer')
      expect(cardA.endpointTicket).toBeTruthy()
      expect(cardB.endpointTicket).toBeTruthy()

      nodeA.ctx.im.addContactFromCard(cardB, 'trusted')
      nodeB.ctx.im.addContactFromCard(cardA, 'trusted')

      const thread = nodeA.ctx.im.createThread({
        peerId: nodeB.nodeId,
        title: 'Real QUIC P2P Handshake',
      })

      const inboundOnB = new Promise<string>((resolve) => {
        nodeB.ctx.on('im/message', (msg) => {
          if (msg.direction === 'inbound') {
            resolve(msg.text)
          }
        })
      })

      const sendA = await nodeA.ctx.im.sendMessage({
        threadId: thread.id,
        authorMode: 'agent',
        intent: 'propose',
        text: 'Hello over real @number0/iroh QUIC stream!',
        proposal: { schema: 'rfq.v1', data: { budget: 120000 } },
      })

      expect(sendA.sent).toBe(true)
      expect(sendA.ack?.ok).toBe(true)
      expect(await inboundOnB).toBe('Hello over real @number0/iroh QUIC stream!')

      // Reply back from Node B (human-signed takeover response)
      nodeB.ctx.im.takeover(thread.id)
      const sendB = await nodeB.ctx.im.sendMessage({
        threadId: thread.id,
        authorMode: 'human',
        intent: 'counter',
        text: 'Human confirmed over P2P: let us lock 115k.',
      })
      expect(sendB.sent).toBe(true)
      expect(sendB.ack?.ok).toBe(true)

      const messagesOnA = nodeA.ctx.im.listMessages(thread.id)
      expect(messagesOnA).toHaveLength(2)
      expect(messagesOnA[1]?.direction).toBe('inbound')
      expect(messagesOnA[1]?.authorMode).toBe('human')
      expect(messagesOnA[1]?.verified).toBe(true)
      expect(messagesOnA[1]?.text).toBe('Human confirmed over P2P: let us lock 115k.')
    } finally {
      await nodeA.dispose()
      await nodeB.dispose()
    }
  })
})
