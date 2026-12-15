import fs from 'node:fs/promises'
import http, { type IncomingMessage, type ServerResponse } from 'node:http'
import path from 'node:path'
import '@aim/core'
import '@aim/plugin-ai'
import '@aim/plugin-im'
import '@aim/plugin-transport-p2p'
import type {
  AgentCard,
  AuthorMode,
  EnvelopeIntent,
  ProposalPayload,
  TrustTier,
} from '@aim/protocol'
import { Context, Service } from 'cordis'

declare module 'cordis' {
  interface Context {
    web: WebConsoleService
  }
}

export interface WebConsoleConfig {
  host?: string
  port?: number
  staticDir?: string
  displayName?: string
  bio?: string
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
}

class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message)
  }
}

export class WebConsoleService extends Service {
  static inject = ['identity', 'transport', 'im']

  private readonly host: string
  private readonly requestedPort: number
  private readonly staticDir?: string
  private readonly displayName: string
  private readonly bio: string
  private server: http.Server | null = null
  private listeningPort = 0
  private readonly sseClients = new Set<ServerResponse>()

  constructor(ctx: Context, config: WebConsoleConfig = {}) {
    super(ctx, 'web')
    this.host = config.host ?? '127.0.0.1'
    this.requestedPort = config.port ?? 3721
    this.staticDir = config.staticDir
    this.displayName = config.displayName ?? 'AIM Local Node'
    this.bio = config.bio ?? 'Cordis P2P AI Collaboration Node'
  }

  get url(): string {
    return `http://${this.host}:${this.listeningPort}`
  }

  get port(): number {
    return this.listeningPort
  }

