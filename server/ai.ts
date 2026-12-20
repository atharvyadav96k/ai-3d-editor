/**
 * POST /api/ai handler. Accepts { sceneState, envScan, prompt, history,
 * sessionId }, composes the full system prompt (coordinate system + schema
 * + command vocabulary + response-format instructions, from
 * src/ai/prompt.ts) and a user-turn prompt carrying the scene/env/history
 * context, runs it through the `claude` CLI wrapper — resuming `sessionId`
 * when given, so the chat panel's conversation is a real continued Claude
 * Code session rather than a fresh process every message — and returns
 * { commands, reasoning, sessionId } or a structured { error }. Never
 * throws past this handler.
 */
import type { Request, Response } from 'express'
import { buildSystemPrompt } from '../src/ai/prompt.ts'
import { runClaude } from './claude.ts'

interface AiHistoryTurn {
  role: 'user' | 'assistant'
  content: string
}

interface AiRequestBody {
  sceneState?: unknown
  envScan?: unknown
  prompt?: unknown
  history?: AiHistoryTurn[]
  /** Claude Code session id to resume (from a prior response's `sessionId`), or omitted to start a new session. */
  sessionId?: string
}

function composeUserPrompt(body: AiRequestBody): string {
  const parts: string[] = []

  // Once a session is being resumed, Claude's own session already has this
  // history natively — repeating it as text would just duplicate tokens.
  // Only paste the digest in when there's no session yet to carry it.
  if (!body.sessionId && Array.isArray(body.history) && body.history.length > 0) {
    const recent = body.history.slice(-5)
    parts.push(
      'Conversation so far (most recent turns):\n' +
        recent.map((t) => `${t.role === 'user' ? 'User' : 'Assistant'}: ${t.content}`).join('\n'),
    )
  }

  parts.push('Current scene state (JSON):\n' + JSON.stringify(body.sceneState ?? null))

  if (body.envScan !== undefined) {
    parts.push('Environment scan (JSON):\n' + JSON.stringify(body.envScan))
  }

  parts.push('User request:\n' + String(body.prompt ?? ''))

  parts.push(
    'Respond with ONLY the JSON object { "commands": [...], "reasoning": "..." } as instructed in the system prompt.',
  )

  return parts.join('\n\n')
}

export async function handleAiRequest(req: Request, res: Response): Promise<void> {
  const body = req.body as AiRequestBody

  if (typeof body.prompt !== 'string' || body.prompt.trim().length === 0) {
    res.status(400).json({ error: 'Request body must include a non-empty string "prompt".' })
    return
  }
  if (body.sceneState === undefined) {
    res.status(400).json({ error: 'Request body must include "sceneState".' })
    return
  }

  const systemPrompt = buildSystemPrompt()
  const userPrompt = composeUserPrompt(body)
  const sessionId = typeof body.sessionId === 'string' ? body.sessionId : undefined

  try {
    const result = await runClaude(systemPrompt, userPrompt, sessionId)
    if (result.error) {
      res.status(502).json({ error: result.error, sessionId: result.sessionId })
      return
    }
    res.status(200).json({
      commands: result.data?.commands ?? [],
      reasoning: result.data?.reasoning ?? '',
      sessionId: result.sessionId,
    })
  } catch (e) {
    // Defensive: runClaude should never throw, but never let this handler crash the server.
    res.status(500).json({ error: `Unexpected server error: ${e instanceof Error ? e.message : String(e)}` })
  }
}
