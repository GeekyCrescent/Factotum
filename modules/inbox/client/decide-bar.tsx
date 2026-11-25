/**
 * The three buttons that match the gestures. Holding «Later» opens the times; a plain press is
 * tomorrow at 9:00, as a swipe is.
 */

import { useEffect, useRef, useState } from 'preact/hooks'
import { laterChoices, type Decision, type LaterChoice } from './pile-model.ts'

const HOLD_MS = 500

export function DecideBar({ disabled, onDecide }: { readonly disabled: boolean; readonly onDecide: (kind: Decision, until?: Date) => void }) {
  const [choices, setChoices] = useState<readonly LaterChoice[] | undefined>(undefined)
  const holdTimer = useRef<number | undefined>(undefined)
  const held = useRef(false)

  useEffect(() => () => window.clearTimeout(holdTimer.current), [])

  useEffect(() => {
    if (choices === undefined) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setChoices(undefined)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [choices])

  const startHold = (): void => {
    held.current = false
    holdTimer.current = window.setTimeout(() => {
      held.current = true
      setChoices(laterChoices(new Date()))
    }, HOLD_MS)
  }
  const endHold = (): void => window.clearTimeout(holdTimer.current)

  const pick = (choice: LaterChoice): void => {
    setChoices(undefined)
    onDecide('later', choice.until)
  }

  return (
    <div class="i-decide">
      <div class="i-later-wrap">
        <button
          type="button"
          class="i-decide-btn i-btn-later"
          disabled={disabled}
          aria-haspopup="menu"
          onPointerDown={startHold}
          onPointerUp={endHold}
          onPointerLeave={endHold}
          onContextMenu={(event) => event.preventDefault()}
          onClick={() => {
            if (!held.current) onDecide('later')
          }}
        >
          ← Later
        </button>
        {choices === undefined ? null : (
          <div class="i-later-menu" role="menu" aria-label="Later until">
            {choices.map((choice) => (
              <button key={choice.label} type="button" role="menuitem" onClick={() => pick(choice)}>
                {choice.label}
              </button>
            ))}
            <button type="button" role="menuitem" class="i-cancel" onClick={() => setChoices(undefined)}>
              Cancel
            </button>
          </div>
        )}
      </div>
      <button type="button" class="i-decide-btn i-btn-tasks" disabled={disabled} onClick={() => onDecide('tasks')}>
        ↑ To Tasks
      </button>
      <button type="button" class="i-decide-btn i-btn-done" disabled={disabled} onClick={() => onDecide('done')}>
        Done →
      </button>
    </div>
  )
}
