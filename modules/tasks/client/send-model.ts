/**
 * The shape of what `send` resolves with (design D1), here so it has a test: `use-board.ts` is a hook,
 * and the repo does not mount hooks in its tests (requirements §0.13).
 *
 * `status` is what `apps/web/src/api.ts` puts on the `Error` it throws: the HTTP status of an answer,
 * or `0` when there was none. Read structurally, never with `instanceof` (CLAUDE.md §1). Anything else
 * that was thrown also counts as «no answer», so a caller deciding on `409` never mistakes it for one.
 */

import { messageOf } from './model.ts'

/** No answer from the daemon: the request never got one. */
export const NO_ANSWER = 0

export type SendResult<T> =
  /** `read`: the board was read again after the post. A flight is confirmed only with it (design D1). */
  | { readonly ok: true; readonly value: T; readonly read: boolean }
  | { readonly ok: false; readonly status: number; readonly message: string }

export function resultOf(cause: unknown): { readonly ok: false; readonly status: number; readonly message: string } {
  const status = (cause as { status?: unknown } | null | undefined)?.status
  return { ok: false, status: typeof status === 'number' ? status : NO_ANSWER, message: messageOf(cause) }
}

/** The notice after a clear: with `only`, it goes only if it is still that one — a newer notice stays. */
export function errorAfterClear(now: string | undefined, only: string | undefined): string | undefined {
  return only === undefined || now === only ? undefined : now
}
