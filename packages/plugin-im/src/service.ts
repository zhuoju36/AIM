import crypto from 'node:crypto'
import '@aim/core'
import '@aim/plugin-transport-p2p'
import type {
  AgentCard,
  AgentIMEnvelope,
  ApprovalRequest,
  AuthorMode,
  ContactRecord,
  EnvelopeIntent,
  ProposalPayload,
  StoredMessage,
  ThreadRecord,
  TrustTier,
  UnsignedEnvelope,
  WhisperRecord,
  WireAck,
} from '@aim/protocol'
import { Context, Service } from 'cordis'

declare module 'cordis' {
  interface Context {
    im: IMService
  }
  interface Events {
    'im/message'(message: StoredMessage, thread: ThreadRecord): void
    'im/thread-updated'(thread: ThreadRecord): void
    'im/approval-requested'(approval: ApprovalRequest, thread: ThreadRecord): void
    'im/approval-resolved'(approval: ApprovalRequest, thread: ThreadRecord): void
    'im/whisper'(whisper: WhisperRecord, thread: ThreadRecord): void
  }
}

export interface IMServiceConfig {
  defaultMaxTurns?: number
  /** Intents that an AI agent cannot send directly without human approval. Defaults to ['commit']. */
  agentGatedIntents?: EnvelopeIntent[]
}

export interface AddContactInput {
  peerId: string
  displayName: string
  bio?: string
  endpointTicket?: string
  channel?: string
  trustTier?: TrustTier
  capabilities?: string[]
}

export interface CreateThreadInput {
  peerId: string
  title: string
  channel?: string
  maxTurns?: number
}

export interface SendMessageInput {
  threadId: string
  text: string
  authorMode: AuthorMode
  intent?: EnvelopeIntent
  proposal?: ProposalPayload
}

export interface SendMessageResult {
  sent: boolean
  ack?: WireAck
  message?: StoredMessage
  approvalRequired?: ApprovalRequest
  thread: ThreadRecord
}

export interface ResolveApprovalOptions {
  note?: string
  overrideText?: string
  overrideProposal?: ProposalPayload
  /** Whether to immediately transmit the approved intent as a human-signed envelope. Defaults to true. */
  sendNow?: boolean
}

export class IMService extends Service {
  static inject = ['identity', 'store', 'transport']

  private readonly defaultMaxTurns: number
  private readonly agentGatedIntents: Set<EnvelopeIntent>

  constructor(ctx: Context, config: IMServiceConfig = {}) {
    super(ctx, 'im')
    this.defaultMaxTurns = config.defaultMaxTurns ?? 12
    this.agentGatedIntents = new Set(config.agentGatedIntents ?? ['commit'])
  }

  [Service.init]() {
    return this.ctx.transport.setInboundHandler(async (channel, envelope) => {
      return await this.receiveEnvelope(channel, envelope)
    })
  }

  createLocalCard(displayName: string, bio = '', capabilities: string[] = []): AgentCard {
    return this.ctx.identity.signCard({
      version: '1.0',
      displayName,
      bio,
      endpointTicket: this.ctx.transport.getLocalTicket('p2p'),
      capabilities,
      createdAt: Date.now(),
    })
  }

  addContactFromCard(card: AgentCard, trustTier: TrustTier = 'contact', channel = 'p2p'): ContactRecord {
    if (!this.ctx.identity.verifyCard(card)) {
      throw new Error(`Invalid AgentCard signature for nodeId ${card.nodeId}`)
    }
    return this.addContact({
      peerId: card.nodeId,
      displayName: card.displayName,
      bio: card.bio,
      endpointTicket: card.endpointTicket,
      channel,
      trustTier,
      capabilities: card.capabilities,
    })
  }

