import type { AgentDecisionAction, AgentTurnDecision, LLMCompletionOptions, LLMMessage, LLMProvider } from './types.js'

const VALID_ACTIONS: ReadonlySet<AgentDecisionAction> = new Set([
  'reply',
  'propose',
  'counter',
  'request_approval',
  'commit',
  'close',
  'pass',
])

export interface OpenAICompatibleConfig {
  baseUrl: string
  apiKey?: string
  timeoutMs?: number
}

export class OpenAICompatibleProvider implements LLMProvider {
  readonly id = 'openai-compatible'
  private readonly getConfig: () => OpenAICompatibleConfig

  constructor(configOrGetter: OpenAICompatibleConfig | (() => OpenAICompatibleConfig)) {
    this.getConfig = typeof configOrGetter === 'function' ? configOrGetter : () => configOrGetter
  }

  async complete(messages: LLMMessage[], options: LLMCompletionOptions): Promise<string> {
    const cfg = this.getConfig()
    if (!cfg.baseUrl) {
      throw new Error('OpenAI-compatible baseUrl is not configured')
    }
    const endpoint = `${cfg.baseUrl.replace(/\/+$/, '')}/chat/completions`

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    }
    if (cfg.apiKey) {
      headers['Authorization'] = `Bearer ${cfg.apiKey}`
    }

    const controller = new AbortController()
    const timeoutMs = cfg.timeoutMs ?? 60_000
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const signal = options.signal
      ? AbortSignal.any([options.signal, controller.signal])
      : controller.signal

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers,
        signal,
        body: JSON.stringify({
          model: options.model,
          temperature: options.temperature,
          messages,
          ...(options.jsonMode ? { response_format: { type: 'json_object' } } : {}),
        }),
      })

      if (!response.ok) {
        const errBody = await response.text().catch(() => '')
        throw new Error(`LLM HTTP ${response.status}: ${errBody.slice(0, 300)}`)
      }

      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string | null } }>
      }
      const content = data.choices?.[0]?.message?.content
      if (typeof content !== 'string' || content.trim().length === 0) {
        throw new Error('LLM returned empty completion content')
      }
      return content
    } finally {
      clearTimeout(timer)
    }
  }
}

function extractJsonObject(raw: string): string | null {
  const trimmed = raw.trim()
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = fenced?.[1]?.trim() ?? trimmed
  const firstBrace = candidate.indexOf('{')
  const lastBrace = candidate.lastIndexOf('}')
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    return null
  }
  return candidate.slice(firstBrace, lastBrace + 1)
}

export function parseAgentDecision(rawText: string): AgentTurnDecision {
  const jsonSlice = extractJsonObject(rawText)
  if (!jsonSlice) {
    return {
      action: 'reply',
      text: rawText.trim(),
    }
  }

  try {
    const parsed = JSON.parse(jsonSlice) as Record<string, unknown>
    const rawAction = parsed['action']
    const action: AgentDecisionAction =
      typeof rawAction === 'string' && VALID_ACTIONS.has(rawAction as AgentDecisionAction)
        ? (rawAction as AgentDecisionAction)
        : 'reply'
    const text =
      typeof parsed['text'] === 'string' ? parsed['text'].trim() : rawText.trim()
    const reason = typeof parsed['reason'] === 'string' ? parsed['reason'].trim() : undefined

    let proposal: AgentTurnDecision['proposal']
    if (
      parsed['proposal'] &&
      typeof parsed['proposal'] === 'object' &&
      !Array.isArray(parsed['proposal'])
    ) {
      const p = parsed['proposal'] as Record<string, unknown>
      if (
        typeof p['schema'] === 'string' &&
        p['data'] &&
        typeof p['data'] === 'object' &&
        !Array.isArray(p['data'])
      ) {
        proposal = {
          schema: p['schema'],
          data: p['data'] as Record<string, unknown>,
          ...(typeof p['replacesProposalId'] === 'string'
            ? { replacesProposalId: p['replacesProposalId'] }
            : {}),
        }
      }
    }

    return {
      action,
      text,
      ...(proposal ? { proposal } : {}),
      ...(reason ? { reason } : {}),
    }
  } catch {
    return {
      action: 'reply',
      text: rawText.trim(),
    }
  }
}
