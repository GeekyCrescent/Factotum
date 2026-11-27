/**
 * The stack of the Monday review (crit. 5.4 to 5.6, design D8, «stack.tsx»): the carried cards as a
 * pile — the top one and two peeking under it — in `carriedOf`'s order, and the close.
 *
 * DECIDING the top card, three ways each, all local until the close:
 * - a swipe (`useSwipe` of `shared/`, `enabled = {right, up, left}`): right on to the new cycle, up to
 *   Backlog, left to Cancel (`DIRECTION_OF`). While it moves nothing re-renders: `paint` sets the
 *   card's transform and the stamp that names where it goes, on refs. Let go short, it springs back;
 * - the buttons under the pile;
 * - `→ ↑ ←` (no modifier, not in a field: `stackCommandOf`), and `z` takes back the last step.
 * A decided card flies off its way (`stackFly`, `MS.stackFly`) and only then leaves the pile; while it
 * flies, nothing else is decided. «All to Wnn» and «All to Backlog» decide every card left, in one step.
 *
 * REDUCED-MOTION: the card does not move under the finger; the stamp shows in opacity, in proportion to
 * the way, with the same threshold and the same end. The flight is a fade (`motion.ts`).
 *
 * THE CLOSE (crit. 5.6): deciding the last card, or «Close Wnn», sends ONE `cycles/close` with every
 * decision (`movesOf`; the cards left go on, the default). A ref guards it: no second send while one is
 * out. What the answer means is `closeOutcomeOf`: closed, or a 409 (closed on another device) — then the
 * board, already read again by `send`, has nothing to close and `use-review-route.ts` takes it back; a
 * 409 says nothing more, so its notice is cleared. Any other error keeps the pile and its decisions,
 * with the board's notice, to retry.
 */

import { useEffect, useRef, useState } from 'preact/hooks'
import { isReducedMotion } from '../../shared/swipe/reduced.ts'
import { rubber, type Direction } from '../../shared/swipe/swipe-model.ts'
import { useSwipe } from '../../shared/swipe/use-swipe.ts'
import type { CycleId, Task } from '../types.ts'
import { StatusGlyph } from './glyphs.tsx'
import { isOverdue, labelOf, shortDay, type Decision } from './model.ts'
import { easing, MS, stackFly, SWIPE_THRESHOLD } from './motion.ts'
import {
  closeOutcomeOf, decide, decideAll, decisionOf, DIRECTION_OF, movesOf, remaining, reviewOf, stackCommandOf, undo, type Review,
} from './review-model.ts'
import { targetOf } from './use-board-keys.ts'
import type { BoardState } from './use-board.ts'

/** The top card and two peeking under it. */
const STACK_VISIBLE = 3
/** How far the card tilts as it is dragged sideways: one degree per this many pixels. */
const DRAG_TILT_PX = 24
const EVERY_WAY: ReadonlySet<Direction> = new Set(['right', 'up', 'left'])

interface Props {
  readonly carried: readonly Task[]
  readonly today: string
  readonly from: CycleId
  /** The cycle the cards that go on land in: the one open now («W49»). */
  readonly to: string
  readonly send: BoardState['send']
  readonly clearError: () => void
  readonly onLater: () => void
}

/** The way a finger at `dx, dy` points to, if any: down is no decision. */
function wayOf(dx: number, dy: number): Direction | undefined {
  if (dx !== 0) return dx > 0 ? 'right' : 'left'
  return dy < 0 ? 'up' : undefined
}

