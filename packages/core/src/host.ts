import path from 'node:path'
import { Context } from 'cordis'
import { IdentityService } from './identity.js'
import { loadOrCreateKeystore, type TransportSeedHandle } from './keystore.js'
import { StoreService } from './store.js'

export interface CreateAimHostOptions {
  /** Directory to persist identity.json and aim.db. Omit for in-memory ephemeral test node. */
  dataDir?: string
  /** Optional explicit SQLite dbPath override. Defaults to <dataDir>/aim.db or :memory:. */
  dbPath?: string
}

export interface AimHost {
  ctx: Context
  nodeId: string
  transportSeedHandle: TransportSeedHandle
  dispose(): Promise<void>
}

export async function createAimHost(options: CreateAimHostOptions = {}): Promise<AimHost> {
  const keystore = await loadOrCreateKeystore(options.dataDir)
  const dbPath =
    options.dbPath ?? (options.dataDir ? path.join(options.dataDir, 'aim.db') : ':memory:')

  const ctx = new Context()
  await ctx.use(IdentityService, { keystore })
  await ctx.use(StoreService, { dbPath })

  return {
    ctx,
    nodeId: keystore.nodeId,
    transportSeedHandle: keystore.transportSeedHandle,
    async dispose() {
      await ctx.fiber.dispose()
    },
  }
}
