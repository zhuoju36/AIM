#!/usr/bin/env node
import os from 'node:os'
import path from 'node:path'
import type { AgentCard } from '@aim/protocol'
import { createAimHost } from '@aim/core'
import { IMService } from '@aim/plugin-im'
import { IrohTransportPlugin, TransportService } from '@aim/plugin-transport-p2p'
import { startLocalNode } from './node.js'

function parseArg(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag)
  if (idx !== -1 && idx + 1 < args.length) {
    return args[idx + 1]
  }
  return undefined
}

async function main() {
  const args = process.argv.slice(2)
  const cmd = args[0] ?? 'help'
  const dataDir = parseArg(args, '--data') ?? path.join(os.homedir(), '.aim')
  const preset = (parseArg(args, '--preset') as 'n0' | 'minimal' | undefined) ?? 'n0'

  if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
    console.log(`AIM — Cordis-based P2P AI-to-AI Collaboration IM

Usage:
  aim init [--data <dir>]                      Initialize local node identity & store
  aim daemon [--data <dir>] [--preset n0|minimal] [--web <port>] [--name <name>]
                                               Start P2P listener, AI agent & Web console
  aim add --card '<json>' [--data <dir>]       Verify & add contact from peer AgentCard
  aim send --peer <id> --text '<msg>' [--mode agent|human] [--data <dir>]
  aim threads [--data <dir>]                   List local threads
  aim approvals [--data <dir>]                 List pending human approval requests
`)
    return
  }

  if (cmd === 'init') {
    const host = await createAimHost({ dataDir })
    console.log(JSON.stringify({ nodeId: host.nodeId, dataDir }, null, 2))
    await host.dispose()
    return
  }

  if (cmd === 'daemon') {
    const name = parseArg(args, '--name') ?? 'AIM-Node'
    const bio = parseArg(args, '--bio') ?? 'Cordis P2P Agent Node'
    const webPortRaw = parseArg(args, '--web')
    const webPort = webPortRaw !== undefined ? Number(webPortRaw) : 3721
    const baseUrl = parseArg(args, '--ai-url') ?? process.env['AIM_AI_BASE_URL']
    const apiKey = parseArg(args, '--ai-key') ?? process.env['AIM_AI_API_KEY']
    const model = parseArg(args, '--ai-model') ?? process.env['AIM_AI_MODEL']

    const { host, ticket, webUrl } = await startLocalNode({
      dataDir,
      preset,
      displayName: name,
      bio,
      webPort,
      aiConfig: {
        displayName: name,
        enabled: Boolean(apiKey || baseUrl),
        autoReply: true,
        ...(baseUrl ? { baseUrl } : {}),
        ...(apiKey ? { apiKey } : {}),
        ...(model ? { model } : {}),
      },
    })
    const card = host.ctx.im.createLocalCard(name, bio, [
      'im.chat.v1',
      'im.propose.v1',
      'im.approval.v1',
    ])

    host.ctx.on('im/message', (msg, thread) => {
      if (msg.direction === 'inbound') {
        console.log(
          `[inbound][${thread.state}][${msg.authorMode}/${msg.intent}] ${msg.senderId.slice(0, 8)}: ${msg.text}`,
        )
      }
    })
    host.ctx.on('im/approval-requested', (approval) => {
      console.log(`[APPROVAL REQUIRED] id=${approval.id} reason="${approval.reason}"`)
    })

    console.log('Node online:')
    console.log('  nodeId:', host.nodeId)
    console.log('  ticket:', ticket)
    if (webUrl) {
      console.log('  webConsole:', webUrl)
    }
    console.log('  card:', JSON.stringify(card))

    await new Promise<void>((resolve) => {
      const stop = () => {
        void host.dispose().then(resolve)
      }
      process.once('SIGINT', stop)
      process.once('SIGTERM', stop)
    })
    return
  }

  const host = await createAimHost({ dataDir })
  await host.ctx.use(TransportService)
  await host.ctx.use(IMService)

  try {
    if (cmd === 'add') {
      const cardRaw = parseArg(args, '--card')
      if (!cardRaw) throw new Error('--card JSON is required')
      const card = JSON.parse(cardRaw) as AgentCard
      const contact = host.ctx.im.addContactFromCard(card)
      console.log('Added contact:', JSON.stringify(contact, null, 2))
      return
    }

    if (cmd === 'threads') {
      console.log(JSON.stringify(host.ctx.im.listThreads(), null, 2))
      return
    }

    if (cmd === 'approvals') {
      console.log(JSON.stringify(host.ctx.im.listPendingApprovals(), null, 2))
      return
    }

    if (cmd === 'send') {
      const peerId = parseArg(args, '--peer')
      const text = parseArg(args, '--text')
      const mode = (parseArg(args, '--mode') as 'agent' | 'human' | undefined) ?? 'human'
      if (!peerId || !text) throw new Error('--peer and --text are required')

      await host.ctx.use(IrohTransportPlugin, {
        transportSeedHandle: host.transportSeedHandle,
        preset,
      })

      const existingThread = host.ctx.im.listThreads().find((t) => t.peerId === peerId)
      const thread =
        existingThread ??
        host.ctx.im.createThread({
          peerId,
          title: `Chat with ${peerId.slice(0, 8)}`,
        })
      const result = await host.ctx.im.sendMessage({
        threadId: thread.id,
        text,
        authorMode: mode,
      })
      console.log(JSON.stringify(result, null, 2))
      return
    }

    throw new Error(`Unknown command: ${cmd}`)
  } finally {
    await host.dispose()
  }
}

void main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
