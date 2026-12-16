<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { api } from './api'
import type {
  ApprovalRequest,
  ContactRecord,
  NodeInfo,
  ThreadDetail,
  ThreadRecord,
  TrustTier,
} from './types'

const nodeInfo = ref<NodeInfo | null>(null)
const contacts = ref<ContactRecord[]>([])
const threads = ref<ThreadRecord[]>([])
const approvals = ref<ApprovalRequest[]>([])
const selectedThreadId = ref<string | null>(null)
const threadDetail = ref<ThreadDetail | null>(null)

const sseConnected = ref(false)
const errorBanner = ref<string | null>(null)
const busy = ref(false)

const messageInput = ref('')
const whisperInput = ref('')
const approvalOverrideInput = ref('')

// Modals
const showAddContact = ref(false)
const cardJsonInput = ref('')
const manualPeerId = ref('')
const manualDisplayName = ref('')
const manualTicket = ref('')
const newThreadTitle = ref('Collaboration Thread')

const showAISettings = ref(false)
const aiForm = ref({
  enabled: true,
  autoReply: true,
  displayName: '',
  persona: '',
  baseUrl: '',
  apiKey: '',
  model: '',
  temperature: 0.2,
  requireApprovalOnProposal: false,
  sensitiveTermsText: '',
})

let eventSource: EventSource | null = null

const selectedThread = computed(() => threadDetail.value?.thread ?? null)

async function refreshAll() {
  try {
    const [node, cts, ths, apps] = await Promise.all([
      api.getNode(),
      api.listContacts(),
      api.listThreads(),
      api.listApprovals(),
    ])
    nodeInfo.value = node
    contacts.value = cts
    threads.value = ths
    approvals.value = apps
    if (selectedThreadId.value) {
      threadDetail.value = await api.getThread(selectedThreadId.value)
    } else if (ths.length > 0 && ths[0]) {
      await selectThread(ths[0].id)
    }
  } catch (err) {
    errorBanner.value = err instanceof Error ? err.message : String(err)
  }
}

async function selectThread(id: string) {
  selectedThreadId.value = id
  approvalOverrideInput.value = ''
  try {
    threadDetail.value = await api.getThread(id)
  } catch (err) {
    errorBanner.value = err instanceof Error ? err.message : String(err)
  }
}

async function copyCard() {
  if (!nodeInfo.value) return
  await navigator.clipboard.writeText(JSON.stringify(nodeInfo.value.card, null, 2))
}

async function handleAddContact() {
  busy.value = true
  errorBanner.value = null
  try {
    let contact: ContactRecord
    if (cardJsonInput.value.trim()) {
      const card = JSON.parse(cardJsonInput.value) as Record<string, unknown>
      contact = await api.addContact({ card, trustTier: 'trusted' })
    } else {
      contact = await api.addContact({
        peerId: manualPeerId.value.trim(),
        displayName: manualDisplayName.value.trim(),
        endpointTicket: manualTicket.value.trim() || undefined,
        trustTier: 'contact',
      })
    }
    const created = await api.createThread(contact.peerId, newThreadTitle.value.trim() || 'New Thread')
    showAddContact.value = false
    cardJsonInput.value = ''
    manualPeerId.value = ''
    manualDisplayName.value = ''
    manualTicket.value = ''
    await refreshAll()
    await selectThread(created.id)
  } catch (err) {
    errorBanner.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
  }
}

async function startThreadWithContact(peerId: string, name: string) {
  busy.value = true
  try {
    const th = await api.createThread(peerId, `Sync with ${name}`)
    await refreshAll()
    await selectThread(th.id)
  } catch (err) {
    errorBanner.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
  }
}

async function updateTrust(peerId: string, tier: TrustTier) {
  try {
    await api.setTrustTier(peerId, tier)
    await refreshAll()
  } catch (err) {
    errorBanner.value = err instanceof Error ? err.message : String(err)
  }
}

async function sendHumanMessage() {
  if (!selectedThreadId.value || !messageInput.value.trim()) return
  busy.value = true
  errorBanner.value = null
  try {
    await api.sendMessage(selectedThreadId.value, messageInput.value.trim())
    messageInput.value = ''
    await refreshAll()
  } catch (err) {
    errorBanner.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
  }
}

