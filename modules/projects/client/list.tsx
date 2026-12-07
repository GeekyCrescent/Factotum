/** The list: filters, then one row per project, most recent first (criteria 25–28). */

import { useMemo, useState } from 'preact/hooks'
import type { ViewProps } from './contract.ts'
import { COPY, FILTERS } from './copy.ts'
import { matchesFilter, sortProjects, todayIso, type FilterId } from './model.ts'
import { Row } from './row.tsx'
import { LoadState } from './states.tsx'
import { useProjects } from './use-projects.ts'
import { Waiting } from './waiting.tsx'

/** Kept in memory, so going into a project and back keeps the filter (criterion 28). */
let lastFilter: FilterId = 'todas'

export function List({ view }: { readonly view: ViewProps }) {
  const { load, retry } = useProjects(view.api)
  const [filter, setFilter] = useState<FilterId>(lastFilter)
  const choose = (next: FilterId): void => {
    lastFilter = next
    setFilter(next)
  }
  const onOpen = (slug: string): void => view.navigate(encodeURIComponent(slug))
  const today = todayIso(new Date())
  const sorted = useMemo(() => (load.kind === 'ok' ? sortProjects(load.view.projects) : []), [load])
  const shown = sorted.filter((p) => matchesFilter(p, filter))

  return (
    <div class="p-screen">
      <div class="p-filters" role="group" aria-label={COPY.filters}>
        {FILTERS.map((f) => (
          <button key={f.id} type="button" class="chip" aria-pressed={f.id === filter} onClick={() => choose(f.id)}>
            {f.label}
          </button>
        ))}
      </div>
      <LoadState load={load} retry={retry} />
      {load.kind !== 'ok' ? null : filter === 'espera' ? (
        <Waiting projects={sorted} onOpen={onOpen} />
      ) : shown.length === 0 ? (
        <p class="dim-2 p-empty" role="status">
          {sorted.length === 0 ? COPY.empty : COPY.emptyFilter}
        </p>
      ) : (
        <ul class="p-list">
          {shown.map((p) => (
            <Row key={p.slug} project={p} today={today} onOpen={onOpen} />
          ))}
        </ul>
      )}
    </div>
  )
}
