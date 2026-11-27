/**
 * A sheet: its title (or a field marked `autofocus`) takes focus, Escape and the scrim close it, and
 * focus goes back where it was. The shell's `.sheet` and `.scrim`, shared by name — the pattern of the
 * sessions module's sheet, written again here because a module imports nothing from another.
 *
 * REDESIGN A adds two things: a FOOT that stays at the bottom of the sheet while its body scrolls (the
 * card's Save, the close's «Close W42»), and two shapes of head — a title, or a small crumb above a
 * card whose own title is the first field.
 *
 * MODAL FOR REAL (`aria-modal`): Tab cycles inside the sheet on top (`tabTo`), and what is beside it in
 * its parent (the board, the view) is `inert` while it is open — only what this sheet made inert is let
 * go, and other sheets are left as they are. On close the focus goes back where it was; when that is
 * gone (a card that sank, a chip that went away) to `focusBack`'s target, and `false` from it leaves the
 * focus alone (`returnTarget`, `sheet-model.ts`).
 */

import type { ComponentChildren } from 'preact'
import { useEffect, useRef } from 'preact/hooks'
import { Icon } from './icon.tsx'
import { returnTarget, tabTo } from './sheet-model.ts'

const STOPS = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** Makes inert what is beside `dialog` in its parent, sheets aside; the answer lets go of exactly those. */
function inertAround(dialog: Element | null | undefined): () => void {
  const beside = [...(dialog?.parentElement?.children ?? [])].filter(
    (el) => el !== dialog && !el.matches('.sheet, .scrim') && !el.hasAttribute('inert'),
  )
  for (const el of beside) el.setAttribute('inert', '')
  return () => {
    for (const el of beside) el.removeAttribute('inert')
  }
}

/** Tab on the sheet on top: from its last stop to its first and back, never out of it. */
function trapTab(event: KeyboardEvent, sheet: Element): void {
  const stops = [...sheet.querySelectorAll<HTMLElement>(STOPS)]
  const to = tabTo(stops.indexOf(document.activeElement as HTMLElement), stops.length, event.shiftKey)
  if (to === undefined) return
  event.preventDefault()
  stops[to]?.focus()
}

export function Sheet({
  id,
  title,
  onClose,
  children,
  foot,
  crumb = false,
  wide = false,
  focusBack,
}: {
  readonly id: string
  readonly title: ComponentChildren
  readonly onClose: () => void
  readonly children: ComponentChildren
  /** Stays in view at the bottom; nothing when absent. */
  readonly foot?: ComponentChildren
  /** The head is a small line of context, not the title. */
  readonly crumb?: boolean
  /** On a wide screen, a wider dialog: for a list with a choice on every row. */
  readonly wide?: boolean
  /** Where the focus goes on close when where it was is gone; `false`: leave it (something else takes it). */
  readonly focusBack?: () => HTMLElement | null | false
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  const back = useRef(focusBack)
  back.current = focusBack
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    const sheet = heading.current?.closest('.sheet')
    const letGo = inertAround(sheet)
    const field = sheet?.querySelector<HTMLElement>('[autofocus]')
    ;(field ?? heading.current)?.focus()
    const onKey = (event: KeyboardEvent) => {
      // Only the sheet on top: with «Run agent» over a card, one Escape closes «Run agent», not both.
      const sheets = document.querySelectorAll('.sheet')
      if (sheet == null || sheets[sheets.length - 1] !== sheet) return
      if (event.key === 'Tab') trapTab(event, sheet)
      else if (event.key === 'Escape') close.current()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      // Inert things take no focus: let go first. Where to is asked once this render is on the page —
      // the card that sank, the chip of the last one, leave in the same render as the sheet.
      letGo()
      queueMicrotask(() => returnTarget(before, back.current)?.focus())
    }
  }, [])
  const classes = ['sheet', 't-sheet', wide ? 't-sheet-wide' : '', foot === undefined ? '' : 't-sheet-footed']
  return (
    <>
      <div class="scrim" onClick={onClose} />
      <div class={classes.filter((c) => c !== '').join(' ')} role="dialog" aria-modal="true" aria-labelledby={id}>
        <div class="grab" />
        <div class={crumb ? 't-sheet-head t-sheet-crumb' : 't-sheet-head'}>
          <h2 id={id} ref={heading} tabIndex={-1}>
            {title}
          </h2>
          <button type="button" class="icon-btn" aria-label="Close" onClick={onClose}>
            <Icon name="x" size={18} />
          </button>
        </div>
        {children}
        {foot === undefined ? null : <div class="t-sheet-foot">{foot}</div>}
      </div>
    </>
  )
}
