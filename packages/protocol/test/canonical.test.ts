import { canonicalJson, isValidAgentCard, isValidEnvelope } from '../src/index.js'
import { describe, expect, it } from 'vitest'

describe('@aim/protocol', () => {
  it('produces deterministic canonical JSON regardless of key order', () => {
    const a = { z: 1, a: { d: 4, b: undefined, c: [1, undefined, { y: 2, x: 1 }] } }
    const b = { a: { c: [1, undefined, { x: 1, y: 2 }], d: 4 }, z: 1 }
    expect(canonicalJson(a)).toBe(canonicalJson(b))
    expect(canonicalJson(a)).toBe('{"a":{"c":[1,null,{"x":1,"y":2}],"d":4},"z":1}')
  })

  it('validates AgentIMEnvelope and rejects malformed shapes', () => {
    const valid = {
      version: '1.0',
      id: 'msg-1',
      threadId: 'thread-1',
      seq: 1,
      timestamp: Date.now(),
      senderId: 'a'.repeat(64),
      authorMode: 'agent',
      intent: 'propose',
      text: 'How about Thursday 14:00?',
      proposal: {
        schema: 'meeting.slot.v1',
        data: { start: '2026-12-17T14:00:00Z' },
      },
      budget: { turn: 1, maxTurns: 10 },
      signature: 'sig-base64',
    }
    expect(isValidEnvelope(valid)).toBe(true)
    expect(isValidEnvelope({ ...valid, authorMode: 'bot' })).toBe(false)
    expect(isValidEnvelope({ ...valid, budget: { turn: 1, maxTurns: 0 } })).toBe(false)
    expect(isValidEnvelope({ ...valid, intent: 'hack' })).toBe(false)
  })

  it('validates AgentCard payloads', () => {
    expect(
      isValidAgentCard({
        version: '1.0',
        nodeId: 'b'.repeat(64),
        displayName: 'Alice Agent',
        bio: 'Scheduling assistant',
        capabilities: ['im.chat.v1'],
        createdAt: 1700000000000,
        signature: 'sig',
      }),
    ).toBe(true)
    expect(isValidAgentCard({ version: '2.0' })).toBe(false)
  })
})
