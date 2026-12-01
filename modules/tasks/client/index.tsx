/**
 * The task board's client (spec 2026-10-14, design D11). No drawer of its own and the shell's bar on
 * top, like the inbox.
 *
 * WHAT `rest` MEANS: `''` the board; `cycles` the history; `cycles/<id>` one closed cycle; anything
 * else a card id, opened as the task view in place of the columns, with `<Board>` still mounted — the
 * path a reminder's push opens (D6; spec 2026-11-25, D4). `triage` is the AI's inbox (E4), and
 * `triage/<id>` the task view of one of its cards, with «‹ Triage»; `next` is «What's next?» as a
 * sheet over the board (F2); `focus/<id>` is one card in focus mode (spec 2026-11-25, D7), where a
 * card of Today goes; `review` is the Monday review (D8), where the board goes by itself, with
 * `replace`, while a close is pending (crit. 5.1). `''`, `<id>`, `next`, `focus/<id>` and `review` all
 * return `<Board>` IN THE SAME POSITION, so Preact keeps its state between them — `useMotionBoard` and
 * the `after()` that flies a Complete from the view or the focus (D9). `cycles` and `triage` are
 * components of their own and unmount it; what must outlive that (the review's «Later») is not kept in
 * `<Board>`'s state. A card id is a UUIDv7, so it can never be one of these words. A bare `focus` is
 * not an id either.
 *
 * THE MONTH (spec 2026-11-28-calendario, D7): `month` is the daemon's month and `month/<YYYY-MM>` that
 * one, a screen of its own like `cycles` (a malformed month is the daemon's, crit. 1.1); `month/<YYYY-
 * MM>/<id>` is the task view with «‹ Month», which goes back to the same month — the `<Board>` again,
 * in the same position, only with its `back`.
 */

import './client.css'
import './phone.css'
import './cards.css'
import './board.css'
import './sheets.css'
import './triage.css'
import './next.css'
import './agent.css'
import './view.css'
import './swipe.css'
import './alarms.css'
import './keys.css'
import './today.css'
import './focus.css'
import './snooze.css'
import './review.css'
import './month.css'
import './day-move.css'
import './repeat.css'
import { Board } from './board.tsx'
import type { ViewProps } from './contract.ts'
import { CycleDetail, Cycles } from './cycles.tsx'
import { safeDecode } from './model.ts'
import { Month } from './month.tsx'
import { monthCardOf, monthOf } from './month-model.ts'
import { RelayGate } from './relay-gate.tsx'
import { Triage } from './triage.tsx'

const CYCLES = 'cycles'
const TRIAGE = 'triage'
const NEXT = 'next'
const FOCUS = 'focus'
const REVIEW = 'review'
const MONTH = 'month'

function TasksView(props: ViewProps) {
  // Relay mode (crit. 29b): asked alongside the screen, and the owner is taken to the board.
  return (
    <RelayGate props={props}>
      <Screen {...props} />
    </RelayGate>
  )
}

function Screen(props: ViewProps) {
  const { rest } = props
  if (rest === NEXT) return <Board props={props} openTask={undefined} asking />
  if (rest === REVIEW) return <Board props={props} openTask={undefined} reviewing />
  // `focus`, `focus/` or an id that does not decode: no card, so the focus says it is gone (crit. 3.5).
  if (rest === FOCUS || rest.startsWith(`${FOCUS}/`)) {
    return <Board props={props} openTask={undefined} focusing={safeDecode(rest.slice(FOCUS.length + 1)) ?? ''} />
  }
  if (rest === TRIAGE) return <Triage props={props} editing={undefined} />
  if (rest.startsWith(`${TRIAGE}/`)) return <Triage props={props} editing={safeDecode(rest.slice(TRIAGE.length + 1))} />
  if (rest === MONTH || rest.startsWith(`${MONTH}/`)) {
    const month = monthOf(rest)
    const card = monthCardOf(rest)
    if (month === undefined || card === undefined) return <Month props={props} month={month} />
    return <Board props={props} openTask={card} back={{ label: 'Month', go: () => props.navigate(`${MONTH}/${month}`) }} />
  }
  if (rest === CYCLES) return <Cycles props={props} />
  if (rest.startsWith(`${CYCLES}/`)) return <CycleDetail key={rest} props={props} id={rest.slice(CYCLES.length + 1)} />
  // A malformed segment (`%E0%A4%A`) opens no card rather than blanking the screen.
  return <Board props={props} openTask={rest === '' ? undefined : safeDecode(rest)} />
}

// Its own bar (redesign A): the cycle and the week are the first line of the screen.
export const tasksClient = { id: 'tasks', View: TasksView, ownsTopBar: true }
