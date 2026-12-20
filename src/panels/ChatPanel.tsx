/**
 * Chat panel — natural-language front end to the AI retry loop. Keeps a
 * simple in-memory conversation history (last 5 turns) and renders user
 * prompts, Claude's reasoning, an applied-commands summary, and retry/error
 * states. See PLAN.md Phase 6.
 */
import { useRef, useState } from 'react'
import type { AiHistoryTurn } from '../ai/client.ts'
import { runRetryLoop, type RetryLoopOutcome } from '../ai/retryLoop.ts'
import type { CommandInput } from '../commands/types.ts'

const HISTORY_TURNS = 5

interface ChatMessage {
  id: string
  role: 'user' | 'assistant' | 'error'
  text: string
  appliedCommands?: CommandInput[]
  attempts?: number
  retried?: boolean
}

function summarizeCommand(cmd: CommandInput): string {
  const p = cmd.payload as Record<string, unknown>
  const name = typeof p.name === 'string' ? p.name : typeof p.objectId === 'string' ? p.objectId : ''
  return name ? `${cmd.action}(${name})` : cmd.action
}

let msgCounter = 0
function nextId(): string {
  msgCounter += 1
  return `msg_${Date.now().toString(36)}_${msgCounter}`
}

export function ChatPanel() {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const historyRef = useRef<AiHistoryTurn[]>([])
  // The Claude Code session this chat is resuming — set once the first
  // response comes back, then reused on every later message so the whole
  // conversation is one continuous session instead of a fresh process per
  // message. Cleared only by "New chat".
  const sessionIdRef = useRef<string | undefined>(undefined)
  const listRef = useRef<HTMLDivElement | null>(null)

  const pushMessage = (m: ChatMessage) => {
    setMessages((prev) => [...prev, m])
    requestAnimationFrame(() => {
      listRef.current?.scrollTo({ top: listRef.current.scrollHeight })
    })
  }

  const pushHistory = (turn: AiHistoryTurn) => {
    historyRef.current = [...historyRef.current, turn].slice(-HISTORY_TURNS)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const prompt = input.trim()
    if (!prompt || busy) return

    setInput('')
    pushMessage({ id: nextId(), role: 'user', text: prompt })
    pushHistory({ role: 'user', content: prompt })
    setBusy(true)

    try {
      const outcome: RetryLoopOutcome = await runRetryLoop({
        prompt,
        history: historyRef.current,
        sessionId: sessionIdRef.current,
      })
      sessionIdRef.current = outcome.sessionId ?? sessionIdRef.current

      if (outcome.status === 'success') {
        pushHistory({ role: 'assistant', content: outcome.reasoning })
        pushMessage({
          id: nextId(),
          role: 'assistant',
          text: outcome.reasoning || '(no scene changes needed)',
          appliedCommands: outcome.appliedCommands,
          attempts: outcome.attempts,
          retried: outcome.attempts > 1,
        })
      } else {
        pushHistory({ role: 'assistant', content: outcome.lastReasoning || outcome.message })
        const errorDetail =
          outcome.errors && outcome.errors.length > 0
            ? outcome.errors.map((err) => `${err.error_type}: ${err.message}`).join(' | ')
            : undefined
        pushMessage({
          id: nextId(),
          role: 'error',
          text: [
            outcome.message,
            outcome.lastReasoning ? `Claude's last reasoning: ${outcome.lastReasoning}` : null,
            errorDetail ? `Last validation errors: ${errorDetail}` : null,
          ]
            .filter(Boolean)
            .join('\n'),
          attempts: outcome.attempts,
          retried: outcome.attempts > 1,
        })
      }
    } finally {
      setBusy(false)
    }
  }

  const handleNewChat = () => {
    sessionIdRef.current = undefined
    historyRef.current = []
    setMessages([])
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center justify-between border-b border-zinc-800 px-3 py-2">
        <h2 className="text-[11px] font-semibold uppercase tracking-wide text-zinc-300">Chat</h2>
        <button
          type="button"
          onClick={handleNewChat}
          disabled={busy || messages.length === 0}
          className="rounded border border-zinc-700 bg-zinc-800 px-1.5 py-0.5 text-[10px] font-medium text-zinc-300 hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40"
          title="Start a fresh Claude session — this chat's memory won't carry over"
        >
          New chat
        </button>
      </div>

      <div ref={listRef} className="flex-1 space-y-2 overflow-y-auto px-3 py-2">
        {messages.length === 0 && (
          <p className="text-xs text-zinc-500">
            Ask Claude to change the scene, e.g. &quot;add a red sphere above the box&quot;.
          </p>
        )}
        {messages.map((m) => (
          <div
            key={m.id}
            className={`rounded-md border px-2 py-1.5 text-xs ${
              m.role === 'user'
                ? 'border-zinc-700 bg-zinc-800/60 text-zinc-100'
                : m.role === 'error'
                  ? 'border-red-800 bg-red-950/60 text-red-200'
                  : 'border-sky-900 bg-sky-950/40 text-sky-100'
            }`}
          >
            <div className="mb-0.5 flex items-center gap-1 text-[10px] uppercase tracking-wide opacity-60">
              <span>{m.role === 'user' ? 'You' : m.role === 'error' ? 'Error' : 'Claude'}</span>
              {m.retried && m.attempts && <span>· {m.attempts} attempts</span>}
            </div>
            <div className="whitespace-pre-wrap">{m.text}</div>
            {m.appliedCommands && m.appliedCommands.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1">
                {m.appliedCommands.map((c, i) => (
                  <span key={i} className="rounded bg-zinc-900/80 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                    {summarizeCommand(c)}
                  </span>
                ))}
              </div>
            )}
          </div>
        ))}
        {busy && <div className="text-xs text-zinc-500">Claude is thinking…</div>}
      </div>

      <form onSubmit={handleSubmit} className="flex shrink-0 gap-1 border-t border-zinc-800 p-2">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={busy}
          placeholder="Tell Claude what to change…"
          className="min-w-0 flex-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:ring-1 focus:ring-sky-700"
        />
        <button
          type="submit"
          disabled={busy || !input.trim()}
          className="rounded bg-sky-700 px-2 py-1 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-40"
        >
          Send
        </button>
      </form>
    </div>
  )
}
