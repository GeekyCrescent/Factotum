/** One front: done (dimmed) → NOW (loudest) → waits → conditioned groups → pending (criterion 29). */

import type { Done, Front, Item } from '../types.ts'
import { COPY } from './copy.ts'
import { itemLine, shortDate, splitDone } from './model.ts'
import { Fold } from './fold.tsx'

function Children({ items }: { readonly items: readonly string[] }) {
  if (items.length === 0) return null
  return (
    <ul class="p-children">
      {items.map((c, i) => (
        <li key={i}>{c}</li>
      ))}
    </ul>
  )
}

function DoneItems({ items, today }: { readonly items: readonly Done[]; readonly today: string }) {
  return (
    <>
      {items.map((d, i) => (
        <li key={`${i}-${d.text}`} class="p-tl-item p-tl-done">
          <span class="p-mark" aria-hidden="true">
            ✓
          </span>
          <span class="p-sr-only">{COPY.done}: </span>
          <span class="p-tl-date mono">{d.date === null ? '' : shortDate(d.date, today)}</span>
          <span>
            {d.text}
            <Children items={d.children} />
          </span>
        </li>
      ))}
    </>
  )
}

function Bullets({ items }: { readonly items: readonly Item[] }) {
  return (
    <ul class="p-bullets">
      {items.map((it, i) => (
        <li key={`${i}-${it.text}`}>
          {it.text}
          {it.spec === null ? null : <span class="p-spec mono"> · {it.spec}</span>}
          <Children items={it.children} />
        </li>
      ))}
    </ul>
  )
}

export function FrontLine({ front, stale, today }: { readonly front: Front; readonly stale: boolean; readonly today: string }) {
  const { shown, earlier } = splitDone(front.done)
  return (
    <ol class="p-tl">
      {earlier.length === 0 ? null : (
        <li class="p-tl-fold">
          <Fold closedLabel={COPY.earlier(earlier.length)} openLabel={COPY.hideEarlier}>
            <ol class="p-tl-inner">
              <DoneItems items={earlier} today={today} />
            </ol>
          </Fold>
        </li>
      )}
      <DoneItems items={shown} today={today} />

      <li class={`p-tl-item p-tl-now${stale ? ' is-stale' : ''}`}>
        <span class="p-mark" aria-hidden="true" />
        <div class="p-now-card">
          <div class="p-now-kicker">{stale ? COPY.staleNow : COPY.now}</div>
          <div class="p-now-text">{front.now === null ? COPY.waitingOnly : itemLine(front.now)}</div>
          {front.now === null ? null : <Children items={front.now.children} />}
        </div>
      </li>

      {front.waiting.map((w, i) => (
        <li key={`w-${i}`} class="p-tl-item p-tl-wait">
          <span class="p-mark" aria-hidden="true">
            ◐
          </span>
          <span>
            <span class="p-pill p-pill-wait">{w.person ?? COPY.noName}</span> {w.what}
            {w.spec === null ? null : <span class="p-spec mono"> · {w.spec}</span>}
            <Children items={w.children} />
          </span>
        </li>
      ))}

      {front.groups.map((g, i) => (
        <li key={`g-${i}`} class="p-tl-item p-tl-group">
          <span class="p-mark" aria-hidden="true">
            ◐
          </span>
          <div>
            <div class="p-tl-heading">{g.label}</div>
            <Bullets items={g.items} />
          </div>
        </li>
      ))}

      {front.next.length === 0 ? null : (
        <li class="p-tl-item p-tl-pending">
          <span class="p-mark" aria-hidden="true">
            ○
          </span>
          <div>
            <div class="p-tl-heading">{COPY.pending}</div>
            <Bullets items={front.next} />
          </div>
        </li>
      )}
    </ol>
  )
}