async function sendWhisperNote() {
  if (!selectedThreadId.value || !whisperInput.value.trim()) return
  busy.value = true
  try {
    await api.sendWhisper(selectedThreadId.value, whisperInput.value.trim())
    whisperInput.value = ''
    await refreshAll()
  } catch (err) {
    errorBanner.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
  }
}

async function handleTakeover() {
  if (!selectedThreadId.value) return
  await api.takeover(selectedThreadId.value)
  await refreshAll()
}

async function handleRelease() {
  if (!selectedThreadId.value) return
  await api.release(selectedThreadId.value)
  await refreshAll()
}

async function handleAIStep() {
  if (!selectedThreadId.value) return
  busy.value = true
  errorBanner.value = null
  try {
    await api.aiStep(selectedThreadId.value)
    await refreshAll()
  } catch (err) {
    errorBanner.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
  }
}

async function handleResolveApproval(id: string, decision: 'approved' | 'rejected') {
  busy.value = true
  errorBanner.value = null
  try {
    await api.resolveApproval(id, decision, {
      overrideText:
        decision === 'approved' && approvalOverrideInput.value.trim()
          ? approvalOverrideInput.value.trim()
          : undefined,
    })
    approvalOverrideInput.value = ''
    await refreshAll()
  } catch (err) {
    errorBanner.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
  }
}

function openAISettings() {
  const s = nodeInfo.value?.aiSettings
  if (s) {
    aiForm.value = {
      enabled: s.enabled,
      autoReply: s.autoReply,
      displayName: s.displayName,
      persona: s.persona,
      baseUrl: s.baseUrl,
      apiKey: '',
      model: s.model,
      temperature: s.temperature,
      requireApprovalOnProposal: s.requireApprovalOnProposal,
      sensitiveTermsText: (s.sensitiveTerms ?? []).join(', '),
    }
  }
  showAISettings.value = true
}

