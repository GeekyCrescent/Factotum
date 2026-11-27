/**
 * The project of a card, in the task view (design D9, S12): a select of the projects every host has,
 * by name, while they are known; a name and a host by hand when no host answered. The value is the
 * stored key, `<host>/<siteId>` (`projectKey`), so a project no host lists any more still shows.
 */

import type { BoardView } from '../types.ts'
import type { CaptureProject } from './agent-model.ts'
import { projectOf } from './model.ts'
import { Prop } from './prop.tsx'

export function ProjectField({
  label,
  value,
  readOnly,
  view,
  hostProjects,
  onChange,
}: {
  readonly label: string
  /** The draft's `project`: `projectKey`, or `''` for none. */
  readonly value: string
  readonly readOnly: boolean
  readonly view: BoardView
  /** `loading` while the hosts are read: the field waits, rather than turning into a select under a finger. */
  readonly hostProjects: readonly CaptureProject[] | 'loading'
  readonly onChange: (value: string) => void
}) {
  const project = projectOf(value)
  const read = (event: Event): string => (event.target as HTMLInputElement | HTMLSelectElement).value
  const setProject = (host: string, siteId: string): void => onChange(siteId.trim() === '' ? '' : `${host.trim()}/${siteId.trim()}`)

  if (hostProjects === 'loading') {
    return (
      <Prop label={label}>
        <select disabled>
          <option>{project === null ? 'Loading projects…' : project.siteId}</option>
        </select>
      </Prop>
    )
  }
  if (hostProjects.length > 0) {
    const listed = project !== null && hostProjects.some((p) => p.siteId === project.siteId && p.host === project.host)
    return (
      <Prop label={label}>
        <select value={value} disabled={readOnly} onChange={(event) => onChange(read(event))}>
          <option value="">None</option>
          {project === null || listed ? null : (
            <option value={value}>
              {project.siteId}
              {project.host === null ? '' : ` · ${project.host}`}
            </option>
          )}
          {hostProjects.map((p) => (
            <option key={`${p.host ?? ''}/${p.siteId}`} value={`${p.host ?? ''}/${p.siteId}`}>
              {p.name}
              {p.host === null ? '' : ` · ${p.host}`}
            </option>
          ))}
        </select>
      </Prop>
    )
  }
  return (
    <>
      <Prop label={label}>
        <input type="text" list="t-projects" value={project?.siteId ?? ''} placeholder="None" disabled={readOnly} onInput={(event) => setProject(project?.host ?? '', read(event))} />
        <datalist id="t-projects">
          {[...new Set(view.projects.map((p) => p.siteId))].map((siteId) => (
            <option key={siteId} value={siteId} />
          ))}
        </datalist>
      </Prop>
      {project === null ? null : (
        <Prop label="Project host">
          <input type="text" value={project.host ?? ''} placeholder="This board's host" disabled={readOnly} onInput={(event) => setProject(read(event), project.siteId)} />
        </Prop>
      )}
    </>
  )
}