  async [Service.init]() {
    const server = http.createServer((req, res) => {
      void this.handleRequest(req, res)
    })
    this.server = server

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(this.requestedPort, this.host, () => {
        server.off('error', reject)
        const address = server.address()
        if (address && typeof address === 'object') {
          this.listeningPort = address.port
        }
        resolve()
      })
    })

    const broadcast = (event: string, data: unknown) => {
      const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
      for (const client of this.sseClients) {
        try {
          client.write(payload)
        } catch {
          this.sseClients.delete(client)
        }
      }
    }

    const unsubs = [
      this.ctx.on('im/message', (message, thread) =>
        broadcast('im/message', { message, thread }),
      ),
      this.ctx.on('im/thread-updated', (thread) => broadcast('im/thread-updated', { thread })),
      this.ctx.on('im/approval-requested', (approval, thread) =>
        broadcast('im/approval-requested', { approval, thread }),
      ),
      this.ctx.on('im/approval-resolved', (approval, thread) =>
        broadcast('im/approval-resolved', { approval, thread }),
      ),
      this.ctx.on('im/whisper', (whisper, thread) =>
        broadcast('im/whisper', { whisper, thread }),
      ),
      this.ctx.on('ai/decision', (threadId, decision, outcome) =>
        broadcast('ai/decision', { threadId, decision, outcome }),
      ),
      this.ctx.on('ai/error', (threadId, error) =>
        broadcast('ai/error', { threadId, error: error.message }),
      ),
    ]

    return async () => {
      for (const dispose of unsubs) {
        dispose()
      }
      for (const client of this.sseClients) {
        try {
          client.end()
        } catch {
          // ignore
        }
      }
      this.sseClients.clear()
      await new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections?.()
      })
      this.server = null
    }
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type')

    if (req.method === 'OPTIONS') {
      res.writeHead(204)
      res.end()
      return
    }

    const reqUrl = new URL(req.url ?? '/', `http://${req.headers.host ?? '127.0.0.1'}`)
    const pathname = reqUrl.pathname

    try {
      if (pathname === '/api/events' && req.method === 'GET') {
        this.handleSse(res)
        return
      }
      if (pathname.startsWith('/api/')) {
        const result = await this.routeApi(req.method ?? 'GET', pathname, req)
        sendJson(res, 200, result)
        return
      }
      await this.serveStatic(pathname, res)
    } catch (err) {
      if (err instanceof HttpError) {
        sendJson(res, err.statusCode, { error: err.message })
        return
      }
      const message = err instanceof Error ? err.message : String(err)
      sendJson(res, 400, { error: message })
    }
  }

  private handleSse(res: ServerResponse): void {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    })
    res.write(`event: connected\ndata: ${JSON.stringify({ nodeId: this.ctx.identity.nodeId })}\n\n`)
    this.sseClients.add(res)
    res.on('close', () => {
      this.sseClients.delete(res)
    })
  }

  private async routeApi(method: string, pathname: string, req: IncomingMessage): Promise<unknown> {
    if (method === 'GET' && pathname === '/api/node') {
      const aiService = this.ctx.get('ai')
      return {
        nodeId: this.ctx.identity.nodeId,
        ticket: this.ctx.transport.getLocalTicket('p2p'),
        channels: this.ctx.transport.listChannels(),
        card: this.ctx.im.createLocalCard(this.displayName, this.bio, [
          'im.chat.v1',
          'im.propose.v1',
          'im.approval.v1',
        ]),
        aiMounted: Boolean(aiService),
        aiSettings: aiService ? aiService.getSettings() : null,
      }
    }

    if (method === 'GET' && pathname === '/api/contacts') {
      return this.ctx.im.listContacts()
    }

    if (method === 'POST' && pathname === '/api/contacts') {
      const body = await readJsonBody(req)
      if (body['card']) {
        return this.ctx.im.addContactFromCard(
          body['card'] as AgentCard,
          (body['trustTier'] as TrustTier | undefined) ?? 'contact',
          (body['channel'] as string | undefined) ?? 'p2p',
        )
      }
      if (typeof body['peerId'] !== 'string' || typeof body['displayName'] !== 'string') {
        throw new HttpError(400, 'Expected either "card" or "peerId" + "displayName"')
      }
      return this.ctx.im.addContact({
        peerId: body['peerId'],
        displayName: body['displayName'],
        bio: typeof body['bio'] === 'string' ? body['bio'] : undefined,
        endpointTicket:
          typeof body['endpointTicket'] === 'string' ? body['endpointTicket'] : undefined,
        channel: typeof body['channel'] === 'string' ? body['channel'] : undefined,
        trustTier: body['trustTier'] as TrustTier | undefined,
      })
    }

    const trustMatch = pathname.match(/^\/api\/contacts\/([^/]+)\/trust$/)
    if (method === 'PATCH' && trustMatch) {
      const peerId = decodeURIComponent(trustMatch[1]!)
      const body = await readJsonBody(req)
      return this.ctx.im.setTrustTier(peerId, body['trustTier'] as TrustTier)
    }

    if (method === 'GET' && pathname === '/api/threads') {
      return this.ctx.im.listThreads()
    }

    if (method === 'POST' && pathname === '/api/threads') {
      const body = await readJsonBody(req)
      if (typeof body['peerId'] !== 'string' || typeof body['title'] !== 'string') {
        throw new HttpError(400, 'Expected "peerId" and "title"')
      }
      return this.ctx.im.createThread({
        peerId: body['peerId'],
        title: body['title'],
        channel: typeof body['channel'] === 'string' ? body['channel'] : undefined,
        maxTurns: typeof body['maxTurns'] === 'number' ? body['maxTurns'] : undefined,
      })
    }

    const threadDetailMatch = pathname.match(/^\/api\/threads\/([^/]+)$/)
    if (method === 'GET' && threadDetailMatch) {
      const id = decodeURIComponent(threadDetailMatch[1]!)
      const thread = this.ctx.im.getThread(id)
      if (!thread) throw new HttpError(404, `Thread not found: ${id}`)
      return {
        thread,
        contact: this.ctx.im.getContact(thread.peerId),
        messages: this.ctx.im.listMessages(id),
        whispers: this.ctx.im.listWhispers(id),
        approvals: this.ctx.im.listPendingApprovals().filter((a) => a.threadId === id),
      }
    }

    const threadActionMatch = pathname.match(
      /^\/api\/threads\/([^/]+)\/(messages|takeover|release|whispers|ai-step)$/,
    )
    if (method === 'POST' && threadActionMatch) {
      const id = decodeURIComponent(threadActionMatch[1]!)
      const action = threadActionMatch[2]!
      if (action === 'takeover') {
        return this.ctx.im.takeover(id)
      }
      if (action === 'release') {
        return this.ctx.im.releaseToAgent(id)
      }
      if (action === 'ai-step') {
        const aiService = this.ctx.get('ai')
        if (!aiService) throw new HttpError(400, 'AI plugin is not mounted')
        return await aiService.runTurn(id)
      }
      const body = await readJsonBody(req)
      if (action === 'whispers') {
        if (typeof body['instruction'] !== 'string' || body['instruction'].trim().length === 0) {
          throw new HttpError(400, 'Expected non-empty "instruction"')
        }
        return this.ctx.im.sendWhisper(id, body['instruction'].trim())
      }
      if (action === 'messages') {
        if (typeof body['text'] !== 'string') {
          throw new HttpError(400, 'Expected "text"')
        }
        return await this.ctx.im.sendMessage({
          threadId: id,
          text: body['text'],
          authorMode: (body['authorMode'] as AuthorMode | undefined) ?? 'human',
          intent: body['intent'] as EnvelopeIntent | undefined,
          proposal: body['proposal'] as ProposalPayload | undefined,
        })
      }
    }

    if (method === 'GET' && pathname === '/api/approvals') {
      return this.ctx.im.listPendingApprovals()
    }

    const approvalMatch = pathname.match(/^\/api\/approvals\/([^/]+)\/resolve$/)
    if (method === 'POST' && approvalMatch) {
      const id = decodeURIComponent(approvalMatch[1]!)
      const body = await readJsonBody(req)
      const decision = body['decision']
      if (decision !== 'approved' && decision !== 'rejected') {
        throw new HttpError(400, 'Expected decision: "approved" | "rejected"')
      }
      return await this.ctx.im.resolveApproval(id, decision, {
        note: typeof body['note'] === 'string' ? body['note'] : undefined,
        overrideText:
          typeof body['overrideText'] === 'string' ? body['overrideText'] : undefined,
        overrideProposal: body['overrideProposal'] as ProposalPayload | undefined,
      })
    }

    if (pathname === '/api/ai/settings') {
      const aiService = this.ctx.get('ai')
      if (!aiService) throw new HttpError(400, 'AI plugin is not mounted')
      if (method === 'GET') {
        return aiService.getSettings()
      }
      if (method === 'PUT') {
        const body = await readJsonBody(req)
        return aiService.updateSettings(body)
      }
    }

    throw new HttpError(404, `API route not found: ${method} ${pathname}`)
  }

  private async serveStatic(pathname: string, res: ServerResponse): Promise<void> {
    if (!this.staticDir) {
      sendJson(res, 200, {
        name: 'AIM Node API',
        nodeId: this.ctx.identity.nodeId,
        docs: '/api/node',
      })
      return
    }

    const cleanRel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '')
    const resolvedRoot = path.resolve(this.staticDir)
    let targetPath = path.resolve(resolvedRoot, cleanRel)
    if (!targetPath.startsWith(resolvedRoot)) {
      throw new HttpError(403, 'Forbidden')
    }

    try {
      const stat = await fs.stat(targetPath)
      if (stat.isDirectory()) {
        targetPath = path.join(targetPath, 'index.html')
      }
      const data = await fs.readFile(targetPath)
      const ext = path.extname(targetPath)
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream' })
      res.end(data)
    } catch {
      // SPA fallback to index.html
      try {
        const indexHtml = await fs.readFile(path.join(resolvedRoot, 'index.html'))
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end(indexHtml)
      } catch {
        throw new HttpError(404, 'Static asset not found')
      }
    }
  }
}

function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(data))
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > 1024 * 1024) {
      throw new HttpError(413, 'Request body too large')
    }
    chunks.push(buf)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (raw.length === 0) return {}
  return JSON.parse(raw) as Record<string, unknown>
}
