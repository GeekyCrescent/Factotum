/**
 * The argv of a one-shot `claude -p` (design D6): what the four `args.ts` of the titler, the inbox,
 * tasks and jobs had in common, with their differences as inputs. Pure.
 *
 * WHAT IS MISSING IS PART OF THE CONTRACT: no `--settings`, so no hook; no `--session-id`, because
 * this is not a session. And, unless the caller asks for argv (the titler), NO PROMPT: nothing
 * follows `-p`, and the prompt goes by stdin, where `ps` cannot see it.
 */

import type { OneShotInput, OneShotSpec } from '../types.ts'

export function claudeOneShotArgs(input: OneShotInput): readonly string[] {
  return [
    '-p',
    ...(input.promptVia === 'argv' ? [input.prompt] : []),
    '--model',
    input.model,
    ...(input.effort === undefined ? [] : ['--effort', input.effort]),
    // No tools: a prompt that gives orders has nothing to carry them out with. Measured on the titler:
    // the model then WRITES a tool call as text, and nothing runs.
    '--tools',
    '',
    // Otherwise every call would leave a conversation in the owner's own history.
    '--no-session-persistence',
    // None of the owner's machinery: slower, and nothing a one-shot call has any business near.
    '--strict-mcp-config',
    '--setting-sources',
    '',
    // As a FILE, never argv text `ps` could show; as a system prompt so the CLI's cache holds it (jobs A4).
    ...(input.systemFile === undefined ? [] : ['--append-system-prompt-file', input.systemFile]),
    '--output-format',
    input.output.kind === 'text' ? 'text' : 'json',
    ...(input.output.kind === 'schema' ? ['--json-schema', input.output.schema] : []),
  ]
}

export function claudeOneShot(input: OneShotInput): OneShotSpec {
  const args = claudeOneShotArgs(input)
  return {
    files: [],
    args: () => args,
    stdin: input.promptVia === 'stdin' ? input.prompt : undefined,
  }
}
