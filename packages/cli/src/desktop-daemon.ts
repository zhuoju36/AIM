import { createAimHost } from '@aim/core'
import { AIService } from '@aim/plugin-ai'
import { IMService } from '@aim/plugin-im'
import { IrohTransportPlugin, TransportService } from '@aim/plugin-transport-p2p'
import { WebConsoleService } from '@aim/plugin-web'

function parseArg(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag)
  if (idx !== -1 && idx + 1 < args.length) {
    return args[idx + 1]
  }
  return undefined
}

async function main() {
  const args = process.argv.slice(2)
  const dataDir = parseArg(args, '--data')
  const staticDir = parseArg(args, '--static')
  const webPortRaw = parseArg(args, '--web')
  const webPort = webPortRaw !== undefined ? Number(webPortRaw) : 0
  const preset = (parseArg(args, '--preset') as 'n0' | 'minimal' | undefined) ?? 'n0'

  if (!dataDir) {
    throw new Error('desktop-daemon requires --data <dir>')
  }

  const host = await createAimHost({ dataDir })
  await host.ctx.use(TransportService)
  await host.ctx.use(IrohTransportPlugin, {
    transportSeedHandle: host.transportSeedHandle,
    preset,
  })
  await host.ctx.use(IMService)
  await host.ctx.use(AIService, {
    enabled: Boolean(process.env['AIM_AI_API_KEY'] || process.env['AIM_AI_BASE_URL']),
    autoReply: true,
    ...(process.env['AIM_AI_BASE_URL'] ? { baseUrl: process.env['AIM_AI_BASE_URL'] } : {}),
    ...(process.env['AIM_AI_API_KEY'] ? { apiKey: process.env['AIM_AI_API_KEY'] } : {}),
    ...(process.env['AIM_AI_MODEL'] ? { model: process.env['AIM_AI_MODEL'] } : {}),
  })
  await host.ctx.use(WebConsoleService, {
    port: webPort,
    host: '127.0.0.1',
    staticDir,
    displayName: 'AIM Desktop Node',
  })

  host.ctx.on('im/approval-requested', (approval, thread) => {
    process.send?.({
      type: 'approval-requested',
      approvalId: approval.id,
      threadId: thread.id,
      title: thread.title,
      reason: approval.reason,
    })
  })

  const ticket = host.ctx.transport.getLocalTicket('p2p')
  process.send?.({
    type: 'ready',
    url: host.ctx.web.url,
    nodeId: host.nodeId,
    ticket,
  })

  console.log(`[aim-desktop-daemon] ready at ${host.ctx.web.url} (nodeId=${host.nodeId})`)

  await new Promise<void>((resolve) => {
    let shuttingDown = false
    const shutdown = () => {
      if (shuttingDown) return
      shuttingDown = true
      void host.dispose().finally(() => {
        try {
          process.disconnect?.()
        } catch {
          // ignore
        }
        resolve()
      })
    }
    process.once('SIGINT', shutdown)
    process.once('SIGTERM', shutdown)
    process.on('message', (msg: unknown) => {
      if (
        typeof msg === 'object' &&
        msg !== null &&
        (msg as { type?: string }).type === 'shutdown'
      ) {
        shutdown()
      }
    })
  })
}

void main().catch((err) => {
  const message = err instanceof Error ? err.stack || err.message : String(err)
  process.send?.({ type: 'error', error: message })
  console.error('[aim-desktop-daemon] fatal:', message)
  process.exit(1)
})
