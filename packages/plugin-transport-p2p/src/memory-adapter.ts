import type { AgentIMEnvelope, WireAck } from '@aim/protocol'
import { defineComponent } from 'cordis'
import type { SendTarget, TransportAdapter } from './service.js'

export interface MemoryTransportBus {
  readonly nodes: Map<string, (envelope: AgentIMEnvelope) => Promise<WireAck>>
}

export function createMemoryTransportBus(): MemoryTransportBus {
  return {
    nodes: new Map(),
  }
}

export interface MemoryTransportConfig {
  bus: MemoryTransportBus
  channel?: string
}

export const MemoryTransportPlugin = defineComponent({
  name: 'transport-memory',
  inject: ['transport', 'identity'],
  apply(ctx, config: MemoryTransportConfig) {
    const channel = config.channel ?? 'p2p'
    const localId = ctx.identity.nodeId

    config.bus.nodes.set(localId, async (envelope) => {
      return await ctx.transport.dispatchInbound(channel, envelope)
    })

    const adapter: TransportAdapter = {
      channel,
      getLocalTicket: () => `memory:${localId}`,
      async send(target: SendTarget, envelope: AgentIMEnvelope): Promise<WireAck> {
        const deliver = config.bus.nodes.get(target.peerId)
        if (!deliver) {
          return {
            ok: false,
            envelopeId: envelope.id,
            error: `Peer ${target.peerId} is offline on memory bus`,
          }
        }
        return await deliver(envelope)
      },
    }

    const unregister = ctx.transport.registerAdapter(adapter)

    return () => {
      unregister()
      config.bus.nodes.delete(localId)
    }
  },
})
