/** The roadmap of a front: folded with its total, numbered, «Sin fecha» apart (criterion 29, S8). */

import type { Front } from '../types.ts'
import { COPY } from './copy.ts'
import { itemLine } from './model.ts'
import { Fold } from './fold.tsx'

export function Roadmap({ front }: { readonly front: Front }) {
  const total = front.roadmap.length + front.undated.length
  if (total === 0) return null
  return (
    <section class="p-roadmap">
      <span class="p-mark" aria-hidden="true">
        ○
      </span>
      <Fold closedLabel={COPY.roadmap(total)} openLabel={COPY.roadmap(total)}>
        {front.roadmap.length === 0 ? null : (
          <ol class="p-roadmap-num">
            {front.roadmap.map((r, i) => (
              <li key={`${i}-${r.text}`}>{itemLine(r)}</li>
            ))}
          </ol>
        )}
        {front.undated.length === 0 ? null : (
          <>
            <div class="p-tl-heading">{COPY.undated}</div>
            <ul class="p-roadmap-undated">
              {front.undated.map((r, i) => (
                <li key={`${i}-${r.text}`}>{itemLine(r)}</li>
              ))}
            </ul>
          </>
        )}
      </Fold>
    </section>
  )
}
