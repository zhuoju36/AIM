import type {
  ContactRecord,
  ProposalPayload,
  StoredMessage,
  ThreadRecord,
  WhisperRecord,
} from '@aim/protocol'

export interface LLMMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface LLMCompletionOptions {
  model: string
  temperature: number
  jsonMode?: boolean
  signal?: AbortSignal
}

export interface LLMProvider {
  readonly id: string
  complete(messages: LLMMessage[], options: LLMCompletionOptions): Promise<string>
}

export type PrivacyPolicyLevel = 'allow' | 'summary_only' | 'require_approval' | 'deny'

export interface PrivacyRule {
  topic: string
  policy: PrivacyPolicyLevel
  guidance: string
}

export interface AISettings {
  enabled: boolean
  autoReply: boolean
  displayName: string
  persona: string
  providerType: 'openai-compatible' | 'custom'
  baseUrl: string
  apiKey?: string
  model: string
  temperature: number
  requireApprovalOnProposal: boolean
  privacyRules: PrivacyRule[]
  /** Explicit secret/sensitive phrases blocked from outbound agent messages by DLP guard. */
  sensitiveTerms?: string[]
}

export interface MaskedAISettings extends Omit<AISettings, 'apiKey'> {
  hasApiKey: boolean
  apiKeyPreview?: string
}

export interface PromptAssemblyContext {
  thread: ThreadRecord
  contact: ContactRecord | null
  messages: StoredMessage[]
  whispers: WhisperRecord[]
  settings: AISettings
  /** Per-inference random nonce used to isolate untrusted peer boundaries. */
  boundaryNonce: string
}

export interface PromptSection {
  name: string
  order: number
  render: (context: PromptAssemblyContext) => string | null | undefined
}

export type AgentDecisionAction =
  | 'reply'
  | 'propose'
  | 'counter'
  | 'request_approval'
  | 'commit'
  | 'close'
  | 'pass'

export interface AgentTurnDecision {
  action: AgentDecisionAction
  text: string
  proposal?: ProposalPayload
  reason?: string
}

export interface AgentTurnOutcome {
  executed: boolean
  skippedReason?: string
  decision?: AgentTurnDecision
  sent?: boolean
  approvalRequestedId?: string
}
