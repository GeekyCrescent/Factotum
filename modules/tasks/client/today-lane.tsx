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
 * (`DEALT_TODAY`): the sheet keeps its own, and neither turns the other off (crit. 1.9, 3.2). ONLY
 * WHILE IT IS SEEN (`todayDealAt`): not under a sheet (`active` from `<Board>`) nor with the tab hidden.
 * Nothing is claimed meanwhile, so the hand is dealt when the lane is in view again.
 *
 * THE WAY BACK from focus (`use-today-return.ts`) looks for `data-today-card`, or for the row itself
 * (`data-today-lane`, focusable by script only).
 */

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { BoardView } from '../types.ts'
import { DEALT_TODAY, dealt } from './deal-model.ts'
import { PriorityGlyph } from './glyphs.tsx'
import { Icon } from './icon.tsx'
import { dealCards } from './motion.ts'
import { todayDealAt, todayLane } from './today-model.ts'

const isVisible = (): boolean => document.visibilityState !== 'hidden'

/** Whether the tab is in view: a hand dealt in a hidden tab is a hand nobody saw. */
function usePageVisible(): boolean {
  const [visible, setVisible] = useState(isVisible)
  useEffect(() => {
    const onChange = (): void => setVisible(isVisible())
    document.addEventListener('visibilitychange', onChange)
    return () => document.removeEventListener('visibilitychange', onChange)
  }, [])
  return visible
}

export function TodayLane({
  view,
  focus,
  ask,
  active,
}: {
  readonly view: BoardView
  /** Opens the card in focus (`focus/<id>`). */
  readonly focus: (id: string) => void
  /** Opens What's next. */
  readonly ask: () => void
  /** False while a sheet covers the board: a new answer waits to be dealt. */
  readonly active: boolean
}) {
  const lane = useMemo(() => todayLane(view), [view])
  const list = useRef<HTMLOListElement>(null)
  const heading = useId()
  const hasCards = lane.length > 0
  const visible = usePageVisible()
  const at = useMemo(() => todayDealAt(view, active && visible, hasCards), [view, active, visible, hasCards])
  // Before the first paint, so no card shows before it falls. Claimed only with cards to deal, in view.
  useLayoutEffect(() => {
    const cards = list.current === null ? [] : Array.from(list.current.children)
    if (at === undefined || cards.length === 0 || !dealt.claim(DEALT_TODAY, at)) return
    list.current?.scrollTo({ left: 0 })
    // Decoration: a deal that could not run leaves the cards where they are, nothing to report.
    dealCards(cards).catch(() => undefined)
  }, [at, hasCards])

  return (
    <section class="t-today" aria-labelledby={heading} tabIndex={-1} data-today-lane>
      <h2 class="t-today-label" id={heading}>
        Today <span class="t-today-n num">{lane.length}</span>
      </h2>
      {!hasCards ? (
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
