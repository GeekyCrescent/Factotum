/**
 * The owner's `deny` rules for commands, applied by factotum's gate (spec 2026-12-15-codex-como-motor,
 * D5b, P6, criterion 11c). Pure.
 *
 * Claude enforces the owner's `permissions.deny` from `~/.claude/settings.json` by itself; Codex does not
 * read that file. So with Codex the gate does it, on every `Bash` call it sees (A4), with THE SAME
 * SEMANTICS as Claude's `Bash(<prefix>:*)`, measured (tasks §M A4):
 * - the prefix counts by WHOLE WORDS: `git push --force` does not deny `git push --force-with-lease`, and
 *   `git push` does not deny `git pushx`;
 * - a compound command is split (`&&`, `||`, `;`, `|`, a newline): `cd sub && git push -f` is denied;
 * - runs of spaces are one space: `git  push  -f   .` is denied.
 *
 * A little STRONGER than Claude's (review of block E): wrappers (`VAR=1`, `sudo`, `env`, `time`…), subshells,
 * `&`, git's global options (`git -C . push -f`) and a rule's flag later on (`git push origin -f`) are caught.
 * What still gets past it, as past Claude's: `sh -c "git push -f"`, an alias, a script.
 */

/** The owner's four rules today (P6): the default whenever `denyCommands` is absent. */
export const DEFAULT_DENY_COMMANDS: readonly string[] = ['git push --force', 'git push -f', 'npm publish', 'pip upload']

/** Where one command ends and another starts: `&&`, `||`, `;`, `|`, `&`, a newline, a subshell or a group. */
const SEPARATORS = /&&|\|\||;|\||&|\n|[(){}]/

/** Words that run the command after them: stripped, so `sudo git push -f` is `git push -f` (review E). */
const WRAPPERS = new Set(['sudo', 'env', 'time', 'command', 'nohup', 'exec', 'nice'])
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/
/** git's own options before its subcommand; these two take the next word as their value. */
const GIT_OPTIONS_WITH_VALUE = new Set(['-C', '-c'])

/** One command's words, without what only wraps it (assignments, `sudo` and its flags, git's global options). */
function commandWords(part: string): readonly string[] {
  const words = part.trim().split(/\s+/).filter((word) => word !== '')
  let i = 0
  while (i < words.length) {
    const word = words[i]!
    if (ASSIGNMENT.test(word)) i += 1
    else if (WRAPPERS.has(word)) {
      i += 1
      while (i < words.length && words[i]!.startsWith('-')) i += 1
    } else break
  }
  const rest = words.slice(i)
  if (rest[0] !== 'git') return rest
  let j = 1
  while (j < rest.length && rest[j]!.startsWith('-')) j += GIT_OPTIONS_WITH_VALUE.has(rest[j]!) ? 2 : 1
  return ['git', ...rest.slice(j)]
}

/**
 * Whether `words` is denied by `rule`: its words as a prefix, WHOLE WORDS (A4: `--force` does not deny
 * `--force-with-lease`). A rule that ENDS IN A FLAG (`git push -f`) also denies that exact flag anywhere after
 * the rest of the rule: `git push origin -f` is the same force push.
 */
function matches(words: readonly string[], rule: readonly string[]): boolean {
  if (rule.every((word, i) => words[i] === word)) return true
  const flag = rule.at(-1)
  if (flag === undefined || !flag.startsWith('-') || rule.length < 2) return false
  const head = rule.slice(0, -1)
  return head.every((word, i) => words[i] === word) && words.slice(head.length).includes(flag)
}

/** The rule that denies `command`, or `undefined`. */
export function deniedBy(command: string, rules: readonly string[]): string | undefined {
  const parts = command
    .split(SEPARATORS)
    .map(commandWords)
    .filter((words) => words.length > 0)
  for (const rule of rules) {
    const ruleWords = rule.trim().split(/\s+/).filter((word) => word !== '')
    if (ruleWords.length === 0) continue
    if (parts.some((words) => matches(words, ruleWords))) return ruleWords.join(' ')
  }
  return undefined
}

/** What the agent and the log are told. */
export const denyReason = (rule: string): string => `factotum denies \`${rule}\` (the owner's rule)`
