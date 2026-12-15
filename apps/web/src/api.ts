import type {
  AISettingsMasked,
  ApprovalRequest,
  ContactRecord,
  NodeInfo,
  ThreadDetail,
  ThreadRecord,
  TrustTier,
} from './types'

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  })
  const data = (await res.json()) as T & { error?: string }
  if (!res.ok) {
    throw new Error(data.error ?? `Request failed: ${res.status}`)
  }
  return data
}

export const api = {
  getNode: () => request<NodeInfo>('/api/node'),
  listContacts: () => request<ContactRecord[]>('/api/contacts'),
  addContact: (payload: Record<string, unknown>) =>
    request<ContactRecord>('/api/contacts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  setTrustTier: (peerId: string, trustTier: TrustTier) =>
    request<ContactRecord>(`/api/contacts/${encodeURIComponent(peerId)}/trust`, {
      method: 'PATCH',
      body: JSON.stringify({ trustTier }),
    }),
  listThreads: () => request<ThreadRecord[]>('/api/threads'),
  createThread: (peerId: string, title: string) =>
    request<ThreadRecord>('/api/threads', {
      method: 'POST',
      body: JSON.stringify({ peerId, title }),
    }),
  getThread: (id: string) => request<ThreadDetail>(`/api/threads/${encodeURIComponent(id)}`),
  sendMessage: (id: string, text: string, intent = 'chat') =>
    request<unknown>(`/api/threads/${encodeURIComponent(id)}/messages`, {
      method: 'POST',
      body: JSON.stringify({ text, authorMode: 'human', intent }),
    }),
  takeover: (id: string) =>
    request<ThreadRecord>(`/api/threads/${encodeURIComponent(id)}/takeover`, { method: 'POST' }),
  release: (id: string) =>
    request<ThreadRecord>(`/api/threads/${encodeURIComponent(id)}/release`, { method: 'POST' }),
  aiStep: (id: string) =>
    request<unknown>(`/api/threads/${encodeURIComponent(id)}/ai-step`, { method: 'POST' }),
  sendWhisper: (id: string, instruction: string) =>
    request<unknown>(`/api/threads/${encodeURIComponent(id)}/whispers`, {
      method: 'POST',
      body: JSON.stringify({ instruction }),
    }),
  listApprovals: () => request<ApprovalRequest[]>('/api/approvals'),
  resolveApproval: (
    id: string,
    decision: 'approved' | 'rejected',
    options?: { overrideText?: string; note?: string },
  ) =>
    request<unknown>(`/api/approvals/${encodeURIComponent(id)}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ decision, ...options }),
    }),
  updateAISettings: (patch: Record<string, unknown>) =>
    request<AISettingsMasked>('/api/ai/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),
}
