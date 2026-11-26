/**
 * The phone's board (redesign A, design D3): the tabs — one per column, with its count — one column
 * at a time, and the capture fixed at the bottom. No dragging: a card opens as a sheet, and «Move to…»
 * is in it. The capture adds to Backlog from the Backlog tab and to Todo from any other.
 *
 * The column carries `data-columns`: where `after()` looks for a card to fly (design D1).
 */

import type { Api as DictationApi } from '../../shared/dictation/contract.ts'
import type { Task } from '../types.ts'
import { QuickCapture, type Target } from './capture.tsx'
import { ColumnList } from './card.tsx'
import type { Source } from './flight-model.ts'
import { labelOf, type Column } from './model.ts'
import { Tabs } from './phone.tsx'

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
}: {
  readonly tab: Column
  readonly setTab: (column: Column) => void
  readonly columns: Readonly<Record<Column, readonly Task[]>>
  readonly today: string
  readonly open: (id: string) => void
  readonly add: (title: string, status: Target) => Promise<boolean>
  readonly capture: (text: string) => Promise<boolean>
  readonly dictation: DictationApi | undefined
  readonly isHidden: (id: string, source: Source) => boolean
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
        <ColumnList key={tab} status={tab} cards={columns[tab]} today={today} open={open} dragging={undefined} isHidden={isHidden} />
      </div>
      <QuickCapture
        sticky
        target={target}
        label={labelOf(target)}
        add={add}
        capture={capture}
        {...(dictation === undefined ? {} : { dictation })}
      />
    </>
  )
}
