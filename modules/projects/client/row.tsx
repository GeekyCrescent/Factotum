/** One row of the list: name, area, how long ago, the NOW of the first front, the first wait (criterion 25). */

import type { Project } from '../types.ts'
import { AREA_LABEL, COPY } from './copy.ts'
import { frontsNote, isStale, rowText, touchedLabel, waitPill } from './model.ts'

export function Row({ project, today, onOpen }: { readonly project: Project; readonly today: string; readonly onOpen: (slug: string) => void }) {
  const { label, text } = rowText(project, today)
  const pill = waitPill(project)
  const note = frontsNote(project)
  const stale = isStale(project, today)
  const quiet = !project.formatted || project.problem !== null
  return (
    <li>
      <button type="button" class={`p-row p-area-${project.area}${stale ? ' is-stale' : ''}${quiet ? ' is-quiet' : ''}`} onClick={() => onOpen(project.slug)}>
        <span class="p-row-head">
          <span class="p-row-name">{project.name}</span>
          <span class="p-row-when mono">{touchedLabel(project, today)}</span>
        </span>
        <span class="p-row-sub">
          <span class="p-area">{AREA_LABEL[project.area]}</span>
          {note === null ? null : ` · ${note}`}
          {project.formatted ? null : ` · ${COPY.unformatted}`}
        </span>
        <span class="p-row-label">
          <span class="p-node" aria-hidden="true" />
          {label}
        </span>
        <span class="p-row-text">{text}</span>
        {pill === null && project.blockedBy === null ? null : (
          <span class="p-pills">
            {pill === null ? null : <span class="p-pill p-pill-wait">
                <span aria-hidden="true">◐ </span>
                {pill}
              </span>}
            {project.blockedBy === null ? null : <span class="p-pill p-pill-block">
                <span aria-hidden="true">■ </span>
                {COPY.blockedPill}
              </span>}
          </span>
        )}
      </button>
    </li>
  )
}
