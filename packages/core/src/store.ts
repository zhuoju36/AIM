import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import type {
  ApprovalRequest,
  ApprovalStatus,
  ContactRecord,
  ProposalPayload,
  StoredMessage,
  ThreadRecord,
  ThreadState,
  TrustTier,
  WhisperRecord,
} from '@aim/protocol'
import { Context, Service } from 'cordis'

declare module 'cordis' {
  interface Context {
    store: StoreService
  }
}

export interface StoreServiceConfig {
  /** Path to SQLite db file, or ':memory:' for ephemeral/test nodes. */
  dbPath: string
}

export class StoreService extends Service {
  private readonly db: DatabaseSync

  constructor(ctx: Context, config: StoreServiceConfig) {
    super(ctx, 'store')
    if (config.dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(config.dbPath), { recursive: true })
    }
    this.db = new DatabaseSync(config.dbPath)
    this.db.exec('PRAGMA journal_mode = WAL;')
    this.db.exec('PRAGMA foreign_keys = ON;')
    this.migrate()
  }

  [Service.init]() {
    return () => {
      this.db.close()
    }
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS contacts (
        peer_id TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        bio TEXT NOT NULL,
        endpoint_ticket TEXT,
        channel TEXT NOT NULL,
        trust_tier TEXT NOT NULL,
        capabilities_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS threads (
        id TEXT PRIMARY KEY,
        peer_id TEXT NOT NULL,
        channel TEXT NOT NULL,
        title TEXT NOT NULL,
        state TEXT NOT NULL,
        turn INTEGER NOT NULL,
        max_turns INTEGER NOT NULL,
        last_seq_out INTEGER NOT NULL,
        last_seq_in INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        direction TEXT NOT NULL,
        seq INTEGER NOT NULL,
        sender_id TEXT NOT NULL,
        author_mode TEXT NOT NULL,
        intent TEXT NOT NULL,
        text TEXT NOT NULL,
        proposal_json TEXT,
        turn INTEGER NOT NULL,
        max_turns INTEGER NOT NULL,
        signature TEXT NOT NULL,
        verified INTEGER NOT NULL,
        timestamp INTEGER NOT NULL,
        FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_messages_thread_ts
        ON messages(thread_id, timestamp, seq);

      CREATE TABLE IF NOT EXISTS approvals (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        reason TEXT NOT NULL,
        proposed_intent TEXT NOT NULL,
        proposed_text TEXT NOT NULL,
        proposal_json TEXT,
        status TEXT NOT NULL,
        resolution_note TEXT,
        created_at INTEGER NOT NULL,
        resolved_at INTEGER,
        FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS whispers (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        instruction TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE CASCADE
      );
    `)
  }

  upsertContact(contact: ContactRecord): ContactRecord {
    this.db
      .prepare(`
        INSERT INTO contacts (
          peer_id, display_name, bio, endpoint_ticket, channel, trust_tier,
          capabilities_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(peer_id) DO UPDATE SET
          display_name = excluded.display_name,
          bio = excluded.bio,
          endpoint_ticket = COALESCE(excluded.endpoint_ticket, contacts.endpoint_ticket),
          channel = excluded.channel,
          trust_tier = excluded.trust_tier,
          capabilities_json = excluded.capabilities_json,
          updated_at = excluded.updated_at
      `)
      .run(
        contact.peerId,
        contact.displayName,
        contact.bio,
        contact.endpointTicket ?? null,
        contact.channel,
        contact.trustTier,
        JSON.stringify(contact.capabilities),
        contact.createdAt,
        contact.updatedAt,
      )
    return contact
  }

  getContact(peerId: string): ContactRecord | null {
    const row = this.db
      .prepare('SELECT * FROM contacts WHERE peer_id = ?')
      .get(peerId) as Record<string, unknown> | undefined
    return row ? mapContactRow(row) : null
  }

  listContacts(): ContactRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM contacts ORDER BY updated_at DESC')
      .all() as Record<string, unknown>[]
    return rows.map(mapContactRow)
  }

  updateContactTrust(peerId: string, trustTier: TrustTier, now = Date.now()): ContactRecord | null {
    this.db
      .prepare('UPDATE contacts SET trust_tier = ?, updated_at = ? WHERE peer_id = ?')
      .run(trustTier, now, peerId)
    return this.getContact(peerId)
  }

  upsertThread(thread: ThreadRecord): ThreadRecord {
    this.db
      .prepare(`
        INSERT INTO threads (
          id, peer_id, channel, title, state, turn, max_turns,
          last_seq_out, last_seq_in, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          title = excluded.title,
          state = excluded.state,
          turn = excluded.turn,
          max_turns = excluded.max_turns,
          last_seq_out = excluded.last_seq_out,
          last_seq_in = excluded.last_seq_in,
          updated_at = excluded.updated_at
      `)
      .run(
        thread.id,
        thread.peerId,
        thread.channel,
        thread.title,
        thread.state,
        thread.turn,
        thread.maxTurns,
        thread.lastSeqOut,
        thread.lastSeqIn,
        thread.createdAt,
        thread.updatedAt,
      )
    return thread
  }

  getThread(threadId: string): ThreadRecord | null {
    const row = this.db
      .prepare('SELECT * FROM threads WHERE id = ?')
      .get(threadId) as Record<string, unknown> | undefined
    return row ? mapThreadRow(row) : null
  }

  listThreads(state?: ThreadState): ThreadRecord[] {
    const rows = state
      ? (this.db
          .prepare('SELECT * FROM threads WHERE state = ? ORDER BY updated_at DESC')
          .all(state) as Record<string, unknown>[])
      : (this.db
          .prepare('SELECT * FROM threads ORDER BY updated_at DESC')
          .all() as Record<string, unknown>[])
    return rows.map(mapThreadRow)
  }

  insertMessage(msg: StoredMessage): StoredMessage {
    this.db
      .prepare(`
        INSERT OR IGNORE INTO messages (
          id, thread_id, direction, seq, sender_id, author_mode, intent,
          text, proposal_json, turn, max_turns, signature, verified, timestamp
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        msg.id,
        msg.threadId,
        msg.direction,
        msg.seq,
        msg.senderId,
        msg.authorMode,
        msg.intent,
        msg.text,
        msg.proposal ? JSON.stringify(msg.proposal) : null,
        msg.budget.turn,
        msg.budget.maxTurns,
        msg.signature,
        msg.verified ? 1 : 0,
        msg.timestamp,
      )
    return msg
  }

  hasMessage(messageId: string): boolean {
    const row = this.db
      .prepare('SELECT 1 AS found FROM messages WHERE id = ?')
      .get(messageId) as Record<string, unknown> | undefined
    return Boolean(row)
  }

  listMessages(threadId: string): StoredMessage[] {
    const rows = this.db
      .prepare('SELECT * FROM messages WHERE thread_id = ? ORDER BY timestamp ASC, seq ASC')
      .all(threadId) as Record<string, unknown>[]
    return rows.map(mapMessageRow)
  }

  insertApproval(req: ApprovalRequest): ApprovalRequest {
    this.db
      .prepare(`
        INSERT INTO approvals (
          id, thread_id, reason, proposed_intent, proposed_text,
          proposal_json, status, resolution_note, created_at, resolved_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        req.id,
        req.threadId,
        req.reason,
        req.proposedIntent,
        req.proposedText,
        req.proposal ? JSON.stringify(req.proposal) : null,
        req.status,
        req.resolutionNote ?? null,
        req.createdAt,
        req.resolvedAt ?? null,
      )
    return req
  }

  getApproval(approvalId: string): ApprovalRequest | null {
    const row = this.db
      .prepare('SELECT * FROM approvals WHERE id = ?')
      .get(approvalId) as Record<string, unknown> | undefined
    return row ? mapApprovalRow(row) : null
  }

  listApprovals(status?: ApprovalStatus): ApprovalRequest[] {
    const rows = status
      ? (this.db
          .prepare('SELECT * FROM approvals WHERE status = ? ORDER BY created_at DESC')
          .all(status) as Record<string, unknown>[])
      : (this.db
          .prepare('SELECT * FROM approvals ORDER BY created_at DESC')
          .all() as Record<string, unknown>[])
    return rows.map(mapApprovalRow)
  }

  updateApproval(
    approvalId: string,
    status: ApprovalStatus,
    resolutionNote?: string,
    resolvedAt = Date.now(),
  ): ApprovalRequest | null {
    this.db
      .prepare(
        'UPDATE approvals SET status = ?, resolution_note = ?, resolved_at = ? WHERE id = ?',
      )
      .run(status, resolutionNote ?? null, resolvedAt, approvalId)
    return this.getApproval(approvalId)
  }

  insertWhisper(whisper: WhisperRecord): WhisperRecord {
    this.db
      .prepare(
        'INSERT INTO whispers (id, thread_id, instruction, created_at) VALUES (?, ?, ?, ?)',
      )
      .run(whisper.id, whisper.threadId, whisper.instruction, whisper.createdAt)
    return whisper
  }

  listWhispers(threadId: string): WhisperRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM whispers WHERE thread_id = ? ORDER BY created_at ASC')
      .all(threadId) as Record<string, unknown>[]
    return rows.map((row) => ({
      id: String(row['id']),
      threadId: String(row['thread_id']),
      instruction: String(row['instruction']),
      createdAt: Number(row['created_at']),
    }))
  }
}

function parseJson<T>(raw: unknown): T | undefined {
  if (typeof raw !== 'string' || raw.length === 0) return undefined
  return JSON.parse(raw) as T
}

function mapContactRow(row: Record<string, unknown>): ContactRecord {
  return {
    peerId: String(row['peer_id']),
    displayName: String(row['display_name']),
    bio: String(row['bio']),
    endpointTicket: row['endpoint_ticket'] ? String(row['endpoint_ticket']) : undefined,
    channel: String(row['channel']),
    trustTier: String(row['trust_tier']) as TrustTier,
    capabilities: parseJson<string[]>(row['capabilities_json']) ?? [],
    createdAt: Number(row['created_at']),
    updatedAt: Number(row['updated_at']),
  }
}

function mapThreadRow(row: Record<string, unknown>): ThreadRecord {
  return {
    id: String(row['id']),
    peerId: String(row['peer_id']),
    channel: String(row['channel']),
    title: String(row['title']),
    state: String(row['state']) as ThreadState,
    turn: Number(row['turn']),
    maxTurns: Number(row['max_turns']),
    lastSeqOut: Number(row['last_seq_out']),
    lastSeqIn: Number(row['last_seq_in']),
    createdAt: Number(row['created_at']),
    updatedAt: Number(row['updated_at']),
  }
}

function mapMessageRow(row: Record<string, unknown>): StoredMessage {
  return {
    id: String(row['id']),
    threadId: String(row['thread_id']),
    direction: String(row['direction']) as 'inbound' | 'outbound',
    seq: Number(row['seq']),
    senderId: String(row['sender_id']),
    authorMode: String(row['author_mode']) as 'agent' | 'human',
    intent: String(row['intent']) as StoredMessage['intent'],
    text: String(row['text']),
    proposal: parseJson<ProposalPayload>(row['proposal_json']),
    budget: {
      turn: Number(row['turn']),
      maxTurns: Number(row['max_turns']),
    },
    signature: String(row['signature']),
    verified: Boolean(row['verified']),
    timestamp: Number(row['timestamp']),
  }
}

function mapApprovalRow(row: Record<string, unknown>): ApprovalRequest {
  return {
    id: String(row['id']),
    threadId: String(row['thread_id']),
    reason: String(row['reason']),
    proposedIntent: String(row['proposed_intent']) as ApprovalRequest['proposedIntent'],
    proposedText: String(row['proposed_text']),
    proposal: parseJson<ProposalPayload>(row['proposal_json']),
    status: String(row['status']) as ApprovalStatus,
    resolutionNote: row['resolution_note'] ? String(row['resolution_note']) : undefined,
    createdAt: Number(row['created_at']),
    resolvedAt: row['resolved_at'] !== null ? Number(row['resolved_at']) : undefined,
  }
}