  addContact(input: AddContactInput): ContactRecord {
    const now = Date.now()
    const existing = this.ctx.store.getContact(input.peerId)
    const record: ContactRecord = {
      peerId: input.peerId,
      displayName: input.displayName,
      bio: input.bio ?? existing?.bio ?? '',
      endpointTicket: input.endpointTicket ?? existing?.endpointTicket,
      channel: input.channel ?? existing?.channel ?? 'p2p',
      trustTier: input.trustTier ?? existing?.trustTier ?? 'contact',
      capabilities: input.capabilities ?? existing?.capabilities ?? [],
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    }
    return this.ctx.store.upsertContact(record)
  }

  setTrustTier(peerId: string, trustTier: TrustTier): ContactRecord {
    const updated = this.ctx.store.updateContactTrust(peerId, trustTier)
    if (!updated) {
      throw new Error(`Contact not found: ${peerId}`)
    }
    return updated
  }

  listContacts(): ContactRecord[] {
    return this.ctx.store.listContacts()
  }

  getContact(peerId: string): ContactRecord | null {
    return this.ctx.store.getContact(peerId)
  }

  createThread(input: CreateThreadInput): ThreadRecord {
    const now = Date.now()
    const contact = this.ctx.store.getContact(input.peerId)
    const thread: ThreadRecord = {
      id: crypto.randomUUID(),
      peerId: input.peerId,
      channel: input.channel ?? contact?.channel ?? 'p2p',
      title: input.title,
      state: 'negotiating',
      turn: 0,
      maxTurns: input.maxTurns ?? this.defaultMaxTurns,
      lastSeqOut: 0,
      lastSeqIn: 0,
      createdAt: now,
      updatedAt: now,
    }
    this.ctx.store.upsertThread(thread)
    this.ctx.emit('im/thread-updated', thread)
    return thread
  }

  getThread(threadId: string): ThreadRecord | null {
    return this.ctx.store.getThread(threadId)
  }

  listThreads(): ThreadRecord[] {
    return this.ctx.store.listThreads()
  }

  listMessages(threadId: string): StoredMessage[] {
    return this.ctx.store.listMessages(threadId)
  }

  listPendingApprovals(): ApprovalRequest[] {
    return this.ctx.store.listApprovals('pending')
  }

  listWhispers(threadId: string): WhisperRecord[] {
    return this.ctx.store.listWhispers(threadId)
  }

  async sendMessage(input: SendMessageInput): Promise<SendMessageResult> {
    const thread = this.ctx.store.getThread(input.threadId)
    if (!thread) {
      throw new Error(`Thread not found: ${input.threadId}`)
    }

    const intent: EnvelopeIntent = input.intent ?? 'chat'

    if (thread.state === 'closed') {
      throw new Error(`Cannot send message on closed thread ${thread.id}`)
    }
    if (input.authorMode === 'agent') {
      if (thread.state === 'human_takeover') {
        throw new Error(`Agent is paused while thread ${thread.id} is in human_takeover state`)
      }
      if (thread.state === 'awaiting_human') {
        throw new Error(`Agent cannot send while thread ${thread.id} is awaiting human approval`)
      }
      if (this.agentGatedIntents.has(intent)) {
        const approval = this.requestApproval({
          threadId: thread.id,
          reason: `Agent attempted gated intent "${intent}" requiring human approval`,
          proposedIntent: intent,
          proposedText: input.text,
          proposal: input.proposal,
        })
        const updatedThread = this.ctx.store.getThread(thread.id) ?? thread
        return {
          sent: false,
          approvalRequired: approval,
          thread: updatedThread,
        }
      }
      if (thread.turn >= thread.maxTurns && intent !== 'pause' && intent !== 'close') {
        const approval = this.requestApproval({
          threadId: thread.id,
          reason: `Turn budget reached (${thread.turn}/${thread.maxTurns})`,
          proposedIntent: intent,
          proposedText: input.text,
          proposal: input.proposal,
        })
        const updatedThread = this.ctx.store.getThread(thread.id) ?? thread
        return {
          sent: false,
          approvalRequired: approval,
          thread: updatedThread,
        }
      }
    }

    return await this.transmitSignedMessage(thread, {
      text: input.text,
      authorMode: input.authorMode,
      intent,
      proposal: input.proposal,
    })
  }

