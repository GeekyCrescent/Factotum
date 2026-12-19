/** «En espera»: every wait of every project, by person, the one who owes most first (criterion 28). */

import type { Project } from '../types.ts'
import { COPY } from './copy.ts'
import { waitingByPerson } from './model.ts'

export function Waiting({ projects, onOpen }: { readonly projects: readonly Project[]; readonly onOpen: (slug: string) => void }) {
  const groups = waitingByPerson(projects)
  if (groups.length === 0) return <p class="dim-2 p-empty">{COPY.waitingEmpty}</p>
  return (
    <div class="p-wait-groups">
      {groups.map((group) => (
        <section key={group.person} class="p-wait-group">
          <h2 class="p-wait-person">
            <span aria-hidden="true">◐ </span>
            {group.person} <span class="dim-2">· {group.items.length}</span>
          </h2>
          <ul>
            {group.items.map((item, i) => (
              <li key={`${item.slug}-${i}`}>
                <button type="button" class="p-wait-item" onClick={() => onOpen(item.slug)}>
                  <span>{item.what}</span>
                  <span class="p-wait-where dim-2">
                    {item.front === null ? item.project : `${item.project} · ${item.front}`}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
