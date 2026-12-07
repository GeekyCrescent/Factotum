/**
 * Paths the way the vault writes them and the way `sessions` compares them.
 *
 * COPIES of `expandHome` and `inside` (`packages/mockups/src/paths.ts`) and of `contains`
 * (`packages/sessions/src/sites.ts`): a module may import `@factotum/core` and nothing else.
 */

import { join, normalize, sep } from 'node:path'

/** On macOS two spellings of one folder are one folder, as `sessions` judges it. */
export const CASE_INSENSITIVE = process.platform === 'darwin'

/** `~` and `~/…` are under `home`; `~other` is `null`; anything else is returned as it is. */
export function expandHome(path: string, home: string): string | null {
  if (path === '~') return home
  if (path.startsWith('~/')) return join(home, path.slice(2))
  if (path.startsWith('~')) return null
  return path
}

function trimTrailing(path: string): string {
  return path.length > 1 && path.endsWith(sep) ? path.slice(0, -1) : path
}

/** Is `target` the same as `root`, or below it, by whole segments? */
export function contains(root: string, target: string): boolean {
  const cleanRoot = trimTrailing(normalize(root))
  const cleanTarget = trimTrailing(normalize(target))
  if (cleanTarget === cleanRoot) return true
  return cleanTarget.startsWith(cleanRoot.endsWith(sep) ? cleanRoot : cleanRoot + sep)
}

/** `contains` on real paths, folding case when asked. */
export function inside(base: string, target: string, caseInsensitive: boolean): boolean {
  const fold = (value: string): string => (caseInsensitive ? value.toLowerCase() : value)
  return contains(fold(base), fold(target))
}
