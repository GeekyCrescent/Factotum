/**
 * The projects, fetched each time a screen mounts: the list is always the vault's, never a copy kept on
 * the device (requirements S4). A failure is kept in words, with a way to try again (criterion 32).
 */

import { useCallback, useEffect, useState } from 'preact/hooks'
import type { ProjectsView } from '../types.ts'
import type { Api } from './contract.ts'

export type Load =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly message: string }
  | { readonly kind: 'ok'; readonly view: ProjectsView }

export function useProjects(api: Api): { readonly load: Load; readonly retry: () => void } {
  const [load, setLoad] = useState<Load>({ kind: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let live = true
    setLoad({ kind: 'loading' })
    api
      .get<ProjectsView>('projects')
      .then((view) => {
        if (live) setLoad({ kind: 'ok', view })
      })
      .catch((cause: unknown) => {
        if (live) setLoad({ kind: 'error', message: cause instanceof Error ? cause.message : String(cause) })
      })
    return () => {
      live = false
    }
  }, [api, attempt])

  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  return { load, retry }
}
