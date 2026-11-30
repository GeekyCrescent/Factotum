/**
 * What the month does with a future occurrence (spec 2026-11-28-calendario, design D9; crit. 4.2): its
 * sheet, and «Edit series» turning into «Repeat» on the series. Its own file so `month.tsx` stays the
 * screen's layout.
 *
 * - «Complete»: made a card, then moved to Done (`POST /tasks/:id/move`), as any Complete.
 * - «Move to day…»: made a card, then the month's «Move to day» sheet on it.
 * - «Open»: made a card, then its view with «‹ Month».
 * - «Edit series»: `GET /series/:id`, and «Repeat» saves with `POST /series/:id` — NO card is made.
 */

import { useState } from 'preact/hooks'
import type { Series, Task } from '../types.ts'
import type { Api } from './contract.ts'
import type { MovableCard } from './day-move-sheet.tsx'
import type { OccurrenceItem } from './month-model.ts'
import { OccurrenceSheet } from './occurrence-sheet.tsx'
import { RepeatSheet } from './repeat-sheet.tsx'

export function OccurrenceFlow({
  item,
  month,
  today,
  api,
  error,
  post,
  materialize,
  navigate,
  onMoveCard,
  onClose,
}: {
  readonly item: OccurrenceItem
  readonly month: string
  readonly today: string
  readonly api: Api
  readonly error: string | undefined
  readonly post: (path: string, body: unknown) => Promise<boolean>
  readonly materialize: (seriesId: string, date: string) => Promise<Task | undefined>
  readonly navigate: (rest: string) => void
  /** A card made of this day, handed to the month's «Move to day». */
  readonly onMoveCard: (card: MovableCard) => void
  readonly onClose: () => void
}) {
  const [editing, setEditing] = useState<Series | undefined>(undefined)
  const seriesPath = `series/${encodeURIComponent(item.series.id)}`
  const made = (): Promise<Task | undefined> => materialize(item.series.id, item.date)

  const actions = {
    complete: async (): Promise<boolean> => {
      const card = await made()
      if (card === undefined) return false
      const done = await post(`tasks/${encodeURIComponent(card.id)}/move`, { status: 'done' })
      if (done) onClose()
      return done
    },
    move: async (): Promise<boolean> => {
      const card = await made()
      if (card === undefined) return false
      onClose()
      onMoveCard({ id: card.id, title: card.title, status: card.status, due: card.due })
      return true
    },
    open: async (): Promise<boolean> => {
      const card = await made()
      if (card === undefined) return false
      navigate(`month/${month}/${encodeURIComponent(card.id)}`)
      return true
    },
    edit: async (): Promise<boolean> => {
      try {
        setEditing(await api.get<Series>(seriesPath))
        return true
      } catch {
        // The sheet says it did not go through; the series is read again on the next try.
        return false
      }
    },
  }

  if (editing !== undefined) {
    return (
      <RepeatSheet
        series={editing}
        today={today}
        error={error}
        onSave={(body) => post(seriesPath, body)}
        onStop={() => post(`${seriesPath}/stop`, {})}
        onClose={onClose}
      />
    )
  }
  return <OccurrenceSheet item={item} actions={actions} error={error} onClose={onClose} />
}
