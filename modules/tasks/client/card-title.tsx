/**
 * A card's title edited in place (design D5, «Edición del título en línea»; crit. 2.11).
 *
 * `TitleField` is the `<input maxLength=200>` that takes the title's place: Enter sends the edit
 * (not the Enter that ends an IME composition, `submitsTitle`), Escape cancels it, and so does leaving
 * the field for another control or the page — nothing is sent that Enter did not send. The window
 * losing the focus (another app, another tab: `relatedTarget` null and the document unfocused) keeps
 * the edit and what was typed; the focus comes back to the field with the window. What is sent is
 * `renameOf`'s (trimmed; empty, only spaces or unchanged sends nothing and just closes).
 *
 * `useTitleClick` lets a double click on the title (the desk only) enter the edit. The first click of
 * a double click would open the view, which takes the columns away, so a click ON THE TITLE waits
 * `DOUBLE_CLICK_MS` for a second one before it opens; a click anywhere else on the card opens at once.
 */

import { useCallback, useEffect, useRef } from 'preact/hooks'
import { MAX_TITLE_CHARS, renameOf, submitsTitle } from './keys-model.ts'

/** How long a click on the title waits for a second click before it opens the view. */
const DOUBLE_CLICK_MS = 250

export function TitleField({
  title,
  onRename,
  onCancel,
}: {
  readonly title: string
  readonly onRename: (title: string) => void
  readonly onCancel: () => void
}) {
  const field = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  const later = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => {
    field.current?.focus()
    field.current?.select()
  }, [])

  useEffect(() => () => clearTimeout(later.current), [])

  const onKeyDown = (event: KeyboardEvent): void => {
    const enter = submitsTitle(event.key, event.isComposing, event.keyCode)
    if (!enter && event.key !== 'Escape') return
    // Neither reaches the board's keys, the drag's Escape or a view's.
    event.preventDefault()
    event.stopPropagation()
    done.current = true
    const next = enter ? renameOf((event.currentTarget as HTMLInputElement).value, title) : undefined
    if (next === undefined) onCancel()
    else onRename(next)
  }
  return (
    <input
      ref={field}
      class="t-card-title t-title-input"
      aria-label={`Edit title of ${title}`}
      defaultValue={title}
      maxLength={MAX_TITLE_CHARS}
      onKeyDown={onKeyDown}
      onBlur={(event: FocusEvent) => {
        if (done.current) return
        if (event.relatedTarget !== null) return onCancel()
        // No new target: the window went, or a click on nothing. Which, the next task tells.
        clearTimeout(later.current)
        later.current = setTimeout(() => {
          if (!done.current && document.hasFocus() && document.activeElement !== field.current) onCancel()
        })
      }}
    />
  )
}

/**
 * The card's click: on the title, with `edit` (the desk), it waits for a double click; otherwise it
 * opens. The pending open is dropped if the card goes.
 */
export function useTitleClick(id: string, open: (id: string) => void, edit: ((id: string) => void) | undefined): (event: MouseEvent) => void {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  return useCallback(
    (event: MouseEvent): void => {
      const onTitle = event.target instanceof Element && event.target.closest('.t-card-title') !== null
      if (edit === undefined || !onTitle) {
        open(id)
        return
      }
      clearTimeout(timer.current)
      timer.current = undefined
      if (event.detail >= 2) {
        edit(id)
        return
      }
      timer.current = setTimeout(() => {
        timer.current = undefined
        open(id)
      }, DOUBLE_CLICK_MS)
    },
    [id, open, edit],
  )
}
