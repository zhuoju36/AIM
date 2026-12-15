import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex')
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')

export interface NodeKeystore {
  readonly nodeId: string
  sign(payload: Uint8Array): string
  /**
   * Scoped capability passed only during host initialization to transport plugins
   * that derive their QUIC endpoint identity from the same Ed25519 seed.
   */
  readonly transportSeedHandle: TransportSeedHandle
}

export interface TransportSeedHandle {
  withSeedBytes<T>(fn: (seedBytes: number[]) => T | Promise<T>): Promise<T>
}

interface StoredIdentityFile {
  version: 1
  seedHex: string
}

function keyPairFromSeed(seed: Buffer): {
  nodeId: string
  privateKey: crypto.KeyObject
} {
  if (seed.length !== 32) {
    throw new Error(`Expected 32-byte Ed25519 seed, got ${seed.length}`)
  }
  const pkcs8Der = Buffer.concat([ED25519_PKCS8_PREFIX, seed])
  const privateKey = crypto.createPrivateKey({
    key: pkcs8Der,
    format: 'der',
    type: 'pkcs8',
  })
  const publicKey = crypto.createPublicKey(privateKey)
  const spkiDer = publicKey.export({ format: 'der', type: 'spki' })
  const rawPub = spkiDer.subarray(ED25519_SPKI_PREFIX.length)
  if (rawPub.length !== 32) {
    throw new Error('Unexpected Ed25519 SPKI public key length')
  }
  return {
    nodeId: rawPub.toString('hex'),
    privateKey,
  }
}

export function publicKeyFromNodeId(nodeIdHex: string): crypto.KeyObject {
  const rawPub = Buffer.from(nodeIdHex, 'hex')
  if (rawPub.length !== 32) {
    throw new Error(`Invalid nodeId hex length: expected 64 hex chars, got ${nodeIdHex.length}`)
  }
  const spkiDer = Buffer.concat([ED25519_SPKI_PREFIX, rawPub])
  return crypto.createPublicKey({
    key: spkiDer,
    format: 'der',
    type: 'spki',
  })
}

export function verifyEd25519Signature(
  nodeIdHex: string,
  payload: Uint8Array,
  signatureBase64: string,
): boolean {
  try {
    const publicKey = publicKeyFromNodeId(nodeIdHex)
    const sigBytes = Buffer.from(signatureBase64, 'base64')
    if (sigBytes.length !== 64) return false
    return crypto.verify(null, payload, publicKey, sigBytes)
  } catch {
    return false
  }
}

export async function loadOrCreateKeystore(dataDir?: string): Promise<NodeKeystore> {
  let seed: Buffer

  if (!dataDir) {
    seed = crypto.randomBytes(32)
  } else {
    await fs.mkdir(dataDir, { recursive: true })
    const filePath = path.join(dataDir, 'identity.json')
    try {
      const raw = await fs.readFile(filePath, 'utf8')
      const parsed = JSON.parse(raw) as Partial<StoredIdentityFile>
      if (parsed.version !== 1 || typeof parsed.seedHex !== 'string') {
        throw new Error('Corrupt identity.json format')
      }
      seed = Buffer.from(parsed.seedHex, 'hex')
      if (seed.length !== 32) {
        throw new Error('Invalid seed length in identity.json')
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (code !== 'ENOENT') {
        throw err
      }
      seed = crypto.randomBytes(32)
      const record: StoredIdentityFile = {
        version: 1,
        seedHex: seed.toString('hex'),
      }
      await fs.writeFile(filePath, JSON.stringify(record, null, 2) + '\n', {
        encoding: 'utf8',
        mode: 0o600,
      })
    }
  }

  const { nodeId, privateKey } = keyPairFromSeed(seed)
  const seedCopy = Buffer.from(seed)

  return {
    nodeId,
    sign(payload: Uint8Array): string {
      return crypto.sign(null, payload, privateKey).toString('base64')
    },
    transportSeedHandle: {
      async withSeedBytes<T>(fn: (seedBytes: number[]) => T | Promise<T>): Promise<T> {
        return await fn(Array.from(seedCopy))
      },
    },
  }
}
