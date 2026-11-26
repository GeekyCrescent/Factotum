/**
 * Today, the lane under the bar (design D7; crit. 3.1, 3.2): one row that scrolls sideways, «Today N»,
 * and small cards — priority and title — each opening `focus/<id>`. Empty, «Nothing for today» and
 * What's next.
 *
 * ONE READ (crit. 3.3): what it holds is `todayLane(view)`, from the same `GET /board` as the columns.
 * It asks nothing. A run that ends makes `<Board>` read the board again (`useNext`), and the lane paints
 * the new answer from that read, sheet open or not.
 *
 * ITS CARDS CARRY `data-today-card`, NOT `data-card`: `after()` and the drag look for `data-card`, and a
 * lane card is neither a place to fly to nor something to measure (design D1, D3).
 *
 * A NEW ANSWER OF TODAY IS DEALT as a hand of cards, once per answer, under its own key
 * (`DEALT_TODAY`): the sheet keeps its own, and neither turns the other off (crit. 1.9, 3.2).
 */

import { useLayoutEffect, useRef } from 'preact/hooks'
import type { BoardView } from '../types.ts'
import { DEALT_TODAY, dealt } from './deal-model.ts'
import { PriorityGlyph } from './glyphs.tsx'
import { Icon } from './icon.tsx'
import { dealCards } from './motion.ts'
import { answeredToday, todayLane } from './today-model.ts'

export function TodayLane({
  view,
  focus,
  ask,
}: {
  readonly view: BoardView
  /** Opens the card in focus (`focus/<id>`). */
  readonly focus: (id: string) => void
  /** Opens What's next. */
  readonly ask: () => void
}) {
  const lane = todayLane(view)
  const list = useRef<HTMLOListElement>(null)
  const at = answeredToday(view) ? view.next?.at : undefined
  // Before the first paint, so no card shows before it falls. Claimed only with cards to deal.
  useLayoutEffect(() => {
    const cards = list.current === null ? [] : Array.from(list.current.children)
    if (cards.length === 0 || !dealt.claim(DEALT_TODAY, at)) return
    list.current?.scrollTo({ left: 0 })
    // Decoration: a deal that could not run leaves the cards where they are, nothing to report.
    dealCards(cards).catch(() => undefined)
  }, [at, lane.length > 0])

  return (
    <section class="t-today" aria-label="Today">
      <h2 class="t-today-label">
        Today <span class="t-today-n num">{lane.length}</span>
      </h2>
      {lane.length === 0 ? (
        <>
          <p class="t-today-empty dim-3">Nothing for today</p>
          <button type="button" class="btn sm quiet" onClick={ask}>
            <Icon name="lightbulb" size={16} />
            What's next?
          </button>
        </>
      ) : (
        <ol class="t-today-list" ref={list}>
          {lane.map((task) => (
            <li key={task.id}>
              <button type="button" class="t-today-card" data-today-card={task.id} onClick={() => focus(task.id)}>
                <PriorityGlyph priority={task.priority} labelled />
                <span class="t-today-title">{task.title}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
