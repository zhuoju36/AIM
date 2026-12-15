import { createAimHost, type AimHost } from '@aim/core'
import { IMService } from '@aim/plugin-im'
import { IrohTransportPlugin, TransportService } from '@aim/plugin-transport-p2p'

export interface StartedNode {
  host: AimHost
  ticket: string
}

export async function startLocalNode(options: {
  dataDir: string
  preset?: 'n0' | 'minimal'
}): Promise<StartedNode> {
  const host = await createAimHost({ dataDir: options.dataDir })
  await host.ctx.use(TransportService)
  await host.ctx.use(IrohTransportPlugin, {
    transportSeedHandle: host.transportSeedHandle,
    preset: options.preset ?? 'n0',
  })
  await host.ctx.use(IMService)

  const ticket = host.ctx.transport.getLocalTicket('p2p')
  if (!ticket) {
    throw new Error('Failed to obtain P2P endpoint ticket')
  }
  return { host, ticket }
}
