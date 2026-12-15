import {
  canonicalJson,
  isValidAgentCard,
  isValidEnvelope,
  stripCardSignature,
  stripEnvelopeSignature,
  type AgentCard,
  type AgentIMEnvelope,
  type UnsignedAgentCard,
  type UnsignedEnvelope,
} from '@aim/protocol'
import { Context, Service } from 'cordis'
import { type NodeKeystore, verifyEd25519Signature } from './keystore.js'

declare module 'cordis' {
  interface Context {
    identity: IdentityService
  }
}

export interface IdentityServiceConfig {
  keystore: NodeKeystore
}

export function verifyEnvelopeSignature(envelope: AgentIMEnvelope): boolean {
  if (!isValidEnvelope(envelope)) return false
  const payload = Buffer.from(canonicalJson(stripEnvelopeSignature(envelope)), 'utf8')
  return verifyEd25519Signature(envelope.senderId, payload, envelope.signature)
}

export function verifyCardSignature(card: AgentCard): boolean {
  if (!isValidAgentCard(card)) return false
  const payload = Buffer.from(canonicalJson(stripCardSignature(card)), 'utf8')
  return verifyEd25519Signature(card.nodeId, payload, card.signature)
}

/**
 * Cordis Identity Service.
 * Intentionally never exposes raw private key material to sibling/community plugins.
 */
export class IdentityService extends Service {
  readonly nodeId: string
  private readonly keystore: NodeKeystore

  constructor(ctx: Context, config: IdentityServiceConfig) {
    super(ctx, 'identity')
    this.keystore = config.keystore
    this.nodeId = config.keystore.nodeId
  }

  signEnvelope(unsigned: UnsignedEnvelope): AgentIMEnvelope {
    if (unsigned.senderId !== this.nodeId) {
      throw new Error(
        `Cannot sign envelope for mismatched senderId ${unsigned.senderId} (local nodeId: ${this.nodeId})`,
      )
    }
    const payload = Buffer.from(canonicalJson(unsigned), 'utf8')
    const signature = this.keystore.sign(payload)
    return {
      ...unsigned,
      signature,
    }
  }

  verifyEnvelope(envelope: AgentIMEnvelope): boolean {
    return verifyEnvelopeSignature(envelope)
  }

  signCard(unsigned: Omit<UnsignedAgentCard, 'nodeId'>): AgentCard {
    const base: UnsignedAgentCard = {
      ...unsigned,
      nodeId: this.nodeId,
    }
    const payload = Buffer.from(canonicalJson(base), 'utf8')
    const signature = this.keystore.sign(payload)
    return {
      ...base,
      signature,
    }
  }

  verifyCard(card: AgentCard): boolean {
    return verifyCardSignature(card)
  }
}
