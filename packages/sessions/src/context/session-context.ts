/**
 * What a turn needs to know about the owner's vault (spec 2026-11-27-cableado-de-contexto, D3, D4):
 * which hub its folder belongs to, and — for the first turn — the pointer text.
 *
 * The hubs are read on EVERY turn (~20 small files, 1–4 ms measured on the Mac, tasks §M A4), because
 * the Stop check needs the match; only the first turn writes the text. Never throws: a vault that
 * cannot be read means a session without pointers and ONE warning for the life of the engine (crit. 10).
 */

import { matchHub, readHubEntries, type HubFs, type HubMatch } from './hubs.ts'
import { hubStateOf, pointerText, type HubState } from './pointers.ts'

export interface TurnContext {
  /** `undefined` without a vault, or when it could not be read. */
  readonly hub: HubMatch | undefined
  /** The text for `--append-system-prompt-file`, or `undefined` when there is nothing to say. */
  readonly text: string | undefined
}

export interface HubContext {
  readonly forFolder: (cwd: string) => Promise<TurnContext>
}

/** The directory of hubs inside the vault: fixed, from the vault's own manual (design D2). */
export const PROJECTS_DIR = '01-projects'

const NOTHING: TurnContext = { hub: undefined, text: undefined }

export function createHubContext(deps: {
  readonly vaultRoot: string | undefined
  readonly home: string
  readonly fs: HubFs
  /** Ids and fixed text only: never a path or a note (crit. 25). */
  readonly warn: (message: string) => void
}): HubContext {
  let warned = false
  const warnOnce = (): void => {
    if (warned) return
    warned = true
    deps.warn("the owner's vault (sessions.vault) cannot be read: sessions start without hub pointers")
  }

  async function stateOf(hubPath: string): Promise<HubState | undefined> {
    try {
      return hubStateOf(await deps.fs.readFile(hubPath))
    } catch {
      // The match stands; only the state is missing. The path alone is still a pointer.
      return undefined
    }
  }

  async function forVault(vaultRoot: string, cwd: string): Promise<TurnContext> {
    const entries = await readHubEntries(`${vaultRoot}/${PROJECTS_DIR}`, deps.fs)
    if (entries === undefined) {
      warnOnce()
      return NOTHING
    }
    const hub = matchHub({ cwd, home: deps.home, vaultRoot, entries })
    const state = hub.kind === 'hub' ? await stateOf(hub.hubPath) : undefined
    return { hub, text: pointerText(hub, state) }
  }

  return {
    forFolder: async (cwd) => {
      if (deps.vaultRoot === undefined) return NOTHING
      try {
        return await forVault(deps.vaultRoot, cwd)
      } catch {
        warnOnce()
        return NOTHING
      }
    },
  }
}
