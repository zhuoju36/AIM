import type { TransportSeedHandle } from '@aim/core'
import { isValidEnvelope, type AgentIMEnvelope, type WireAck } from '@aim/protocol'
import {
  Endpoint,
  EndpointAddr,
  EndpointId,
  EndpointTicket,
  type Connection,
} from '@number0/iroh'
import { defineComponent } from 'cordis'
import type { SendTarget, TransportAdapter } from './service.js'

export const AIM_IROH_ALPN = Array.from(Buffer.from('aim-im/1', 'utf8'))
const DEFAULT_MAX_FRAME_BYTES = 1024 * 1024 // 1 MiB

export interface IrohTransportConfig {
  transportSeedHandle: TransportSeedHandle
  /** Use 'minimal' for offline/local-only tests or 'n0' (default) for relay + NAT discovery. */
  preset?: 'n0' | 'minimal'
  bindAddr?: string
  maxFrameBytes?: number
}

export const IrohTransportPlugin = defineComponent({
  name: 'transport-p2p',
  inject: ['transport', 'identity'],
  async apply(ctx, config: IrohTransportConfig) {
    const maxFrameBytes = config.maxFrameBytes ?? DEFAULT_MAX_FRAME_BYTES
    const preset = config.preset ?? 'n0'

    let endpoint: Endpoint | null = null
    let disposed = false
    const outboundConnections = new Map<string, Connection>()

    const getOrConnect = async (target: SendTarget): Promise<Connection> => {
      if (!endpoint || disposed) {
        throw new Error('Iroh endpoint is not active')
      }

      const existing = outboundConnections.get(target.peerId)
      if (existing && existing.closeReason() === null) {
        return existing
      }
      outboundConnections.delete(target.peerId)

      const addr = target.endpointTicket
        ? EndpointTicket.fromString(target.endpointTicket).endpointAddr()
        : new EndpointAddr(EndpointId.fromString(target.peerId))

      const conn = await endpoint.connect(addr, AIM_IROH_ALPN)
      if (conn.remoteId().toString() !== target.peerId) {
        conn.close(1n, Array.from(Buffer.from('peer-id-mismatch')))
        throw new Error(
          `Connected peerId ${conn.remoteId().toString()} does not match target ${target.peerId}`,
        )
      }
      outboundConnections.set(target.peerId, conn)
      return conn
    }

    const handleConnection = async (conn: Connection) => {
      const remotePeerId = conn.remoteId().toString()
      while (!disposed) {
        let bi
        try {
          bi = await conn.acceptBi()
        } catch {
          break
        }
        void (async () => {
          let ack: WireAck = {
            ok: false,
            envelopeId: '',
            error: 'Invalid wire payload',
          }
          try {
            const bytes = await bi.recv.readToEnd(maxFrameBytes)
            const parsed: unknown = JSON.parse(Buffer.from(bytes).toString('utf8'))
            if (!isValidEnvelope(parsed)) {
              ack = {
                ok: false,
                envelopeId: '',
                error: 'Malformed AgentIMEnvelope',
              }
            } else if (parsed.senderId !== remotePeerId) {
              ack = {
                ok: false,
                envelopeId: parsed.id,
                error: `Sender identity mismatch: envelope=${parsed.senderId}, quic=${remotePeerId}`,
              }
            } else {
              ack = await ctx.transport.dispatchInbound('p2p', parsed)
            }
          } catch (err) {
            ack = {
              ok: false,
              envelopeId: '',
              error: err instanceof Error ? err.message : String(err),
            }
          }

          try {
            await bi.send.writeAll(Array.from(Buffer.from(JSON.stringify(ack), 'utf8')))
            await bi.send.finish()
          } catch {
            // Stream closed by peer before ack finished
          }
        })()
      }
    }

    const acceptLoop = async (ep: Endpoint) => {
      while (!disposed && !ep.isClosed()) {
        let incoming
        try {
          incoming = await ep.acceptNext()
        } catch {
          break
        }
        if (!incoming) break
        void (async () => {
          try {
            const accepting = await incoming.accept()
            const conn = await accepting.connect()
            await handleConnection(conn)
          } catch {
            // Ignore transient handshake aborts
          }
        })()
      }
    }

    const ep = await config.transportSeedHandle.withSeedBytes(async (seedBytes) => {
      const builder = Endpoint.builder()
      if (preset === 'minimal') {
        builder.applyMinimal()
      } else {
        builder.applyN0()
      }
      builder.secretKey(seedBytes)
      builder.alpns([AIM_IROH_ALPN])
      if (config.bindAddr) {
        builder.bindAddr(config.bindAddr)
      }
      return await builder.bind()
    })

    endpoint = ep
    if (ep.id().toString() !== ctx.identity.nodeId) {
      await ep.close()
      throw new Error('Iroh EndpointId diverged from IdentityService nodeId')
    }

    const adapter: TransportAdapter = {
      channel: 'p2p',
      getLocalTicket: () => EndpointTicket.fromAddr(ep.addr()).toString(),
      send: async (target: SendTarget, envelope: AgentIMEnvelope): Promise<WireAck> => {
        let conn: Connection
        try {
          conn = await getOrConnect(target)
        } catch (err) {
          return {
            ok: false,
            envelopeId: envelope.id,
            error: err instanceof Error ? err.message : String(err),
          }
        }

        let bi
        try {
          bi = await conn.openBi()
        } catch {
          // Cached connection may have timed out; retry once with fresh connection
          outboundConnections.delete(target.peerId)
          conn = await getOrConnect(target)
          bi = await conn.openBi()
        }

        await bi.send.writeAll(Array.from(Buffer.from(JSON.stringify(envelope), 'utf8')))
        await bi.send.finish()
        const ackBytes = await bi.recv.readToEnd(maxFrameBytes)
        return JSON.parse(Buffer.from(ackBytes).toString('utf8')) as WireAck
      },
    }

    const unregister = ctx.transport.registerAdapter(adapter)
    void acceptLoop(ep)

    return async () => {
      disposed = true
      unregister()
      for (const conn of outboundConnections.values()) {
        try {
          conn.close(0n, Array.from(Buffer.from('shutdown')))
        } catch {
          // ignore
        }
      }
      outboundConnections.clear()
      endpoint = null
      await ep.close()
    }
  },
})