  private async transmitSignedMessage(
    thread: ThreadRecord,
    params: {
      text: string
      authorMode: AuthorMode
      intent: EnvelopeIntent
      proposal?: ProposalPayload
    },
  ): Promise<SendMessageResult> {
    const now = Date.now()
    const nextSeq = thread.lastSeqOut + 1
    const nextTurn =
      params.intent === 'pause' || params.intent === 'close' ? thread.turn : thread.turn + 1

    const unsigned: UnsignedEnvelope = {
      version: '1.0',
      id: crypto.randomUUID(),
      threadId: thread.id,
      seq: nextSeq,
      timestamp: now,
      senderId: this.ctx.identity.nodeId,
      authorMode: params.authorMode,
      intent: params.intent,
      text: params.text,
      ...(params.proposal ? { proposal: params.proposal } : {}),
      budget: {
        turn: nextTurn,
        maxTurns: thread.maxTurns,
      },
    }

    const signed = this.ctx.identity.signEnvelope(unsigned)
    const contact = this.ctx.store.getContact(thread.peerId)
    const ack = await this.ctx.transport.sendEnvelope(
      thread.channel,
      {
        peerId: thread.peerId,
        endpointTicket: contact?.endpointTicket,
      },
      signed,
    )

    if (!ack.ok) {
      throw new Error(`Failed to deliver envelope ${signed.id}: ${ack.error ?? 'unknown error'}`)
    }

    let nextState = thread.state
    if (params.intent === 'commit') {
      nextState = 'committed'
    } else if (params.intent === 'close') {
      nextState = 'closed'
    } else if (params.intent === 'pause') {
      nextState = 'awaiting_human'
    }

    const updatedThread: ThreadRecord = {
      ...thread,
      state: nextState,
      turn: nextTurn,
      lastSeqOut: nextSeq,
      updatedAt: now,
    }
    this.ctx.store.upsertThread(updatedThread)

    const stored: StoredMessage = {
      id: signed.id,
      threadId: signed.threadId,
      direction: 'outbound',
      seq: signed.seq,
      senderId: signed.senderId,
      authorMode: signed.authorMode,
      intent: signed.intent,
      text: signed.text,
      proposal: signed.proposal,
      budget: signed.budget,
      signature: signed.signature,
      verified: true,
      timestamp: signed.timestamp,
    }
    this.ctx.store.insertMessage(stored)
    this.ctx.emit('im/message', stored, updatedThread)
    this.ctx.emit('im/thread-updated', updatedThread)

    return {
      sent: true,
      ack,
      message: stored,
      thread: updatedThread,
    }
  }

  requestApproval(input: {
    threadId: string
    reason: string
    proposedIntent: EnvelopeIntent
    proposedText: string
    proposal?: ProposalPayload
  }): ApprovalRequest {
    const thread = this.ctx.store.getThread(input.threadId)
    if (!thread) {
      throw new Error(`Thread not found: ${input.threadId}`)
    }
    const now = Date.now()
    const approval: ApprovalRequest = {
      id: crypto.randomUUID(),
      threadId: thread.id,
      reason: input.reason,
      proposedIntent: input.proposedIntent,
      proposedText: input.proposedText,
      proposal: input.proposal,
      status: 'pending',
      createdAt: now,
    }
    this.ctx.store.insertApproval(approval)

    const updatedThread: ThreadRecord = {
      ...thread,
      state: 'awaiting_human',
      updatedAt: now,
    }
    this.ctx.store.upsertThread(updatedThread)
    this.ctx.emit('im/thread-updated', updatedThread)
    this.ctx.emit('im/approval-requested', approval, updatedThread)
    return approval
  }

