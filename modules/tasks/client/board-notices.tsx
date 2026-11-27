/**
 * The board's notices that are not about one card: before its first read («Loading the board…», or the
 * error with «Try again»), and «W42 is still open» after «Later» on the close (criterion 17).
 */

import { TopBar } from './bar.tsx'
import { ErrorNotice } from './notice.tsx'

export function BoardLoading({
  error,
  retry,
  pendingTotal,
  onMenu,
}: {
  readonly error: string | undefined
  readonly retry: () => void
  readonly pendingTotal: number
  readonly onMenu: () => void
}) {
  return (
    <>
      <TopBar pendingTotal={pendingTotal} onMenu={onMenu}>
        <div class="title">
          <h1>Tasks</h1>
        </div>
      </TopBar>
      <div class="t-screen t-pad">
        {error === undefined ? (
          <div class="t-loading dim-3" role="status">
            Loading the board…
          </div>
        ) : (
          <ErrorNotice message={error} action={{ label: 'Try again', run: retry }} />
        )}
      </div>
    </>
  )
}

export function StillOpen({ open, current, onClose }: { readonly open: string; readonly current: string; readonly onClose: () => void }) {
  return (
    <div class="notice ask t-pad-x" role="status">
      <div class="head">{open.slice(5)} is still open</div>
      <p>
        Close it to start {current.slice(5)}. Cards added now go to {open.slice(5)}.
      </p>
      <div class="acts">
        <button type="button" class="btn sm" onClick={onClose}>
          Close {open.slice(5)}
        </button>
      </div>
    </div>
  )
}
