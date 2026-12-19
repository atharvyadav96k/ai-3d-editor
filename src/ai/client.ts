/**
 * Thin frontend client for the AI bridge. POSTs to /api/ai (relative path,
 * proxied to the backend by Vite in dev — see vite.config.ts). No retry
 * loop / env scan here — that's Phase 6.
 */
import type { CommandInput } from '../commands/types.ts'
import type { Scene } from '../scene/schema.ts'

export interface AiHistoryTurn {
  role: 'user' | 'assistant'
  content: string
}

export interface AiRequest {
  sceneState: Scene
  envScan?: unknown
  prompt: string
  history?: AiHistoryTurn[]
}

export interface AiSuccessResponse {
  commands: CommandInput[]
  reasoning: string
}

export interface AiErrorResponse {
  error: string
}

export type AiResponse = AiSuccessResponse | AiErrorResponse

export function isAiError(response: AiResponse): response is AiErrorResponse {
  return 'error' in response
}

export async function sendAiRequest(request: AiRequest): Promise<AiResponse> {
  try {
    const res = await fetch('/api/ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    })
    const data = (await res.json()) as AiResponse
    if (!res.ok && !isAiError(data)) {
      return { error: `AI request failed with status ${res.status}.` }
    }
    return data
  } catch (e) {
    return { error: `Failed to reach AI backend: ${e instanceof Error ? e.message : String(e)}` }
  }
}
