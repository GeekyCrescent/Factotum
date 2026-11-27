/**
 * The summary of the Monday review (crit. 5.2, design D8), as the mockup's step 10: four numbers —
 * done and canceled in the cycle that closes, the carried ones, the streak — and a heatmap of the last
 * four weeks, day by day. The rules are `activity-model.ts`; the motion is `motion.ts`.
 *
 * `GET /activity` is read when the review opens (it mounts this), never with the board. Until it
 * answers the streak shows a dash and the heatmap is not drawn; if it fails, a line says so and the
 * rest of the review goes on.
 *
 * MOTION: the numbers count up to their value in `MS.countUp` and the heatmap is painted day by day,
 * both started before the first paint (`useLayoutEffect`), so nothing shows first and then jumps.
 * Under reduced motion the numbers come already counted and the heatmap whole. Each effect stops its
 * motion when it is cleaned up (a new value, the review left), so two counts never write the same span.
 *
 * THE HEATMAP FOR A SCREEN READER is its summary in words (`heatSummaryOf`) as the image's name, and the
 * 28 days as a visually hidden list, day and count: the colours are hidden from it, the numbers are not.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { Activity, BoardView } from '../types.ts'
import { activityOf, heatOf, heatSummaryOf, streakLine, tallyOf, weekdayLetters } from './activity-model.ts'
import type { Api } from './contract.ts'
import { shortDay } from './model.ts'
import { countUp, MS, paintDays } from './motion.ts'

/** `undefined` while it is read, `null` when it could not be. */
type Read = Activity | null | undefined

function useActivity(api: Api): Read {
  const [activity, setActivity] = useState<Read>(undefined)
  useEffect(() => {
    let live = true
    api
      .get<unknown>('activity')
      .then((body) => live && setActivity(activityOf(body) ?? null))
      .catch(() => live && setActivity(null))
    return () => {
      live = false
    }
  }, [api])
  return activity
}

export function Summary({ api, view, today, carried }: { readonly api: Api; readonly view: BoardView; readonly today: string; readonly carried: number }) {
  const activity = useActivity(api)
  const { done, canceled } = tallyOf(view)
  return (
    <section class="t-summary" aria-label={`How ${view.openCycle.slice(5)} went`}>
      <div class="t-stats">
        <Stat label="Done" value={done} />
        <Stat label="Canceled" value={canceled} />
        <Stat label="Carried" value={carried} />
        <Stat label="Streak" unit={streakLine(activity?.streak ?? 0)} value={activity?.streak} />
      </div>
      {activity === null ? <p class="dim-2 t-heat-none">The last four weeks could not be read.</p> : null}
      {activity === undefined || activity === null || activity.days.length === 0 ? null : <Heatmap days={activity.days} today={today} />}
    </section>
  )
}

/** The number is written by `countUp` alone: the span holds no children of Preact's. */
function Stat({ label, value, unit }: { readonly label: string; readonly value: number | undefined; readonly unit?: string }) {
  const number = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    if (value === undefined || number.current === null) return
    const stop = new AbortController()
    void countUp(number.current, value, MS.countUp, stop.signal).catch(() => undefined)
    return () => stop.abort()
  }, [value])
  return (
    <div class="t-stat">
      <span class="sr-only">{value === undefined ? `${label}: not read yet` : `${label}: ${value}${unit === undefined ? '' : ` ${unit}`}`}</span>
      <span class="t-stat-n num" ref={number} aria-hidden="true" />
      <span class="t-stat-label" aria-hidden="true">
        {label}
        {unit === undefined ? '' : ` · ${unit}`}
      </span>
    </div>
  )
}

function Heatmap({ days, today }: { readonly days: Activity['days']; readonly today: string }) {
  const grid = useRef<HTMLDivElement>(null)
  const cells = heatOf(days, today)
  const first = shortDay(cells[0]?.date ?? today)
  const last = shortDay(cells.at(-1)?.date ?? today)
  useLayoutEffect(() => {
    const painted = grid.current?.querySelectorAll('[data-heat-day]')
    if (painted === undefined) return
    const stop = new AbortController()
    void paintDays(Array.from(painted), stop.signal).catch(() => undefined)
    return () => stop.abort()
  }, [days])
  return (
    <figure class="t-heat">
      <div class="t-heat-grid" ref={grid} role="img" aria-label={`${heatSummaryOf(days)}, ${first} to ${last}`}>
        {weekdayLetters(days).map((letter, i) => (
          <span key={`d${i}`} class="t-heat-letter">
            {letter}
          </span>
        ))}
        {cells.map((cell) => (
          <span
            key={cell.date}
            data-heat-day
            class="t-heat-cell"
            data-level={cell.level}
            {...(cell.isToday ? { 'data-today': '' } : {})}
            title={`${shortDay(cell.date)} · ${cell.done} done`}
          />
        ))}
      </div>
      <ul class="sr-only" aria-label="Cards completed each day">
        {cells.map((cell) => (
          <li key={cell.date}>{`${shortDay(cell.date)}: ${cell.done}`}</li>
        ))}
      </ul>
      <figcaption class="dim-3 num t-heat-range">
        {first} – {last}
      </figcaption>
    </figure>
  )
}
