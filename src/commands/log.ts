/**
 * Append-only command log helpers. The scene at any point is, conceptually,
 * a fold of `applyCommand` over this log starting from an initial scene.
 * This module provides the bookkeeping (stamping, batching, diffing) that
 * sits around that fold; the fold itself lives in commands/interpreter.ts.
 */
import type { Command, CommandSource, Scene } from '../scene/schema.ts'
import { genId } from './interpreter.ts'
import type { CommandAction, CommandInput } from './types.ts'

export function stampCommand<A extends CommandAction>(
  input: CommandInput<A>,
  source: CommandSource,
): Command {
  return {
    id: genId('cmd'),
    source,
    timestamp: Date.now(),
    action: input.action,
    payload: input.payload as Record<string, unknown>,
  }
}

/** All commands after (and including) a given command id, or the whole log if not found. */
export function commandsSince(scene: Scene, commandId: string | null): Command[] {
  if (!commandId) return scene.commandLog
  const idx = scene.commandLog.findIndex((c) => c.id === commandId)
  if (idx === -1) return scene.commandLog
  return scene.commandLog.slice(idx + 1)
}

/** The most recent contiguous run of commands sharing the same source. */
export function lastBatch(scene: Scene, source: CommandSource): Command[] {
  const log = scene.commandLog
  const batch: Command[] = []
  for (let i = log.length - 1; i >= 0; i -= 1) {
    const cmd = log[i]
    if (cmd.source !== source) break
    batch.unshift(cmd)
  }
  return batch
}

export function lastCommand(scene: Scene): Command | undefined {
  return scene.commandLog[scene.commandLog.length - 1]
}
