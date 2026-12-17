/**
 * What `claude` is called with to title a conversation (spec 2026-09-30, D5). Pure, and separate
 * from the launching for the reason `buildArgs` is (`run.ts`): the subtlety is here, and split out
 * it is tested without spending a token.
 *
 * WHAT IS MISSING IS PART OF THE CONTRACT. No `--settings`, so no hook: with `--tools ""` there is
 * nothing for the gate to decide, and the titler has no meta the gate would recognise anyway. No
 * `--session-id` or `--resume`: this is not a session.
 */

import { claudeOneShotArgs } from '../drivers/claude/oneshot.ts'

export interface TitlerArgsInput {
  readonly prompt: string
  readonly model: string
  readonly effort: string
}

export function buildTitlerArgs(input: TitlerArgsInput): readonly string[] {
  // Claude's one-shot argv (`drivers/claude/oneshot.ts`), the titler's way: the prompt in argv and the
  // answer as plain text. No tools, no session persistence, none of the owner's machinery.
  return claudeOneShotArgs({ ...input, promptVia: 'argv', output: { kind: 'text' } })
}
