import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createAimHost, type AimHost } from '@aim/core'
import { AIService, type AIServiceConfig } from '@aim/plugin-ai'
import { IMService } from '@aim/plugin-im'
import { IrohTransportPlugin, TransportService } from '@aim/plugin-transport-p2p'
import { WebConsoleService } from '@aim/plugin-web'

export interface StartNodeOptions {
  dataDir: string
  preset?: 'n0' | 'minimal'
  displayName?: string
  bio?: string
  webPort?: number
  aiConfig?: AIServiceConfig
}

export interface StartedNode {
  host: AimHost
  ticket: string
  webUrl?: string
}

function resolveDefaultWebDistDir(): string | undefined {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const candidate = path.resolve(here, '../../../apps/web/dist')
  return fs.existsSync(path.join(candidate, 'index.html')) ? candidate : undefined
}

export async function startLocalNode(options: StartNodeOptions): Promise<StartedNode> {
  const host = await createAimHost({ dataDir: options.dataDir })
  await host.ctx.use(TransportService)
  await host.ctx.use(IrohTransportPlugin, {
    transportSeedHandle: host.transportSeedHandle,
    preset: options.preset ?? 'n0',
  })
  await host.ctx.use(IMService)

  if (options.aiConfig !== undefined) {
    await host.ctx.use(AIService, options.aiConfig)
  }

  let webUrl: string | undefined
  if (options.webPort !== undefined) {
    await host.ctx.use(WebConsoleService, {
      port: options.webPort,
      displayName: options.displayName,
      bio: options.bio,
      staticDir: resolveDefaultWebDistDir(),
    })
    webUrl = host.ctx.web.url
  }

  const ticket = host.ctx.transport.getLocalTicket('p2p')
  if (!ticket) {
    throw new Error('Failed to obtain P2P endpoint ticket')
  }
  return { host, ticket, webUrl }
}
