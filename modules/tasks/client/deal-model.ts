/**
 * Whether an answer of «What's next?» is dealt as a hand of cards (crit. 1.9), PURE but for the store
 * it is given, so `node --test` reaches it.
 *
 * ONCE PER ANSWER AND PLACE. A place deals when the answer's `at` differs from the last one it dealt,
 * saved in `sessionStorage` under its own key: neither a poll nor reopening an answer already seen
 * deals again. The sheet and Today (phase 3) keep separate keys, so dealing in one does not turn the
 * other off (crit. 3.2).
 *
 * A STORAGE THAT FAILS (private mode, a quota, no `sessionStorage` at all) is not an error the owner
 * can act on: the module's own state remembers instead, for as long as the page lives. That is the
 * fallback on purpose, not a swallowed failure.
 */

export const DEALT_SHEET = 'factotum.tasks.dealt.sheet'
export const DEALT_TODAY = 'factotum.tasks.dealt.today'

export interface DealStore {
  readonly getItem: (key: string) => string | null
  readonly setItem: (key: string, value: string) => void
}

export interface Dealt {
  /** True when `at` is new for `key`, and it is then remembered as dealt. */
  readonly claim: (key: string, at: string | null | undefined) => boolean
}

function read(store: () => DealStore | undefined, key: string): string | null {
  try {
    return store()?.getItem(key) ?? null
  } catch {
    return null
  }
}

function write(store: () => DealStore | undefined, key: string, at: string): void {
  try {
    store()?.setItem(key, at)
  } catch {
    // The module state below already holds it.
  }
}

export function createDealt(store: () => DealStore | undefined): Dealt {
  let memory: ReadonlyMap<string, string> = new Map()
  return {
    claim(key, at) {
      if (at === null || at === undefined) return false
      const seen = memory.get(key) ?? read(store, key)
      if (seen === at) return false
      memory = new Map(memory).set(key, at)
      write(store, key, at)
      return true
    },
  }
}

/** The page's own: `sessionStorage` itself can throw on access, so it is reached inside `read`/`write`. */
export const dealt: Dealt = createDealt(() => globalThis.sessionStorage)