export function Stack({ carried, today, from, to, send, clearError, onLater }: Props) {
  const [state, setState] = useState<Review>(() => reviewOf(carried.map((task) => task.id)))
  const [sending, setSending] = useState(false)
  // The newest state, for a key or a landing that comes before the next render.
  const latest = useRef(state)
  const flying = useRef(false)
  const closing = useRef(false)
  // The top card is looked up in the pile, not held by a ref that moves from card to card.
  const pile = useRef<HTMLDivElement>(null)
  const reduced = useRef(false)
  const width = useRef(0)
  const fromLabel = from.slice(5)
  const label: Readonly<Record<Decision, string>> = { next: to, backlog: 'Backlog', cancel: 'Cancel' }
  const left = remaining(state)
  const byId = new Map(carried.map((task) => [task.id, task] as const))

  const close = async (decided: Review): Promise<void> => {
    // One close at a time; and not while a card is in the air, whose decision would be left out.
    if (closing.current || flying.current) return
    closing.current = true
    setSending(true)
    const result = await send('cycles/close', { from, moves: movesOf(decided) })
    if (closeOutcomeOf(result) === 'elsewhere') clearError()
    closing.current = false
    setSending(false)
  }

  /** The new state, and the close if it just decided the last card. */
  const apply = (next: Review): void => {
    const before = latest.current
    if (next === before) return
    latest.current = next
    setState(next)
    if (remaining(next).length === 0 && remaining(before).length > 0) void close(next)
  }

  const busy = (): boolean => flying.current || closing.current
  const topCard = (): HTMLElement | null => pile.current?.querySelector<HTMLElement>('.t-stack-top') ?? null
  const stampOf = (card: HTMLElement | null): HTMLElement | null => card?.querySelector<HTMLElement>('.t-stack-stamp') ?? null

  /** Decides the top card: it flies off its way, then leaves the pile. `false` when it could not. */
  const commit = (d: Decision): boolean => {
    const id = remaining(latest.current)[0]
    if (id === undefined || busy()) return false
    flying.current = true
    const el = topCard()
    const flight = el === null ? Promise.resolve() : stackFly(el, DIRECTION_OF[d], el.style.transform, MS.stackFly)
    void flight
      .catch(() => undefined)
      .then(() => {
        flying.current = false
        apply(decide(latest.current, id, d))
      })
    return true
  }

  const takeBack = (): void => {
    if (!busy()) apply(undo(latest.current))
  }
  const all = (d: Decision): void => {
    if (!busy()) apply(decideAll(latest.current, d))
  }

  const paint = (dx: number, dy: number, progress: number): void => {
    const card = topCard()
    const s = stampOf(card)
    if (card === null || s === null || busy()) return
    const way = wayOf(dx, dy)
    s.textContent = way === undefined ? '' : label[decisionOf(way)]
    s.style.opacity = String(way === undefined ? 0 : Math.min(progress, 1))
    if (reduced.current) return
    const w = width.current
    card.style.transform = `translate(${rubber(dx, w)}px, ${rubber(Math.min(dy, 0), w)}px) rotate(${dx / DRAG_TILT_PX}deg)`
  }

  const back = (): void => {
    const card = topCard()
    const s = stampOf(card)
    if (s !== null) s.style.opacity = ''
    if (card === null) return
    const was = card.style.transform
    card.style.transform = ''
    if (was !== '' && !reduced.current) card.animate([{ transform: was }, { transform: 'none' }], { duration: MS.back, easing: easing('--ease-spring') })
  }

  const swipe = useSwipe({
    enabled: EVERY_WAY,
    threshold: SWIPE_THRESHOLD,
    onMove: paint,
    onCommit: (direction) => {
      if (!commit(decisionOf(direction))) back()
    },
    onCancel: back,
  })
  const down = (event: PointerEvent): void => {
    reduced.current = isReducedMotion()
    width.current = (event.currentTarget as HTMLElement).getBoundingClientRect().width
    swipe.onPointerDown(event)
  }

  // The keys, while the stack is on screen: → ↑ ← decide, z takes back (crit. 5.4).
  const keys = useRef({ commit, takeBack })
  keys.current = { commit, takeBack }
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.repeat) return
      const mods = { meta: event.metaKey, ctrl: event.ctrlKey, alt: event.altKey, shift: event.shiftKey }
      const command = stackCommandOf(event.key, mods, targetOf(event))
      if (command === undefined) return
      event.preventDefault()
      if (command.kind === 'undo') keys.current.takeBack()
      else keys.current.commit(command.decision)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const shown = left.slice(0, STACK_VISIBLE).flatMap((id) => byId.get(id) ?? [])
  return (
    <>
      {carried.length === 0 ? (
        <p class="dim-2">Nothing carried: the week closes clean.</p>
      ) : (
        <section class="t-carry" aria-label="Carried cards">
          <div class="t-close-lead">
            <h2 class="t-review-head">
              Carried <span class="dim-3 num" aria-live="polite">{left.length === 0 ? 'all decided' : `${left.length} left`}</span>
            </h2>
            {state.steps.length === 0 ? null : (
              <button type="button" class="btn quiet" disabled={sending} onClick={takeBack}>
                Undo
              </button>
            )}
          </div>
          {left.length === 0 ? (
            <p class="dim-2 t-stack-done">Every card is decided. {sending ? '' : `Close ${fromLabel} to start ${to}.`}</p>
          ) : (
            <>
              <div class="t-stack" ref={pile}>
                {shown.map((task, i) => (
                  <div
                    key={task.id}
                    class={i === 0 ? 't-stack-card t-stack-top' : 't-stack-card'}
                    style={`--t-depth: ${i}`}
                    aria-hidden={i === 0 ? undefined : 'true'}
                    {...(i === 0 ? { onPointerDown: down } : {})}
                  >
                    <StackFace task={task} today={today} />
                    {i === 0 ? <span class="t-stack-stamp" aria-hidden="true" /> : null}
                  </div>
                ))}
              </div>
              <p class="dim-3 t-stack-hint">
                Swipe right for {to}, up for Backlog, left to cancel. Keys → ↑ ←, and z undoes.
              </p>
              <div class="t-stack-ways">
                <button type="button" class="btn" disabled={sending} onClick={() => commit('cancel')}>
                  ← Cancel
                </button>
                <button type="button" class="btn" disabled={sending} onClick={() => commit('backlog')}>
                  ↑ Backlog
                </button>
                <button type="button" class="btn primary" disabled={sending} onClick={() => commit('next')}>
                  {to} →
                </button>
              </div>
              <div class="t-stack-all">
                <button type="button" class="btn quiet" disabled={sending} onClick={() => all('next')}>
                  All to {to}
                </button>
                <button type="button" class="btn quiet" disabled={sending} onClick={() => all('backlog')}>
                  All to Backlog
                </button>
              </div>
            </>
          )}
        </section>
      )}

      <div class="t-review-foot">
        <span class="t-changes">Done and canceled cards stay in the history of {fromLabel}.</span>
        <button type="button" class="btn quiet" onClick={onLater}>
          Later
        </button>
        <button type="button" class="btn primary" disabled={sending} onClick={() => void close(latest.current)}>
          {sending ? 'Closing…' : `Close ${fromLabel}`}
        </button>
      </div>
    </>
  )
}

/** A carried card as the pile shows it: its column, its title, and its due date if it has one. */
function StackFace({ task, today }: { readonly task: Task; readonly today: string }) {
  return (
    <div class="t-stack-face">
      <span class="t-stack-col dim-2">
        <StatusGlyph status={task.status === 'triage' ? 'todo' : task.status} />
        {labelOf(task.status)}
      </span>
      <span class="t-stack-title">{task.title}</span>
      {task.due === null ? null : <span class={isOverdue(task, today) ? 't-overdue' : 'dim-2'}>Due {shortDay(task.due)}</span>}
    </div>
  )
}
