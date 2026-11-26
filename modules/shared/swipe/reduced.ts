/**
 * Whether the owner asked for less motion (requirements §0.2).
 *
 * `base.css` already cancels every `transform` with `!important` under this query, but a WAAPI keeps
 * RUNNING its duration unseen, and its opacity frames still apply (measured in A1). So each animation
 * asks here first and turns into a short fade instead of an invisible 400 ms wait.
 *
 * Read on every call, never cached: the setting can change while the page is open. With no
 * `matchMedia` (no browser), the answer is «no». Imports nothing: `modules/shared` depends on no module.
 */

export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

export function isReducedMotion(): boolean {
  return typeof globalThis.matchMedia === 'function' && globalThis.matchMedia(REDUCED_MOTION_QUERY).matches
}