  async resolveApproval(
    approvalId: string,
    decision: 'approved' | 'rejected',
    options: ResolveApprovalOptions = {},
  ): Promise<{ approval: ApprovalRequest; sentResult?: SendMessageResult }> {
    const existing = this.ctx.store.getApproval(approvalId)
    if (!existing) {
      throw new Error(`Approval request not found: ${approvalId}`)
    }
    if (existing.status !== 'pending') {
      throw new Error(`Approval request ${approvalId} already resolved as ${existing.status}`)
    }
    const thread = this.ctx.store.getThread(existing.threadId)
    if (!thread) {
      throw new Error(`Thread not found for approval: ${existing.threadId}`)
    }

    const updated = this.ctx.store.updateApproval(approvalId, decision, options.note)
    if (!updated) {
      throw new Error(`Failed to update approval: ${approvalId}`)
    }

    if (decision === 'rejected') {
      const pausedThread: ThreadRecord = {
        ...thread,
        state: 'human_takeover',
        updatedAt: Date.now(),
      }
      this.ctx.store.upsertThread(pausedThread)
      this.ctx.emit('im/approval-resolved', updated, pausedThread)
      this.ctx.emit('im/thread-updated', pausedThread)
      return { approval: updated }
    }

    const shouldSend = options.sendNow ?? true
    if (!shouldSend) {
      const resumed: ThreadRecord = {
        ...thread,
        state: existing.proposedIntent === 'commit' ? 'committed' : 'negotiating',
        updatedAt: Date.now(),
      }
      this.ctx.store.upsertThread(resumed)
      this.ctx.emit('im/approval-resolved', updated, resumed)
      this.ctx.emit('im/thread-updated', resumed)
      return { approval: updated }
    }

    const readyThread: ThreadRecord = {
      ...thread,
      state: 'negotiating',
      updatedAt: Date.now(),
    }
    this.ctx.store.upsertThread(readyThread)

    const sentResult = await this.transmitSignedMessage(readyThread, {
      text: options.overrideText ?? existing.proposedText,
      authorMode: 'human',
      intent: existing.proposedIntent,
      proposal: options.overrideProposal ?? existing.proposal,
    })

    this.ctx.emit('im/approval-resolved', updated, sentResult.thread)
    return { approval: updated, sentResult }
  }

  takeover(threadId: string): ThreadRecord {
    const thread = this.ctx.store.getThread(threadId)
    if (!thread) {
      throw new Error(`Thread not found: ${threadId}`)
    }
    if (thread.state === 'closed') {
      throw new Error(`Cannot takeover closed thread ${threadId}`)
    }
    const updated: ThreadRecord = {
      ...thread,
      state: 'human_takeover',
      updatedAt: Date.now(),
    }
    this.ctx.store.upsertThread(updated)
    this.ctx.emit('im/thread-updated', updated)
    return updated
  }

  releaseToAgent(threadId: string): ThreadRecord {
    const thread = this.ctx.store.getThread(threadId)
    if (!thread) {
      throw new Error(`Thread not found: ${threadId}`)
    }
    if (thread.state === 'closed' || thread.state === 'committed') {
      throw new Error(`Cannot release ${thread.state} thread ${threadId} back to agent`)
    }
    const updated: ThreadRecord = {
      ...thread,
      state: 'negotiating',
      updatedAt: Date.now(),
    }
    this.ctx.store.upsertThread(updated)
    this.ctx.emit('im/thread-updated', updated)
    return updated
  }

  sendWhisper(threadId: string, instruction: string): WhisperRecord {
    const thread = this.ctx.store.getThread(threadId)
    if (!thread) {
      throw new Error(`Thread not found: ${threadId}`)
    }
    const whisper: WhisperRecord = {
      id: crypto.randomUUID(),
      threadId,
      instruction,
      createdAt: Date.now(),
    }
    this.ctx.store.insertWhisper(whisper)
    this.ctx.emit('im/whisper', whisper, thread)
    return whisper
  }

