/**
 * Where the focus goes around a sheet (`sheet.tsx`), PURE so `node --test` reaches it: the DOM is
 * only `isConnected` here, and indices into the sheet's tab stops.
 */

interface Placed {
  readonly isConnected: boolean
  /** `BODY` is the page itself: focus that had fallen there, not a place it was given (calendario P8). */
  readonly tagName?: string
}

/**
 * Where the focus goes back when a sheet closes: where it was (`before`) while that is still on the
 * page — and it is not the page itself, `<body>`, where focus falls when what had it was removed; else
 * what `fallback` names (the selected card, the board), if that is on the page. `false` from
 * `fallback` leaves the focus alone: the sheet closed to open something that takes it.
 */
export function returnTarget<T extends Placed>(before: T | null, fallback: (() => T | null | false) | undefined): T | undefined {
  const chosen = fallback?.()
  if (chosen === false) return undefined
  if (before?.isConnected === true && before.tagName !== 'BODY') return before
  return chosen?.isConnected === true ? chosen : undefined
}

/**
 * The stop Tab moves to, so it never leaves the sheet (`aria-modal`): from the last to the first, and
 * Shift+Tab from the first to the last. `at` is -1 when the focus is on none of them (the title). Between
 * two stops it is the browser's: `undefined`.
 */
export function tabTo(at: number, count: number, back: boolean): number | undefined {
  if (count === 0) return undefined
  const first = 0
  const last = count - 1
  if (at === -1) return back ? last : first
  if (back) return at === first ? last : undefined
  return at === last ? first : undefined
}
