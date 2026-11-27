/**
 * The way back from focus to the Today lane (design D7; crit. 3.4). Focus is drawn in place of the
 * columns, so leaving it (‹ or Complete) mounts the lane again with the keyboard's focus on `<body>`
 * and the row scrolled to its start. This hook remembers which card of Today opened the focus and, on
 * the way back, focuses it again and scrolls it into view.
 *
 * A card that is no longer in the lane (Complete takes it out; another device may have) leaves the
 * focus on the row itself. A focus opened from elsewhere (the task view's Focus) restores nothing.
 */

import { useCallback, useEffect, useRef } from 'preact/hooks'

export interface TodayReturn {
  /** Opens `focus/<id>` for a card of Today, remembering it. */
  readonly open: (id: string) => void
  /** The card was completed from focus: it leaves the lane, so the way back focuses the row. */
  readonly completed: () => void
}

function restore(id: string | undefined): void {
  const card = id === undefined ? null : document.querySelector<HTMLElement>(`[data-today-card="${CSS.escape(id)}"]`)
  const target = card ?? document.querySelector<HTMLElement>('[data-today-lane]')
  target?.focus({ preventScroll: true })
  target?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
}

export function useTodayReturn(focusing: string | undefined, navigate: (rest: string) => void): TodayReturn {
  // `null`: no focus opened from Today; `undefined` inside: opened from it, the card since left.
  const from = useRef<{ readonly id: string | undefined } | null>(null)
  const wasFocusing = useRef(focusing !== undefined)

  useEffect(() => {
    const left = wasFocusing.current && focusing === undefined
    wasFocusing.current = focusing !== undefined
    if (!left || from.current === null) return
    restore(from.current.id)
    from.current = null
  }, [focusing])

  const open = useCallback(
    (id: string) => {
      from.current = { id }
      navigate(`focus/${encodeURIComponent(id)}`)
    },
    [navigate],
  )
  const completed = useCallback(() => {
    if (from.current !== null) from.current = { id: undefined }
  }, [])
  return { open, completed }
}
