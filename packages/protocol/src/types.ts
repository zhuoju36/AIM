export type AuthorMode = 'agent' | 'human'

export type EnvelopeIntent =
  | 'knock'
  | 'chat'
  | 'propose'
  | 'counter'
  | 'commit'
  | 'pause'
  | 'close'

export type ThreadState =
  | 'negotiating'
  | 'awaiting_human'
  | 'human_takeover'
  | 'committed'
  | 'closed'

export type TrustTier = 'stranger' | 'contact' | 'trusted' | 'blocked'

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'expired'

export interface ProposalPayload {
  schema: string
  data: Record<string, unknown>
  replacesProposalId?: string
}

export interface TurnBudget {
  turn: number
  maxTurns: number
}

export interface AgentIMEnvelope {
  version: '1.0'
  id: string
  threadId: string
  seq: number
  timestamp: number
  senderId: string
  authorMode: AuthorMode
  intent: EnvelopeIntent
  text: string
  proposal?: ProposalPayload
  budget: TurnBudget
  signature: string
}

export type UnsignedEnvelope = Omit<AgentIMEnvelope, 'signature'>

export interface AgentCard {
  version: '1.0'
  nodeId: string
  displayName: string
  bio: string
  endpointTicket?: string
  capabilities: string[]
  createdAt: number
  signature: string
}

export type UnsignedAgentCard = Omit<AgentCard, 'signature'>

export interface WireAck {
  ok: boolean
  envelopeId: string
  error?: string
}

export interface ContactRecord {
  peerId: string
  displayName: string
  bio: string
  endpointTicket?: string
  channel: string
  trustTier: TrustTier
  capabilities: string[]
  createdAt: number
  updatedAt: number
}

export interface ThreadRecord {
  id: string
  peerId: string
  channel: string
  title: string
  state: ThreadState
  turn: number
  maxTurns: number
  lastSeqOut: number
  lastSeqIn: number
  createdAt: number
  updatedAt: number
}

export interface StoredMessage {
  id: string
  threadId: string
  direction: 'inbound' | 'outbound'
  seq: number
  senderId: string
  authorMode: AuthorMode
  intent: EnvelopeIntent
  text: string
  proposal?: ProposalPayload
  budget: TurnBudget
  signature: string
  verified: boolean
  timestamp: number
}

export interface ApprovalRequest {
  id: string
  threadId: string
  reason: string
  proposedIntent: EnvelopeIntent
  proposedText: string
  proposal?: ProposalPayload
  status: ApprovalStatus
  resolutionNote?: string
  createdAt: number
  resolvedAt?: number
}

export interface WhisperRecord {
  id: string
  threadId: string
  instruction: string
  createdAt: number
}
