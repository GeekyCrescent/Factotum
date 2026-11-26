/**
 * The phone's board (redesign A, design D3): the tabs — one per column, with its count — one column
 * at a time, and the capture fixed at the bottom. No dragging: a card opens as a sheet, and «Move to…»
 * is in it. Each card is a `SwipeRow`: right completes it (crit. 2.1), left snoozes it (4.1). The capture adds to Backlog from the Backlog tab and to Todo from any other.
 *
 * The column carries `data-columns`: where `after()` looks for a card to fly (design D1).
 */

import type { Api as DictationApi } from '../../shared/dictation/contract.ts'
import type { Task } from '../types.ts'
import { QuickCapture, type Target } from './capture.tsx'
import { ColumnList } from './card.tsx'
import type { Source } from './flight-model.ts'
import type { Landing } from './land-capture.ts'
import { labelOf, type Column } from './model.ts'
import { Tabs } from './phone.tsx'
import { SwipeRow } from './swipe-row.tsx'

export function PhoneBoard({
  tab,
  setTab,
  columns,
  today,
  open,
  add,
  capture,
  dictation,
  isHidden,
  land,
  complete,
  snooze,
}: {
  readonly tab: Column
  readonly setTab: (column: Column) => void
  readonly columns: Readonly<Record<Column, readonly Task[]>>
  readonly today: string
  readonly open: (id: string) => void
  readonly add: (title: string, status: Target) => Promise<string | undefined>
  readonly capture: (text: string) => Promise<string | undefined>
  readonly dictation: DictationApi | undefined
  readonly isHidden: (id: string, source: Source) => boolean
  /** A capture was saved: where it lands (crit. 1.7). */
  readonly land: (landing: Landing) => void
  /** A swipe to Done (`use-motion-board.ts:complete`). */
  readonly complete: (task: Task, face: HTMLElement) => void
  /** A swipe to the left: the snooze sheet (`use-snooze.ts:begin`). */
  readonly snooze: (task: Task) => void
}) {
  const counts: Record<Column, number> = {
    backlog: columns.backlog.length,
    todo: columns.todo.length,
    in_progress: columns.in_progress.length,
    blocked: columns.blocked.length,
    done: columns.done.length,
    canceled: columns.canceled.length,
  }
  const target: Target = tab === 'backlog' ? 'backlog' : 'todo'
  return (
    <>
      <Tabs tab={tab} setTab={setTab} counts={counts} />
      <div class="t-phone-column" data-columns>
        <ColumnList
          key={tab}
          status={tab}
          cards={columns[tab]}
          today={today}
          open={open}
          dragging={undefined}
          isHidden={isHidden}
          row={(task) => <SwipeRow key={task.id} task={task} today={today} open={open} complete={complete} snooze={snooze} />}
        />
      </div>
      <QuickCapture
        sticky
        target={target}
        label={labelOf(target)}
        add={add}
        capture={capture}
        land={land}
        {...(dictation === undefined ? {} : { dictation })}
      />
    </>
  )
}
