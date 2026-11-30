/**
 * A future occurrence, tapped in the month (spec 2026-11-28-calendario, design D9; crit. 4.2): «Complete»,
 * «Move to day…», «Open» and «Edit series».
 *
 * THE FIRST THREE MAKE IT A CARD FIRST (`POST /series/:id/materialize`, crit. 3.11), then do what they
 * do to any card — the daemon notes the day as made, so it never comes back as virtual. «EDIT SERIES»
 * MAKES NO CARD: it reads the series and opens «Repeat» on it, saved with `POST /series/:id` (crit. 3.9),
 * where «Use this card…» does not appear.
 *
 * What each does is the month's (`month.tsx`): this sheet only says the day and the series, and which.
 * A failure is said here (`role="alert"`): the page's notice is behind the sheet.
 */

import { useState } from 'preact/hooks'
import { Icon } from './icon.tsx'
import { dayTitle, type OccurrenceItem } from './month-model.ts'
import { repeatsLine } from './repeat-model.ts'
import { Sheet } from './sheet.tsx'

export interface OccurrenceActions {
  readonly complete: () => Promise<boolean>
  /** Made a card: the month opens «Move to day» on it. */
  readonly move: () => Promise<boolean>
  readonly open: () => Promise<boolean>
  readonly edit: () => Promise<boolean>
}

export function OccurrenceSheet({
  item,
  actions,
  error,
  onClose,
  focusBack,
}: {
  readonly item: OccurrenceItem
  readonly actions: OccurrenceActions
  readonly error: string | undefined
  readonly onClose: () => void
  /** Where the focus goes once its row is gone: the occurrence just became a card. */
  readonly focusBack?: () => HTMLElement | null | false
}) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const run = async (act: () => Promise<boolean>): Promise<void> => {
    if (busy) return
    setBusy(true)
    setFailed(false)
    let done = false
    try {
      done = await act()
    } catch {
      // An action is not meant to reject; if one does, the sheet says so rather than going quiet.
      done = false
    } finally {
      setBusy(false)
    }
    if (!done) setFailed(true)
  }
  const { series } = item
  const button = (label: string, act: () => Promise<boolean>, primary = false) => (
    <button type="button" class={primary ? 'btn primary' : 'btn'} aria-disabled={busy} onClick={() => void run(act)}>
      {label}
    </button>
  )
  return (
    // While an action is on its way the sheet does not close: its answer would act on whatever came next.
    <Sheet id="t-occurrence-title" title={series.title} onClose={() => !busy && onClose()} {...(focusBack === undefined ? {} : { focusBack })}>
      <p class="t-occurrence-when dim-2">
        <Icon name="repeat" size={14} />
        {dayTitle(item.date)}
        {'time' in item && item.time !== undefined ? <span class="num"> · {item.time}</span> : null}
      </p>
      <p class="t-occurrence-series dim-2">{repeatsLine({ repeat: series.repeat, remindTime: series.remindTime, until: null })}</p>
      <div class="t-occurrence-actions">
        {button('Complete', actions.complete, true)}
        {button('Move to day…', actions.move)}
        {button('Open', actions.open)}
        {button('Edit series', actions.edit)}
      </div>
      {failed ? (
        <p class="t-move-error" role="alert">
          {error ?? 'That did not go through.'}
        </p>
      ) : null}
    </Sheet>
  )
}
