/**
 * Spawn wrapper around the `claude` CLI in headless mode.
 *
 * `claude -p --output-format json --append-system-prompt <rules>` is run
 * with the composed user prompt written to the child's STDIN (not argv —
 * avoids shell-escaping and OS argv-length limits). Stdout is the CLI's JSON
 * envelope; we extract `.result` (a string) and parse THAT as the inner
 * `{ commands, reasoning }` JSON the model was asked to produce.
 *
 * If the inner JSON fails to parse, we do exactly one repair pass: ask
 * Claude again (same mechanism) with an instruction to return only valid
 * JSON matching the schema.
 */
import { spawn } from 'node:child_process'
import { buildRepairInstruction } from '../src/ai/prompt.ts'

export interface ClaudeRunResult {
  /** Raw inner JSON object once parsed, or undefined if both attempts failed. */
  data?: { commands: unknown; reasoning: unknown }
  /** Human-readable error, set when `data` is undefined. */
  error?: string
}

interface CliEnvelope {
  result?: string
  is_error?: boolean
  subtype?: string
  [key: string]: unknown
}

// A long, detailed prompt (many objects, grouped primitives, synced
// animations, multi-stage camera paths) makes the model reason through and
// emit a lot more commands than a short one, on top of the `claude` CLI's
// own per-invocation startup latency — 120s was comfortably enough for
// simple edits but not for an elaborate scene built in one turn, and a CLI
// timeout is a hard transport error the retry loop can't recover from (it
// aborts immediately rather than retrying), so it's worth erring generous.
const CLI_TIMEOUT_MS = 300_000

/** Runs `claude -p --output-format json --append-system-prompt <systemPrompt>` with `stdinPrompt` on stdin. */
function runClaudeCli(systemPrompt: string, stdinPrompt: string): Promise<{ stdout: string; stderr: string; code: number | null }> {
  return new Promise((resolve, reject) => {
    let child
    try {
      child = spawn('claude', ['-p', '--output-format', 'json', '--append-system-prompt', systemPrompt], {
        stdio: ['pipe', 'pipe', 'pipe'],
      })
    } catch (e) {
      reject(new Error(`Failed to spawn 'claude' CLI: ${e instanceof Error ? e.message : String(e)}`))
      return
    }

    let stdout = ''
    let stderr = ''
    let settled = false

    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      child.kill('SIGKILL')
      reject(new Error(`'claude' CLI timed out after ${CLI_TIMEOUT_MS}ms.`))
    }, CLI_TIMEOUT_MS)

    child.on('error', (e: NodeJS.ErrnoException) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (e.code === 'ENOENT') {
        reject(new Error(
          "The 'claude' CLI is not installed or not on PATH. Install Claude Code and run `claude login` to enable the AI layer.",
        ))
      } else {
        reject(new Error(`Failed to run 'claude' CLI: ${e.message}`))
      }
    })

    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8')
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
    })

    child.on('close', (code) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ stdout, stderr, code })
    })

    child.stdin?.on('error', () => {
      // Ignore EPIPE etc. — surfaced via exit code / stderr instead.
    })
    child.stdin?.write(stdinPrompt, 'utf8')
    child.stdin?.end()
  })
}

/** Parses the CLI's outer JSON envelope and extracts the `result` string. */
function extractResultField(stdout: string): string {
  let envelope: CliEnvelope
  try {
    envelope = JSON.parse(stdout) as CliEnvelope
  } catch (e) {
    throw new Error(`Could not parse 'claude' CLI output as JSON: ${e instanceof Error ? e.message : String(e)}`)
  }
  if (envelope.is_error) {
    throw new Error(`'claude' CLI reported an error: ${envelope.result ?? envelope.subtype ?? 'unknown error'}`)
  }
  if (typeof envelope.result !== 'string') {
    throw new Error("'claude' CLI envelope did not contain a string 'result' field.")
  }
  return envelope.result
}

/** Strips markdown code fences the model may wrap its JSON in, despite instructions not to. */
function stripFences(text: string): string {
  const trimmed = text.trim()
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  return fenced ? fenced[1] : trimmed
}

function parseInnerJson(resultText: string): { commands: unknown; reasoning: unknown } {
  const cleaned = stripFences(resultText)
  const parsed = JSON.parse(cleaned) as unknown
  if (typeof parsed !== 'object' || parsed === null || !('commands' in parsed)) {
    throw new Error('Parsed JSON is missing the required "commands" field.')
  }
  return parsed as { commands: unknown; reasoning: unknown }
}

/**
 * Runs the full round-trip: spawn claude with `systemPrompt` + `userPrompt`,
 * parse the inner JSON, and do one repair pass on parse failure.
 */
export async function runClaude(systemPrompt: string, userPrompt: string): Promise<ClaudeRunResult> {
  let cliResult: { stdout: string; stderr: string; code: number | null }
  try {
    cliResult = await runClaudeCli(systemPrompt, userPrompt)
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) }
  }

  if (cliResult.code !== 0 && !cliResult.stdout.trim()) {
    return {
      error: `'claude' CLI exited with code ${cliResult.code}.${cliResult.stderr ? ` stderr: ${cliResult.stderr.trim()}` : ''}`,
    }
  }

  let resultText: string
  try {
    resultText = extractResultField(cliResult.stdout)
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) }
  }

  try {
    const data = parseInnerJson(resultText)
    return { data }
  } catch (firstError) {
    // One repair pass: ask Claude again to fix the JSON.
    const repairPrompt = buildRepairInstruction(resultText, firstError instanceof Error ? firstError.message : String(firstError))
    let repairCli: { stdout: string; stderr: string; code: number | null }
    try {
      repairCli = await runClaudeCli(systemPrompt, repairPrompt)
    } catch (e) {
      return { error: `JSON parse failed and repair pass could not run: ${e instanceof Error ? e.message : String(e)}` }
    }
    try {
      const repairResultText = extractResultField(repairCli.stdout)
      const data = parseInnerJson(repairResultText)
      return { data }
    } catch (secondError) {
      return {
        error: `AI response was not valid JSON even after a repair attempt: ${secondError instanceof Error ? secondError.message : String(secondError)}`,
      }
    }
  }
}
