/**
 * The «Proyectos» screen (spec 2026-12-07-pestana-proyectos, design D7). Read only: nothing here
 * writes to the vault or anywhere else.
 *
 * WHAT `rest` MEANS: `''` is the list; a slug is that project's timeline. Anything else goes back to
 * the list. The shell draws the bar (☰, pending count, label): no top bar of its own (S12).
 */

import './client.css'
import { useEffect } from 'preact/hooks'
import type { ViewProps } from './contract.ts'
import { Detail } from './detail.tsx'
import { List } from './list.tsx'

/** A project folder's name: anything but a path separator or a leading dot. */
const SLUG = /^[^/.][^/]*$/

function decoded(rest: string): string {
  try {
    return decodeURIComponent(rest)
  } catch {
    return rest
  }
}

function ProjectsView(view: ViewProps) {
  const { navigate } = view
  const rest = decoded(view.rest)
  const known = rest === '' || SLUG.test(rest)

  useEffect(() => {
    if (!known) navigate('', { replace: true })
  }, [known, navigate])

  if (rest !== '' && known) return <Detail key={rest} view={view} slug={rest} />
  return <List view={view} />
}

export const projectsClient = { id: 'projects', View: ProjectsView }
