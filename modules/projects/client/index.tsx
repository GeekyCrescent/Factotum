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

const SLUG = /^[a-z0-9][a-z0-9._-]*$/i

function ProjectsView(view: ViewProps) {
  const { rest, navigate } = view
  const known = rest === '' || SLUG.test(rest)

  useEffect(() => {
    if (!known) navigate('', { replace: true })
  }, [known, navigate])

  if (rest !== '' && known) return <Detail key={rest} view={view} slug={rest} />
  return <List view={view} />
}

export const projectsClient = { id: 'projects', View: ProjectsView }
