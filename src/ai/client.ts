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
  /** Claude Code session id to resume, from a prior response's `sessionId` — omit to start a new session. */
  sessionId?: string
}

export interface AiSuccessResponse {
  commands: CommandInput[]
  reasoning: string
  /** This turn's session id — pass back in as `sessionId` on the next request to keep the same conversation. */
  sessionId?: string
}

export interface AiErrorResponse {
  error: string
  sessionId?: string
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

    // A dead backend/proxy error (e.g. Vite's /api proxy with nothing
    // listening on :5174) comes back as a real HTTP response with an empty
    // body — not a thrown network error — so `res.json()` on it throws a
    // raw "Unexpected end of JSON input" instead of a useful message. Read
    // as text first and handle "nothing there" explicitly.
    const text = await res.text()
    if (!text.trim()) {
      return {
        error: !res.ok
          ? `AI backend unreachable (HTTP ${res.status}, empty response) — is 'npm run server' running?`
          : 'AI backend returned an empty response.',
      }
    }

    let data: AiResponse
    try {
      data = JSON.parse(text) as AiResponse
    } catch {
      return { error: `AI backend returned a non-JSON response (HTTP ${res.status}): ${text.slice(0, 200)}` }
    }

    if (!res.ok && !isAiError(data)) {
      return { error: `AI request failed with status ${res.status}.` }
    }
    return data
  } catch (e) {
    return { error: `Failed to reach AI backend: ${e instanceof Error ? e.message : String(e)}` }
  }
}
