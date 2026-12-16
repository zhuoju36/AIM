export type AuthorMode = 'agent' | 'human'
export type ThreadState =
  | 'negotiating'
  | 'awaiting_human'
  | 'human_takeover'
  | 'committed'
  | 'closed'
export type TrustTier = 'stranger' | 'contact' | 'trusted' | 'blocked'
export type PrivacyPolicyLevel = 'allow' | 'summary_only' | 'require_approval' | 'deny'

export interface ProposalPayload {
  schema: string
  data: Record<string, unknown>
  replacesProposalId?: string
}

export interface PrivacyRule {
  topic: string
  policy: PrivacyPolicyLevel
  guidance: string
}

export interface AISettingsMasked {
  enabled: boolean
  autoReply: boolean
  displayName: string
  persona: string
  providerType: 'openai-compatible' | 'custom'
  baseUrl: string
  model: string
  temperature: number
  requireApprovalOnProposal: boolean
  privacyRules: PrivacyRule[]
  sensitiveTerms?: string[]
  hasApiKey: boolean
  apiKeyPreview?: string
}

export interface NodeInfo {
  nodeId: string
  ticket?: string
  channels: string[]
  card: Record<string, unknown>
  aiMounted: boolean
  aiSettings: AISettingsMasked | null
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
  intent: string
  text: string
  proposal?: ProposalPayload
  budget: { turn: number; maxTurns: number }
  verified: boolean
  timestamp: number
}

export interface ApprovalRequest {
  id: string
  threadId: string
  reason: string
  proposedIntent: string
  proposedText: string
  proposal?: ProposalPayload
  status: 'pending' | 'approved' | 'rejected' | 'expired'
  createdAt: number
}

export interface WhisperRecord {
  id: string
  threadId: string
  instruction: string
  createdAt: number
}

export interface ThreadDetail {
  thread: ThreadRecord
  contact: ContactRecord | null
  messages: StoredMessage[]
  whispers: WhisperRecord[]
  approvals: ApprovalRequest[]
}
