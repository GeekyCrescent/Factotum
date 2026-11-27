/**
 * «What's next?», `/m/tasks/next` (design D11; criteria 38–40): a sheet over the board with up to seven
 * cards for today, each with why, and claude's note on the day.
 *
 * IT ASKS BY ITSELF ONLY WHEN THERE IS NOTHING OF TODAY to show: an answer from today is shown with «Ask
 * again», so opening the sheet twice does not spend two runs. The last answer stays until the next one
 * (criterion 40).
 *
 * WHILE CLAUDE THINKS `useNext` (`use-next.ts`, mounted by `<Board>`) reads `GET next` every `POLL_MS`,
 * and goes on after the sheet is closed. A start that finds one already running (`409`) just waits.
 *
 * A NEW ANSWER IS DEALT as a hand of cards (crit. 1.9), once: an `at` already dealt this session
 * (`deal-model.ts`) is not dealt again, neither by a poll nor by opening the sheet again.
 */

import { useEffect, useLayoutEffect, useRef } from 'preact/hooks'
import type { BoardView, NextStatus } from '../types.ts'
import { DEALT_SHEET, dealt } from './deal-model.ts'
import { Icon } from './icon.tsx'
import { dealCards } from './motion.ts'
import { askedAt, nextRows, nextStage } from './next-model.ts'
import { Sheet } from './sheet.tsx'
import type { NextState } from './use-next.ts'

export function NextSheet({
  next,
  view,
  today,
  open,
  onClose,
}: {
  /** `useNext` of `<Board>`: its poll goes on after the sheet is closed (design D7). */
  readonly next: NextState
  readonly view: BoardView
  /** `YYYY-MM-DD` in the board's zone: an answer from another day is asked again. */
  readonly today: string
  readonly open: (id: string) => void
  readonly onClose: () => void
}) {
  const { begin, ask } = next
  const start = (alive: () => boolean): Promise<void> => begin(alive, view.timeZone, today)

  // Once, on opening. Closing before the first read answers spends no run: `alive` is false by then.
  useEffect(() => {
    let alive = true
    void start(() => alive)
    return () => {
      alive = false
    }
    // On mount only: the zone and the day do not change while the sheet is open.
  }, [])

  const status = next.status
  const stage = status === undefined ? undefined : nextStage(status)
  const thinking = stage === 'thinking' || next.pending
  const unread = status === undefined && next.error !== undefined
  const foot = (
    <button
      type="button"
      class="btn primary"
      disabled={thinking || (status === undefined && !unread)}
      onClick={() => void (unread ? start(() => true) : ask())}
    >
      <Icon name="lightbulb" size={18} />
      {unread ? 'Try again' : stage === 'answer' ? 'Ask again' : 'Ask'}
    </button>
  )
  const rows = status?.last == null ? 0 : nextRows(status.last.items, view.tasks).length
  const said = thinking ? 'Thinking about your day…' : stage === 'answer' ? `${rows === 1 ? '1 suggestion' : `${rows} suggestions`} ready.` : ''

  return (
    <Sheet id="t-next-title" title="What's next?" onClose={onClose} foot={foot}>
      <div class="t-next">
        {next.error === undefined ? null : (
          <p class="t-next-error" role="alert">
            {next.error}
          </p>
        )}
        {status?.error == null ? null : (
          <p class="t-next-error" role="alert">
            Couldn't get suggestions: {status.error}
          </p>
        )}
        <p class={thinking ? 't-next-thinking' : 'sr-only'} role="status">
          {thinking ? <Icon name="circle-notch" size={16} class="t-spin" /> : null}
          {said}
        </p>
        {status === undefined && next.error === undefined ? <p class="dim-3">Loading…</p> : null}
        {status?.last == null ? (
          stage === 'never' && !thinking ? <p class="dim-2">Nothing asked yet.</p> : null
        ) : (
          <Answer last={status.last} view={view} today={today} open={open} />
        )}
      </div>
    </Sheet>
  )
}

function Answer({
  last,
  view,
  today,
  open,
}: {
  readonly last: NonNullable<NextStatus['last']>
  readonly view: BoardView
  readonly today: string
  readonly open: (id: string) => void
}) {
  const rows = nextRows(last.items, view.tasks)
  const list = useRef<HTMLOListElement>(null)
  // A new answer is dealt once (crit. 1.9): before the first paint, so no card shows before it falls.
  // Claimed only with cards to deal: an answer with none yet is still dealt when they come.
  useLayoutEffect(() => {
    const cards = list.current === null ? [] : Array.from(list.current.children)
    if (cards.length === 0 || !dealt.claim(DEALT_SHEET, last.at)) return
    // Decoration: a deal that could not run leaves the cards where they are, nothing to report.
    dealCards(cards).catch(() => undefined)
  }, [last.at, rows.length > 0])
  return (
    <>
      <p class="t-next-at dim-3">{askedAt(last.at, view.timeZone, today)}</p>
      {last.note === '' ? null : <p class="t-next-note">{last.note}</p>}
      {rows.length === 0 ? (
        <p class="dim-2">Nothing to suggest right now.</p>
      ) : (
        <ol class="t-next-list" ref={list}>
          {rows.map((row) => (
            <li key={row.task.id}>
              <button type="button" class="t-next-row" onClick={() => open(row.task.id)}>
                <span class="t-next-title">{row.task.title}</span>
                <span class="t-next-why dim-2">{row.why}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </>
  )
}
