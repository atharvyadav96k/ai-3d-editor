/**
 * Retry loop — the glue between the chat UI and the AI bridge. Given a user
 * prompt: calls `sendAiRequest` with current scene state + environment scan
 * + recent history, applies each returned command atomically through the
 * store's `applyCommand` (which already runs validateCommand + locks), and
 * on validation failure rolls the whole batch back and resends an error
 * report to Claude for up to 3 total attempts. See PLAN.md section 5 /
 * "AI round-trip".
 */
import { buildValidationRetryInstruction } from './prompt.ts'
import { buildEnvironmentScan } from './environmentScan.ts'
import { isAiError, sendAiRequest, type AiHistoryTurn } from './client.ts'
import { useSceneStore } from '../scene/store.ts'
import type { CommandAction, CommandInput } from '../commands/types.ts'
import type { ValidationError } from '../commands/validator.ts'
import type { Scene } from '../scene/schema.ts'

const MAX_ATTEMPTS = 3

export interface RetryAttemptLog {
  attempt: number
  reasoning: string
  requestedCommands: CommandInput[]
  errors?: ValidationError[]
  appliedCount: number
}

export type RetryLoopOutcome =
  | {
      status: 'success'
      reasoning: string
      appliedCommands: CommandInput[]
      attempts: number
      attemptLog: RetryAttemptLog[]
      sessionId?: string
    }
  | {
      status: 'error'
      message: string
      lastReasoning: string
      attempts: number
      errors?: ValidationError[]
      attemptLog: RetryAttemptLog[]
      sessionId?: string
    }

/** Narrows a loosely-typed command coming back from the AI into a CommandInput, or null if malformed. */
function coerceCommand(raw: unknown): CommandInput | null {
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as Record<string, unknown>
  if (typeof r.action !== 'string' || typeof r.payload !== 'object' || r.payload === null) return null
  return { action: r.action as CommandAction, payload: r.payload as CommandInput['payload'] }
}

/**
 * Applies a batch of commands as one atomic unit against the live store:
 * if any command fails validation, every command already applied in this
 * batch is rolled back (the store is restored to the pre-batch snapshot)
 * and the function returns the failure, including which command failed.
 */
function applyBatchAtomically(commands: CommandInput[]): { ok: true } | { ok: false; errors: ValidationError[]; appliedCount: number } {
  const store = useSceneStore.getState()
  const snapshot: Scene = store.scene

  let appliedCount = 0
  for (const cmd of commands) {
    const result = useSceneStore.getState().applyCommand(cmd, 'claude')
    if (!result.ok) {
      // Roll back everything this batch applied so far.
      useSceneStore.getState().restoreScene(snapshot)
      return { ok: false, errors: result.errors, appliedCount }
    }
    appliedCount += 1
  }
  return { ok: true }
}

export interface RunRetryLoopInput {
  prompt: string
  /** Last 3-5 conversation turns, oldest first — passed through to the backend as-is (used only when there's no sessionId yet). */
  history: AiHistoryTurn[]
  /** Claude Code session id to resume (from a prior call's outcome), so this whole exchange — including any retries below — continues the same conversation instead of starting fresh. */
  sessionId?: string
}

export async function runRetryLoop({ prompt, history, sessionId }: RunRetryLoopInput): Promise<RetryLoopOutcome> {
  const attemptLog: RetryAttemptLog[] = []
  let lastReasoning = ''
  let currentPrompt = prompt
  let currentSessionId = sessionId

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const scene = useSceneStore.getState().scene
    const envScan = buildEnvironmentScan(scene)

    const response = await sendAiRequest({
      sceneState: scene,
      envScan,
      prompt: currentPrompt,
      history,
      sessionId: currentSessionId,
    })

    // Capture whatever session id this turn produced even on failure, so a
    // later retry (or the next user message) can still resume it.
    currentSessionId = response.sessionId ?? currentSessionId

    if (isAiError(response)) {
      attemptLog.push({ attempt, reasoning: '', requestedCommands: [], appliedCount: 0 })
      return {
        status: 'error',
        message: response.error,
        lastReasoning,
        attempts: attempt,
        attemptLog,
        sessionId: currentSessionId,
      }
    }

    const reasoning = typeof response.reasoning === 'string' ? response.reasoning : ''
    lastReasoning = reasoning
    const rawCommands = Array.isArray(response.commands) ? response.commands : []
    const commands = rawCommands.map(coerceCommand).filter((c): c is CommandInput => c !== null)

    if (commands.length === 0) {
      // Nothing to apply — Claude answered without changing the scene
      // (e.g. "no scene changes needed"). Treat as success with an empty batch.
      attemptLog.push({ attempt, reasoning, requestedCommands: [], appliedCount: 0 })
      return { status: 'success', reasoning, appliedCommands: [], attempts: attempt, attemptLog, sessionId: currentSessionId }
    }

    const result = applyBatchAtomically(commands)

    if (result.ok) {
      attemptLog.push({ attempt, reasoning, requestedCommands: commands, appliedCount: commands.length })
      return { status: 'success', reasoning, appliedCommands: commands, attempts: attempt, attemptLog, sessionId: currentSessionId }
    }

    attemptLog.push({
      attempt,
      reasoning,
      requestedCommands: commands,
      errors: result.errors,
      appliedCount: result.appliedCount,
    })

    if (attempt === MAX_ATTEMPTS) {
      return {
        status: 'error',
        message: `Claude's command batch failed validation after ${MAX_ATTEMPTS} attempts.`,
        lastReasoning: reasoning,
        attempts: attempt,
        errors: result.errors,
        attemptLog,
        sessionId: currentSessionId,
      }
    }

    // Build the repair prompt for the next attempt — the scene was already
    // rolled back inside applyBatchAtomically, so Claude sees the original
    // (unchanged) state next time via the fresh `scene` read above. Resumed
    // via currentSessionId, so Claude also still remembers its own prior
    // attempt and reasoning without us needing to re-paste it all here.
    currentPrompt = buildValidationRetryInstruction(prompt, reasoning, result.errors, attempt + 1, MAX_ATTEMPTS)
  }

  // Unreachable, but keeps TypeScript happy about the loop's exhaustiveness.
  return {
    status: 'error',
    message: 'Retry loop ended without a result.',
    lastReasoning,
    attempts: MAX_ATTEMPTS,
    attemptLog,
    sessionId: currentSessionId,
  }
}
