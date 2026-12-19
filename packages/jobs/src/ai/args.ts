/**
 * What `claude` is called with for a generation (design D10). Pure.
 *
 * COPIED FROM packages/tasks/src/ai (`args.ts`; requirements §0.2, S11), with ONE change (A4, design D10
 * «Lo fijo y la caché»): `systemFile` → `--append-system-prompt-file <path>`. The fixed prefix (the
 * master CV and the guide) goes as a FILE, never as argv text `ps` could show, and as a system prompt
 * so the CLI's cache holds it across runs (measured: −73 % per CV).
 *
 * WHAT IS MISSING IS PART OF THE CONTRACT: no `--settings`, so no hook; no `--session-id`, because
 * this is not a session. AND NO PROMPT: nothing follows `-p`. What varies goes by stdin.
 */

import { claudeOneShotArgs } from '@factotum/sessions'

export interface ClaudeArgsInput {
  readonly model: string
  readonly effort: string | undefined
  /** The JSON Schema, as a string, in draft-07. */
  readonly schema: string
  /** `<stateDir>/prompts/master-<sha256>.txt` (A4); absent = no fixed prefix. */
  readonly systemFile?: string | undefined
}

export function buildClaudeArgs(input: ClaudeArgsInput): readonly string[] {
  // Claude's one-shot argv (`@factotum/sessions`, design D6), by stdin with a schema, and the fixed
  // prefix as `--append-system-prompt-file`. No tools: a generation has nothing to carry out (guardrail 2).
  return claudeOneShotArgs({ ...input, prompt: '', promptVia: 'stdin', output: { kind: 'schema', schema: input.schema } })
}
