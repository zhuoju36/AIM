import type { AgentIMEnvelope, WireAck } from '@aim/protocol'
import { Context, Service } from 'cordis'

declare module 'cordis' {
  interface Context {
    transport: TransportService
  }
}

export interface SendTarget {
  peerId: string
  endpointTicket?: string
}

export interface TransportAdapter {
  readonly channel: string
  send(target: SendTarget, envelope: AgentIMEnvelope): Promise<WireAck>
  getLocalTicket?(): string | undefined
}

export type InboundEnvelopeHandler = (
  channel: string,
  envelope: AgentIMEnvelope,
) => Promise<WireAck>

export class TransportService extends Service {
  private readonly adapters = new Map<string, TransportAdapter>()
  private inboundHandler: InboundEnvelopeHandler | null = null

  constructor(ctx: Context) {
    super(ctx, 'transport')
  }

  registerAdapter(adapter: TransportAdapter): () => void {
    if (this.adapters.has(adapter.channel)) {
      throw new Error(`Transport adapter already registered for channel: ${adapter.channel}`)
    }
    this.adapters.set(adapter.channel, adapter)
    return () => {
      const current = this.adapters.get(adapter.channel)
      if (current === adapter) {
        this.adapters.delete(adapter.channel)
      }
    }
  }

  getAdapter(channel: string): TransportAdapter | undefined {
    return this.adapters.get(channel)
  }

  listChannels(): string[] {
    return Array.from(this.adapters.keys())
  }

  getLocalTicket(channel = 'p2p'): string | undefined {
    return this.adapters.get(channel)?.getLocalTicket?.()
  }

  setInboundHandler(handler: InboundEnvelopeHandler): () => void {
    this.inboundHandler = handler
    return () => {
      if (this.inboundHandler === handler) {
        this.inboundHandler = null
      }
    }
  }

  async sendEnvelope(
    channel: string,
    target: SendTarget,
    envelope: AgentIMEnvelope,
  ): Promise<WireAck> {
    const adapter = this.adapters.get(channel)
    if (!adapter) {
      throw new Error(`No transport adapter registered for channel "${channel}"`)
    }
    return await adapter.send(target, envelope)
  }

  async dispatchInbound(channel: string, envelope: AgentIMEnvelope): Promise<WireAck> {
    if (!this.inboundHandler) {
      return {
        ok: false,
        envelopeId: envelope.id,
        error: 'No inbound IM handler mounted on transport',
      }
    }
    return await this.inboundHandler(channel, envelope)
  }
}
