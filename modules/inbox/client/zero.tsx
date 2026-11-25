/** Inbox zero, stamped, with what became of the to-dos written below. */

import { useLayoutEffect, useRef } from 'preact/hooks'
import { seconds } from './model.ts'
import { stampZero } from './motion.ts'
import type { Tally } from './pile-model.ts'

export function Zero({ tally, ms }: { readonly tally: Tally; readonly ms: number | undefined }) {
  const stamp = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => stampZero(stamp.current), [])
  return (
    <div class="i-empty i-zero" role="status">
      <span ref={stamp} class="i-zero-stamp mono">
        Inbox zero
      </span>
      <p class="i-balance">
        {tally.done} done · {tally.later} later · {tally.tasks} to Tasks
        {ms === undefined ? null : (
          <>
            <br />
            in {seconds(ms)}
          </>
        )}
      </p>
    </div>
  )
}
