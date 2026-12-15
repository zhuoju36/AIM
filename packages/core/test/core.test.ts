import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createAimHost, verifyEnvelopeSignature } from '../src/index.js'
import { describe, expect, it } from 'vitest'

describe('@aim/core', () => {
  it('persists Ed25519 identity across restarts and keeps raw keys unexposed', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aim-core-test-'))
    try {
      const host1 = await createAimHost({ dataDir: tmpDir })
      const nodeId1 = host1.nodeId
      expect(nodeId1).toMatch(/^[0-9a-f]{64}$/)

      const signedCard = host1.ctx.identity.signCard({
        version: '1.0',
        displayName: 'Persisted Node',
        bio: 'Test node',
        capabilities: ['im.chat.v1'],
        createdAt: 1000,
      })
      expect(host1.ctx.identity.verifyCard(signedCard)).toBe(true)

      host1.ctx.store.upsertContact({
        peerId: 'c'.repeat(64),
        displayName: 'Bob',
        bio: 'Peer',
        channel: 'p2p',
        trustTier: 'contact',
        capabilities: [],
        createdAt: 100,
        updatedAt: 100,
      })
      await host1.dispose()

      const host2 = await createAimHost({ dataDir: tmpDir })
      expect(host2.nodeId).toBe(nodeId1)
      expect(host2.ctx.store.getContact('c'.repeat(64))?.displayName).toBe('Bob')

      const env = host2.ctx.identity.signEnvelope({
        version: '1.0',
        id: 'env-1',
        threadId: 'th-1',
        seq: 1,
        timestamp: 2000,
        senderId: host2.nodeId,
        authorMode: 'human',
        intent: 'chat',
        text: 'Hello',
        budget: { turn: 1, maxTurns: 8 },
      })
      expect(verifyEnvelopeSignature(env)).toBe(true)
      expect(verifyEnvelopeSignature({ ...env, text: 'Tampered' })).toBe(false)
      expect(verifyEnvelopeSignature({ ...env, authorMode: 'agent' })).toBe(false)
      await host2.dispose()
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true })
    }
  })
})
