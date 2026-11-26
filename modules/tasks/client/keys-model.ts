/**
 * The desk's shortcuts and the selection they move (design D5, «Atajos»; crit. 2.10), and the title
 * edited in place (crit. 2.11). Pure: `use-board-keys.ts` reads the event and the DOM, this decides.
 *
 * A KEY IS NOT THE BOARD'S with meta, ctrl or alt held, inside a field (`input`, `textarea`, `select`,
 * a `contenteditable`), on a widget with keys of its own (a menu, a menu item, a `role=button`, a
 * tab, a `summary`, a `label`), or while a sheet or a dialog is open. Enter opens only with the focus
 * on the page or inside a card; on a button or a link it is the browser's click, so it is not a second
 * «open». A letter reads the same in either case, as `N` does (`useCaptureKey`, which keeps `N`).
 *
 * `step` STOPS AT THE ENDS: `j` on the last card stays there, it does not wrap to the first (a wrap
 * jumps the focus across the whole board with no warning). With nothing selected, `j` takes the first
 * card and `k` the last.
 */

import type { Priority } from '../types.ts'

export type Command =
  | { readonly kind: 'select'; readonly step: 1 | -1 }
  | { readonly kind: 'complete' }
  | { readonly kind: 'priority'; readonly value: Priority }
  | { readonly kind: 'edit' }
  | { readonly kind: 'open' }
  /** Given now; the board ignores it until snoozing exists (phase 4). */
  | { readonly kind: 'snooze' }
  | { readonly kind: 'undo' }

export interface Mods {
  readonly meta: boolean
  readonly ctrl: boolean
  readonly alt: boolean
}

export interface KeyTarget {
  /** The focused element's `tagName`, upper case as the DOM gives it. */
  readonly tag: string
  readonly editable: boolean
  /** A sheet or a dialog is open. */
  readonly inDialog: boolean
  /** The focus is a card (`[data-card]`) or inside one. */
  readonly inCard: boolean
  /** The focus is in a widget with keys of its own (see the top of the file). */
  readonly inWidget: boolean
}

/** The limit of `packages/tasks/src/shape.ts` (`MAX_TITLE_CHARS`): a module imports only core. */
export const MAX_TITLE_CHARS = 200

const FIELDS: ReadonlySet<string> = new Set(['INPUT', 'TEXTAREA', 'SELECT'])
const CLICKABLE: ReadonlySet<string> = new Set(['BUTTON', 'A'])

const LETTERS: Readonly<Record<string, Command>> = {
  j: { kind: 'select', step: 1 },
  k: { kind: 'select', step: -1 },
  x: { kind: 'complete' },
  e: { kind: 'edit' },
  s: { kind: 'snooze' },
  z: { kind: 'undo' },
}

const PRIORITIES: Readonly<Record<string, Priority>> = { '0': 0, '1': 1, '2': 2, '3': 3, '4': 4 }

export function commandOf(key: string, mods: Mods, target: KeyTarget): Command | undefined {
  if (mods.meta || mods.ctrl || mods.alt) return undefined
  if (target.editable || target.inDialog || target.inWidget || FIELDS.has(target.tag)) return undefined
  if (key === 'Enter') return CLICKABLE.has(target.tag) || !(target.inCard || target.tag === 'BODY') ? undefined : { kind: 'open' }
  const value = PRIORITIES[key]
  if (value !== undefined) return { kind: 'priority', value }
  return key.length === 1 ? LETTERS[key.toLowerCase()] : undefined
}

/** The card `by` places on from `current` in `order`; stops at the ends (see the top of the file). */
export function step(order: readonly string[], current: string | undefined, by: 1 | -1): string | undefined {
  if (order.length === 0) return undefined
  const at = current === undefined ? -1 : order.indexOf(current)
  if (at === -1) return by === 1 ? order[0] : order[order.length - 1]
  return order[Math.min(order.length - 1, Math.max(0, at + by))]
}

/** Where the selection goes when its card leaves the board (`x`): the next card, or the one before. */
export function neighbourOf(order: readonly string[], id: string): string | undefined {
  const at = order.indexOf(id)
  if (at === -1) return undefined
  return order[at + 1] ?? order[at - 1]
}

/** The title to send for an edit in place, or `undefined` when there is nothing to send (crit. 2.11). */
export function renameOf(draft: string, current: string): string | undefined {
  const title = draft.trim().slice(0, MAX_TITLE_CHARS)
  return title === '' || title === current ? undefined : title
}

/** The `keyCode` a browser gives a key that an IME is composing. */
const IME_KEY_CODE = 229

/** Enter in the title's field sends it — not the Enter that ends an IME composition (crit. 2.11). */
export function submitsTitle(key: string, isComposing: boolean, keyCode: number): boolean {
  return key === 'Enter' && !isComposing && keyCode !== IME_KEY_CODE
}

export interface FocusCase {
  readonly selected: boolean
  readonly editing: boolean
  /** The card was being edited until this change. */
  readonly wasEditing: boolean
  /** The focus is on the page (`body`) or inside the card: nobody else holds it. */
  readonly focusFree: boolean
}

/**
 * Whether the selected card takes the focus: when it becomes selected, yes (`j`/`k`); back from an
 * edit, only if the focus is free — an edit left for another control must not steal it back.
 */
export function focusesCard(at: FocusCase): boolean {
  if (!at.selected || at.editing) return false
  return at.wasEditing ? at.focusFree : true
}
