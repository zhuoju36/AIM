import type { AgentCard, AgentIMEnvelope, EnvelopeIntent } from './types.js'

const VALID_INTENTS: ReadonlySet<EnvelopeIntent> = new Set([
  'knock',
  'chat',
  'propose',
  'counter',
  'commit',
  'pause',
  'close',
])

function normalizeValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return value
  }
  if (Array.isArray(value)) {
    return value.map((item) => (item === undefined ? null : normalizeValue(item)))
  }
  const obj = value as Record<string, unknown>
  const sorted: Record<string, unknown> = {}
  for (const key of Object.keys(obj).sort()) {
    const child = obj[key]
    if (child !== undefined) {
      sorted[key] = normalizeValue(child)
    }
  }
  return sorted
}

/**
 * Deterministic canonical JSON serialization for Ed25519 signing and verification.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(normalizeValue(value))
}

export function stripEnvelopeSignature(envelope: AgentIMEnvelope): Omit<AgentIMEnvelope, 'signature'> {
  const { signature: _sig, ...unsigned } = envelope
  return unsigned
}

export function stripCardSignature(card: AgentCard): Omit<AgentCard, 'signature'> {
  const { signature: _sig, ...unsigned } = card
  return unsigned
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isValidEnvelope(value: unknown): value is AgentIMEnvelope {
  if (!isPlainRecord(value)) return false
  if (value['version'] !== '1.0') return false
  if (typeof value['id'] !== 'string' || value['id'].length === 0) return false
  if (typeof value['threadId'] !== 'string' || value['threadId'].length === 0) return false
  if (typeof value['seq'] !== 'number' || !Number.isInteger(value['seq']) || value['seq'] < 0) {
    return false
  }
  if (typeof value['timestamp'] !== 'number' || !Number.isFinite(value['timestamp'])) return false
  if (typeof value['senderId'] !== 'string' || value['senderId'].length === 0) return false
  if (value['authorMode'] !== 'agent' && value['authorMode'] !== 'human') return false
  if (typeof value['intent'] !== 'string' || !VALID_INTENTS.has(value['intent'] as EnvelopeIntent)) {
    return false
  }
  if (typeof value['text'] !== 'string') return false
  if (typeof value['signature'] !== 'string' || value['signature'].length === 0) return false

  const budget = value['budget']
  if (!isPlainRecord(budget)) return false
  if (
    typeof budget['turn'] !== 'number' ||
    typeof budget['maxTurns'] !== 'number' ||
    !Number.isInteger(budget['turn']) ||
    !Number.isInteger(budget['maxTurns']) ||
    budget['turn'] < 0 ||
    budget['maxTurns'] <= 0
  ) {
    return false
  }

  if (value['proposal'] !== undefined) {
    if (!isPlainRecord(value['proposal'])) return false
    if (typeof value['proposal']['schema'] !== 'string') return false
    if (!isPlainRecord(value['proposal']['data'])) return false
  }

  return true
}

export function isValidAgentCard(value: unknown): value is AgentCard {
  if (!isPlainRecord(value)) return false
  if (value['version'] !== '1.0') return false
  if (typeof value['nodeId'] !== 'string' || value['nodeId'].length === 0) return false
  if (typeof value['displayName'] !== 'string') return false
  if (typeof value['bio'] !== 'string') return false
  if (!Array.isArray(value['capabilities'])) return false
  if (typeof value['createdAt'] !== 'number' || !Number.isFinite(value['createdAt'])) return false
  if (typeof value['signature'] !== 'string' || value['signature'].length === 0) return false
  return true
}