  async receiveEnvelope(channel: string, envelope: AgentIMEnvelope): Promise<WireAck> {
    if (!this.ctx.identity.verifyEnvelope(envelope)) {
      return {
        ok: false,
        envelopeId: envelope.id,
        error: 'Invalid Ed25519 envelope signature',
      }
    }

    const existingContact = this.ctx.store.getContact(envelope.senderId)
    if (existingContact?.trustTier === 'blocked') {
      return {
        ok: false,
        envelopeId: envelope.id,
        error: 'Sender is blocked',
      }
    }

    const now = Date.now()
    if (!existingContact) {
      this.ctx.store.upsertContact({
        peerId: envelope.senderId,
        displayName: `Peer-${envelope.senderId.slice(0, 8)}`,
        bio: '',
        channel,
        trustTier: 'stranger',
        capabilities: [],
        createdAt: now,
        updatedAt: now,
      })
    }

    if (this.ctx.store.hasMessage(envelope.id)) {
      return {
        ok: true,
        envelopeId: envelope.id,
      }
    }

    let thread = this.ctx.store.getThread(envelope.threadId)
    if (!thread) {
      thread = {
        id: envelope.threadId,
        peerId: envelope.senderId,
        channel,
        title: `Thread with ${existingContact?.displayName ?? envelope.senderId.slice(0, 8)}`,
        state: 'negotiating',
        turn: 0,
        maxTurns: envelope.budget.maxTurns,
        lastSeqOut: 0,
        lastSeqIn: 0,
        createdAt: now,
        updatedAt: now,
      }
    } else if (envelope.seq <= thread.lastSeqIn) {
      return {
        ok: false,
        envelopeId: envelope.id,
        error: `Stale or replayed seq ${envelope.seq} (lastSeqIn=${thread.lastSeqIn})`,
      }
    }

    let nextState = thread.state
    let pendingApproval: ApprovalRequest | null = null

    if (envelope.intent === 'close') {
      nextState = 'closed'
    } else if (envelope.intent === 'pause') {
      nextState = 'awaiting_human'
    } else if (envelope.intent === 'commit' && thread.state !== 'human_takeover') {
      nextState = 'awaiting_human'
      pendingApproval = {
        id: crypto.randomUUID(),
        threadId: thread.id,
        reason: `Peer requested commitment (${envelope.authorMode}-signed)`,
        proposedIntent: 'commit',
        proposedText: envelope.text,
        proposal: envelope.proposal,
        status: 'pending',
        createdAt: now,
      }
    } else if (
      envelope.budget.turn >= thread.maxTurns &&
      thread.state === 'negotiating'
    ) {
      nextState = 'awaiting_human'
      pendingApproval = {
        id: crypto.randomUUID(),
        threadId: thread.id,
        reason: `Peer reached turn budget (${envelope.budget.turn}/${thread.maxTurns})`,
        proposedIntent: envelope.intent,
        proposedText: envelope.text,
        proposal: envelope.proposal,
        status: 'pending',
        createdAt: now,
      }
    }

    const updatedThread: ThreadRecord = {
      ...thread,
      state: nextState,
      turn: Math.max(thread.turn, envelope.budget.turn),
      lastSeqIn: envelope.seq,
      updatedAt: now,
    }
    this.ctx.store.upsertThread(updatedThread)

    const stored: StoredMessage = {
      id: envelope.id,
      threadId: envelope.threadId,
      direction: 'inbound',
      seq: envelope.seq,
      senderId: envelope.senderId,
      authorMode: envelope.authorMode,
      intent: envelope.intent,
      text: envelope.text,
      proposal: envelope.proposal,
      budget: envelope.budget,
      signature: envelope.signature,
      verified: true,
      timestamp: envelope.timestamp,
    }
    this.ctx.store.insertMessage(stored)

    if (pendingApproval) {
      this.ctx.store.insertApproval(pendingApproval)
      this.ctx.emit('im/approval-requested', pendingApproval, updatedThread)
    }

    this.ctx.emit('im/message', stored, updatedThread)
    this.ctx.emit('im/thread-updated', updatedThread)

    return {
      ok: true,
      envelopeId: envelope.id,
    }
  }
}