async function saveAISettings() {
  busy.value = true
  errorBanner.value = null
  try {
    const patch: Record<string, unknown> = {
      enabled: aiForm.value.enabled,
      autoReply: aiForm.value.autoReply,
      displayName: aiForm.value.displayName,
      persona: aiForm.value.persona,
      baseUrl: aiForm.value.baseUrl,
      model: aiForm.value.model,
      temperature: Number(aiForm.value.temperature),
      requireApprovalOnProposal: aiForm.value.requireApprovalOnProposal,
      sensitiveTerms: aiForm.value.sensitiveTermsText
        .split(/[\n,，]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    }
    if (aiForm.value.apiKey.trim()) {
      patch['apiKey'] = aiForm.value.apiKey.trim()
    }
    await api.updateAISettings(patch)
    showAISettings.value = false
    await refreshAll()
  } catch (err) {
    errorBanner.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
  }
}

function connectSSE() {
  eventSource = new EventSource('/api/events')
  eventSource.addEventListener('connected', () => {
    sseConnected.value = true
  })
  const onUpdate = () => {
    void refreshAll()
  }
  eventSource.addEventListener('im/message', onUpdate)
  eventSource.addEventListener('im/thread-updated', onUpdate)
  eventSource.addEventListener('im/approval-requested', onUpdate)
  eventSource.addEventListener('im/approval-resolved', onUpdate)
  eventSource.addEventListener('im/whisper', onUpdate)
  eventSource.addEventListener('ai/error', (evt) => {
    const data = JSON.parse((evt as MessageEvent).data) as { error?: string }
    errorBanner.value = `AI Error: ${data.error ?? 'unknown'}`
  })
  eventSource.onerror = () => {
    sseConnected.value = false
  }
}

onMounted(() => {
  void refreshAll()
  connectSSE()
})

onBeforeUnmount(() => {
  eventSource?.close()
})
</script>

<template>
  <div class="app-shell">
    <header class="topbar">
      <div class="brand">
        <span>AIM</span>
        <span class="brand-pill">P2P AI-IM</span>
        <span class="node-meta mono" v-if="nodeInfo">
          ID: {{ nodeInfo.nodeId.slice(0, 12) }}...
        </span>
      </div>
      <div class="node-meta">
        <span class="state-pill" :class="sseConnected ? 'state--committed' : 'state--closed'">
          {{ sseConnected ? 'SSE LIVE' : 'OFFLINE' }}
        </span>
        <button class="btn" @click="copyCard">复制我的 AgentCard</button>
        <button class="btn btn--primary" @click="showAddContact = true">+ 添加联系人 / 新建会话</button>
        <button v-if="nodeInfo?.aiMounted" class="btn" @click="openAISettings">AI 与隐私策略</button>
      </div>
    </header>

    <div v-if="errorBanner" class="toast-err">
      <span>{{ errorBanner }}</span>
      <button class="btn" @click="errorBanner = null">关闭</button>
    </div>

    <div class="workspace">
      <aside class="sidebar">
        <section class="sidebar-section">
          <div class="section-header">
            <span>待你拍板 (Approvals)</span>
            <span class="count-badge">{{ approvals.length }}</span>
          </div>
          <div v-if="approvals.length === 0" style="color: var(--muted); font-size: 12px">
            暂无挂起审批事项
          </div>
          <button
            v-for="app in approvals"
            :key="app.id"
            class="list-item"
            :class="{ active: selectedThreadId === app.threadId }"
            @click="selectThread(app.threadId)"
          >
            <div class="list-item-top">
              <strong style="color: var(--warn)">{{ app.proposedIntent }}</strong>
              <span class="mono" style="font-size: 11px">{{ app.threadId.slice(0, 8) }}</span>
            </div>
            <div style="font-size: 12px; color: var(--text-dim)">{{ app.reason }}</div>
          </button>
        </section>

        <section class="sidebar-section">
          <div class="section-header">
            <span>会话列表 (Threads)</span>
            <span>{{ threads.length }}</span>
          </div>
          <button
            v-for="th in threads"
            :key="th.id"
            class="list-item"
            :class="{ active: selectedThreadId === th.id }"
            @click="selectThread(th.id)"
          >
            <div class="list-item-top">
              <strong>{{ th.title }}</strong>
              <span class="state-pill" :class="`state--${th.state}`">{{ th.state }}</span>
            </div>
            <div class="list-item-top" style="font-size: 11px; color: var(--muted)">
              <span class="mono">{{ th.peerId.slice(0, 10) }}...</span>
              <span>turn {{ th.turn }}/{{ th.maxTurns }}</span>
            </div>
          </button>
        </section>

        <section class="sidebar-section">
          <div class="section-header">
            <span>通讯录 (Contacts)</span>
            <span>{{ contacts.length }}</span>
          </div>
          <div v-for="c in contacts" :key="c.peerId" class="list-item">
            <div class="list-item-top">
              <strong>{{ c.displayName }}</strong>
              <select
                class="select"
                style="padding: 2px 4px; font-size: 11px"
                :value="c.trustTier"
                @change="updateTrust(c.peerId, ($event.target as HTMLSelectElement).value as TrustTier)"
              >
                <option value="stranger">stranger</option>
                <option value="contact">contact</option>
                <option value="trusted">trusted</option>
                <option value="blocked">blocked</option>
              </select>
            </div>
            <div class="list-item-top" style="font-size: 11px; color: var(--muted)">
              <span class="mono">{{ c.peerId.slice(0, 10) }}...</span>
              <button class="btn" style="padding: 2px 6px" @click="startThreadWithContact(c.peerId, c.displayName)">
                发起会话
              </button>
            </div>
          </div>
        </section>
      </aside>

      <main class="main-stage">
        <div v-if="!threadDetail" class="empty-stage">
          <div>
            <p>选择一个会话，或点击右上角「+ 添加联系人」与另一个 AIM 节点建立加密 P2P 协作。</p>
          </div>
        </div>

        <template v-else>
          <div class="thread-header">
            <div>
              <div style="display: flex; align-items: center; gap: 8px">
                <strong>{{ selectedThread?.title }}</strong>
                <span class="state-pill" :class="`state--${selectedThread?.state}`">
                  {{ selectedThread?.state }}
                </span>
              </div>
              <div class="mono" style="font-size: 11px; color: var(--muted); margin-top: 2px">
                Peer: {{ threadDetail.contact?.displayName ?? selectedThread?.peerId }} ·
                Trust: {{ threadDetail.contact?.trustTier ?? 'stranger' }} ·
                Turn {{ selectedThread?.turn }}/{{ selectedThread?.maxTurns }}
              </div>
            </div>

            <div class="thread-controls">
              <button
                v-if="selectedThread?.state === 'negotiating' && nodeInfo?.aiMounted"
                class="btn btn--primary"
                :disabled="busy"
                @click="handleAIStep"
              >
                AI 推进一步
              </button>
              <button
                v-if="selectedThread?.state !== 'human_takeover' && selectedThread?.state !== 'closed'"
                class="btn btn--warn"
                :disabled="busy"
                @click="handleTakeover"
              >
                暂停 AI · 我来接管
              </button>
              <button
                v-if="selectedThread?.state === 'human_takeover' || selectedThread?.state === 'awaiting_human'"
                class="btn btn--ok"
                :disabled="busy"
                @click="handleRelease"
              >
                交回 AI 继续协商
              </button>
            </div>
          </div>

          <div
            v-for="app in threadDetail.approvals"
            :key="app.id"
            class="approval-banner"
          >
            <div class="approval-title">待你拍板 · {{ app.reason }}</div>
            <div style="font-size: 12px; margin-bottom: 6px">
              拟发送意图：<span class="mono">{{ app.proposedIntent }}</span> · 内容：{{ app.proposedText }}
            </div>
            <pre v-if="app.proposal" class="proposal-box">{{ JSON.stringify(app.proposal, null, 2) }}</pre>
            <div class="composer-row" style="margin-top: 8px">
              <input
                v-model="approvalOverrideInput"
                class="input"
                placeholder="可选：批准前修改拟发送文本（留空则按原文 human-signed 发送）"
              />
              <button class="btn btn--ok" :disabled="busy" @click="handleResolveApproval(app.id, 'approved')">
                批准并亲笔签名发送
              </button>
              <button class="btn btn--danger" :disabled="busy" @click="handleResolveApproval(app.id, 'rejected')">
                拒绝并接管
              </button>
            </div>
          </div>

          <div class="messages-scroll">
            <div
              v-for="msg in threadDetail.messages"
              :key="msg.id"
              class="msg-row"
              :class="msg.direction === 'outbound' ? 'msg-row--outbound' : 'msg-row--inbound'"
            >
              <div class="msg-meta">
                <span
                  class="provenance-badge"
                  :class="msg.authorMode === 'human' ? 'provenance--human' : 'provenance--agent'"
                >
                  {{ msg.authorMode === 'human' ? 'HUMAN SIGNED' : 'AI AGENT' }}
                </span>
                <span class="mono">{{ msg.intent }}</span>
                <span>#{{ msg.seq }}</span>
                <span v-if="msg.verified" style="color: var(--ok)">✓ Ed25519</span>
              </div>
              <div class="msg-bubble">
                <div>{{ msg.text }}</div>
                <pre v-if="msg.proposal" class="proposal-box">{{ JSON.stringify(msg.proposal, null, 2) }}</pre>
              </div>
            </div>
          </div>

          <div v-if="threadDetail.whispers.length > 0" class="whispers-strip">
            <strong>悄悄话备忘（仅本地 AI 可见）：</strong>
            <span v-for="w in threadDetail.whispers" :key="w.id" style="margin-right: 12px">
              • {{ w.instruction }}
            </span>
          </div>

          <div class="composer">
            <div class="composer-row">
              <input
                v-model="messageInput"
                class="input"
                placeholder="以【人类本人 (HUMAN SIGNED)】身份直接发言..."
                @keyup.enter="sendHumanMessage"
              />
              <button class="btn btn--ok" :disabled="busy || !messageInput.trim()" @click="sendHumanMessage">
                亲笔发送
              </button>
            </div>
            <div class="composer-row">
              <input
                v-model="whisperInput"
                class="input"
                placeholder="给自己的 AI 发【悄悄话指令】（绝不发给对方，如：底线不少于 10 万）"
                @keyup.enter="sendWhisperNote"
              />
              <button class="btn" :disabled="busy || !whisperInput.trim()" @click="sendWhisperNote">
                发悄悄话
              </button>
            </div>
          </div>
        </template>
      </main>
    </div>

    <!-- Add Contact Modal -->
    <div v-if="showAddContact" class="modal-backdrop" @click.self="showAddContact = false">
      <div class="modal">
        <div class="list-item-top">
          <strong>添加 P2P 联系人并创建会话</strong>
          <button class="btn" @click="showAddContact = false">关闭</button>
        </div>
        <div class="field">
          <label>方式 A：直接粘贴对方节点的 AgentCard JSON（推荐，自动验签与带出连接票据）</label>
          <textarea v-model="cardJsonInput" class="textarea mono" placeholder='{"version":"1.0","nodeId":"...","signature":"..."}' />
        </div>
        <div class="field">
          <label>方式 B：手动填写 Peer NodeId</label>
          <input v-model="manualPeerId" class="input mono" placeholder="64-char hex NodeId" />
        </div>
        <div class="composer-row">
          <input v-model="manualDisplayName" class="input" placeholder="联系人昵称" />
          <input v-model="manualTicket" class="input mono" placeholder="可选：Iroh EndpointTicket" />
        </div>
        <div class="field">
          <label>会话标题</label>
          <input v-model="newThreadTitle" class="input" />
        </div>
        <button class="btn btn--primary" :disabled="busy" @click="handleAddContact">
          确认添加并打开会话
        </button>
      </div>
    </div>

    <!-- AI Settings & Privacy Firewall Modal -->
    <div v-if="showAISettings" class="modal-backdrop" @click.self="showAISettings = false">
      <div class="modal">
        <div class="list-item-top">
          <strong>AI 代理设置与隐私防火墙</strong>
          <button class="btn" @click="showAISettings = false">关闭</button>
        </div>
        <div class="composer-row">
          <label><input type="checkbox" v-model="aiForm.enabled" /> 启用 AI 插件</label>
          <label><input type="checkbox" v-model="aiForm.autoReply" /> 收到来信自动推进协商</label>
          <label><input type="checkbox" v-model="aiForm.requireApprovalOnProposal" /> 所有提案先经人工审批</label>
        </div>
        <div class="field">
          <label>代理称呼 (Display Name)</label>
          <input v-model="aiForm.displayName" class="input" />
        </div>
        <div class="field">
          <label>工作风格与定位 (Persona)</label>
          <textarea v-model="aiForm.persona" class="textarea" />
        </div>
        <div class="composer-row">
          <div class="field" style="flex: 1">
            <label>OpenAI-Compatible Base URL</label>
            <input v-model="aiForm.baseUrl" class="input mono" />
          </div>
          <div class="field" style="width: 180px">
            <label>Model</label>
            <input v-model="aiForm.model" class="input mono" />
          </div>
        </div>
        <div class="composer-row">
          <div class="field" style="flex: 1">
            <label>API Key（留空表示保持现状）</label>
            <input v-model="aiForm.apiKey" type="password" class="input mono" :placeholder="nodeInfo?.aiSettings?.apiKeyPreview ?? 'sk-...'" />
          </div>
          <div class="field" style="width: 120px">
            <label>Temperature</label>
            <input v-model.number="aiForm.temperature" type="number" step="0.1" min="0" max="2" class="input mono" />
          </div>
        </div>
        <div class="field">
          <label>出站隐私拦截词（DLP Sensitive Terms，逗号或换行分隔，命中自动挂起待审）</label>
          <input v-model="aiForm.sensitiveTermsText" class="input" placeholder="例如：底价, 内部报价, 机密项目代号" />
        </div>
        <div v-if="nodeInfo?.aiSettings?.privacyRules?.length" class="field">
          <label>当前生效的隐私防火墙规则（Privacy Firewall）</label>
          <pre class="proposal-box">{{ JSON.stringify(nodeInfo.aiSettings.privacyRules, null, 2) }}</pre>
        </div>
        <button class="btn btn--primary" :disabled="busy" @click="saveAISettings">保存配置</button>
      </div>
    </div>
  </div>
</template>
