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
 * A FLIGHT THAT FAILS (`animate` or `easing()` throwing) is a decision with no motion: it is applied and
 * the stack takes the next one. GONE (Later, ‹ Board, unmounted) nothing lands and nothing is sent.
 *
 * THE CLOSE (crit. 5.6): deciding the last card, or «Close Wnn», sends ONE `cycles/close` with every
 * decision (`movesOf`; the cards left go on, the default). Pressed while a card is in the air, it waits
 * for it to land, so that decision goes too. A ref guards it: no second send while one is out. What the
 * answer means is `closeOutcomeOf`: closed, or a 409 (closed on another device) — then the board, already
 * read again by `send`, has nothing to close and `use-review-route.ts` takes it back; a 409 says nothing
 * more, so its notice is cleared (that one only, not a newer one). Any other error keeps the pile and its
 * decisions, with the board's notice and the focus on «Close», to retry.
 *
 * FOR A SCREEN READER (crit. 5.4): each step is said on the page's status line (`say`), and the focus
 * never falls to the page: after a step it goes to the same way's button, to «Close» once none is left,
 * or to the stack's title (`focusAfter`). «Close» is `aria-disabled` while it sends, so it keeps the focus.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { isReducedMotion } from '../../shared/swipe/reduced.ts'
import { rubber, type Direction } from '../../shared/swipe/swipe-model.ts'
import { useSwipe } from '../../shared/swipe/use-swipe.ts'
import type { CycleId, Task } from '../types.ts'
import type { Decision } from './model.ts'
import { easing, MS, stackFly, SWIPE_THRESHOLD } from './motion.ts'
import {
  allLine, closeOutcomeOf, decide, decideAll, decidedLine, decisionOf, DIRECTION_OF, focusAfter, liveOf, movesOf, remaining, reviewOf,
  undo, type Review,
} from './review-model.ts'
import { say, StackFace, statusLine, useStackKeys } from './stack-parts.tsx'
import type { BoardState } from './use-board.ts'

/** The top card and two peeking under it. */
const STACK_VISIBLE = 3
/** How far the card tilts as it is dragged sideways: one degree per this many pixels. */
const DRAG_TILT_PX = 24
const EVERY_WAY: ReadonlySet<Direction> = new Set(['right', 'up', 'left'])
const WAYS: readonly Decision[] = ['cancel', 'backlog', 'next']

interface Props {
  readonly carried: readonly Task[]
  readonly today: string
  readonly from: CycleId
  /** The cycle the cards that go on land in: the one open now («W49»). */
  readonly to: string
  readonly send: BoardState['send']
  readonly clearError: BoardState['clearError']
  readonly onLater: () => void
}

/** The way a finger at `dx, dy` points to, if any: down is no decision. */
function wayOf(dx: number, dy: number): Direction | undefined {
  if (dx !== 0) return dx > 0 ? 'right' : 'left'
  return dy < 0 ? 'up' : undefined
}

/** The focus fell to the page: what held it is gone. */
function focusLost(): boolean {
  const at = document.activeElement
  return at === null || at === document.body || !at.isConnected
}

export function Stack({ carried, today, from, to, send, clearError, onLater }: Props) {
  const [state, setState] = useState<Review>(() => reviewOf(carried.map((task) => task.id)))
  const [sending, setSending] = useState(false)
  // The newest state, for a key or a landing that comes before the next render.
  const latest = useRef(state)
  const flying = useRef(false)
  const flight = useRef<Promise<void> | undefined>(undefined)
  const closing = useRef(false)
  const mounted = useRef(true)
  const focusNext = useRef<ReturnType<typeof focusAfter> | undefined>(undefined)
  // The top card is looked up in the pile, not held by a ref that moves from card to card.
  const pile = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const ways = useRef<Partial<Record<Decision, HTMLButtonElement | null>>>({})
  // The card under the finger and its stamp, taken on `down`; and the spring back, to stop.
  const dragCard = useRef<HTMLElement | null>(null)
  const dragStamp = useRef<HTMLElement | null>(null)
  const springBack = useRef<Animation | undefined>(undefined)
  const reduced = useRef(false)
  const width = useRef(0)
  const fromLabel = from.slice(5)
  const label: Readonly<Record<Decision, string>> = { next: to, backlog: 'Backlog', cancel: 'Cancel' }
  const left = remaining(state)
  const byId = new Map(carried.map((task) => [task.id, task] as const))
  const cards = useRef(byId)
  cards.current = byId
  const titleOf = (id: string | undefined): string | undefined => (id === undefined ? undefined : cards.current.get(id)?.title ?? id)

  useEffect(() => {
    mounted.current = true
    statusLine()
    return () => {
      mounted.current = false
      springBack.current?.cancel()
    }
  }, [])

  // A card no longer carried in a read again (done on another device) leaves the stack, and its decision.
  const liveIds = carried.map((task) => task.id)
  useLayoutEffect(() => {
    const next = liveOf(latest.current, liveIds)
    if (next === latest.current) return
    latest.current = next
    setState(next)
  }, [liveIds.join('\n')])

  useLayoutEffect(() => {
    const target = focusNext.current
    focusNext.current = undefined
    if (target === 'close') closeButton.current?.focus()
    else if (target === 'heading') {
      if (focusLost()) heading.current?.focus()
    } else if (target !== undefined) ways.current[target]?.focus()
  })

  const close = async (): Promise<void> => {
    if (!mounted.current || closing.current) return
    closing.current = true
    setSending(true)
    try {
      // A card in the air lands first: its decision goes in this close.
      await flight.current
      if (!mounted.current) return
      const result = await send('cycles/close', { from, moves: movesOf(latest.current) })
      const outcome = closeOutcomeOf(result)
      if (!result.ok && outcome === 'elsewhere') clearError(result.message)
      if (outcome === 'closed') say(`Closed ${fromLabel}`)
      else if (outcome === 'elsewhere') say(`${fromLabel} was closed on another device`)
      else if (mounted.current) closeButton.current?.focus()
    } finally {
      closing.current = false
      if (mounted.current) setSending(false)
    }
  }

  /** The new state, where the focus goes, and the close if it just decided the last card. Whether it changed. */
  const apply = (next: Review, via: Decision | 'other'): boolean => {
    const before = latest.current
    if (next === before) return false
    latest.current = next
    setState(next)
    focusNext.current = focusAfter(remaining(next).length, via)
    if (remaining(next).length === 0 && remaining(before).length > 0) void close()
    return true
  }

  const busy = (): boolean => flying.current || closing.current
  const topCard = (): HTMLElement | null => pile.current?.querySelector<HTMLElement>('.t-stack-top') ?? null

  const land = (id: string, d: Decision, via: Decision | 'other'): void => {
    const next = decide(latest.current, id, d)
    if (!apply(next, via)) return
    say(decidedLine(titleOf(id) ?? id, d, to, titleOf(remaining(next)[0])))
  }

  /** Decides the top card: it flies off its way, then leaves the pile. `false` when it could not. */
  const commit = (d: Decision, via: Decision | 'other'): boolean => {
    const id = remaining(latest.current)[0]
    if (id === undefined || busy()) return false
    flying.current = true
    const el = topCard()
    // In a promise, so an `animate` that throws is a decision with no motion, never a stack stuck in the air.
    const flown = new Promise<void>((resolve) => resolve(el === null ? undefined : stackFly(el, DIRECTION_OF[d], el.style.transform, MS.stackFly)))
    flight.current = flown
      .catch(() => undefined)
      .then(() => {
        flying.current = false
        flight.current = undefined
        if (mounted.current) land(id, d, via)
      })
    return true
  }

  const takeBack = (): boolean => {
    if (busy()) return false
    const next = undo(latest.current)
    if (!apply(next, 'other')) return false
    say(`Undone. Next: ${titleOf(remaining(next)[0]) ?? ''}`)
    return true
  }
  const all = (d: Decision): void => {
    const count = remaining(latest.current).length
    if (!busy() && apply(decideAll(latest.current, d), 'other')) say(allLine(count, d, to))
  }

  const paint = (dx: number, dy: number, progress: number): void => {
    const card = dragCard.current
    const s = dragStamp.current
    if (card === null || s === null || busy()) return
    const way = wayOf(dx, dy)
    s.textContent = way === undefined ? '' : label[decisionOf(way)]
    s.style.opacity = String(way === undefined ? 0 : Math.min(progress, 1))
    if (reduced.current) return
    const w = width.current
    card.style.transform = `translate(${rubber(dx, w)}px, ${rubber(Math.min(dy, 0), w)}px) rotate(${dx / DRAG_TILT_PX}deg)`
  }

  const back = (): void => {
    const card = dragCard.current
    const s = dragStamp.current
    if (s !== null) s.style.opacity = ''
    if (card === null) return
    const was = card.style.transform
    card.style.transform = ''
    if (was === '' || isReducedMotion()) return
    try {
      springBack.current = card.animate([{ transform: was }, { transform: 'none' }], { duration: MS.back, easing: easing('--ease-spring') })
    } catch {
      // No spring: the card is at rest already.
    }
  }

  const swipe = useSwipe({
    enabled: EVERY_WAY,
    threshold: SWIPE_THRESHOLD,
    onMove: paint,
    onCommit: (direction) => {
      if (!commit(decisionOf(direction), 'other')) back()
    },
    onCancel: back,
  })
  const down = (event: PointerEvent): void => {
    springBack.current?.cancel()
    springBack.current = undefined
    const card = event.currentTarget as HTMLElement
    dragCard.current = card
    dragStamp.current = card.querySelector<HTMLElement>('.t-stack-stamp')
    reduced.current = isReducedMotion()
    width.current = card.getBoundingClientRect().width
    swipe.onPointerDown(event)
  }

  useStackKeys({ commit: (d) => commit(d, 'other'), takeBack })

  const shown = left.slice(0, STACK_VISIBLE).flatMap((id) => byId.get(id) ?? [])
  const top = shown[0]
  const wayName: Readonly<Record<Decision, string>> = { next: `to ${to}`, backlog: 'to Backlog', cancel: 'cancel' }
  const wayText: Readonly<Record<Decision, [string, string]>> = { cancel: ['←', 'Cancel'], backlog: ['↑', 'Backlog'], next: ['→', to] }
  return (
    <>
      {carried.length === 0 ? (
        <p class="dim-2">Nothing carried: the week closes clean.</p>
      ) : (
        <section class="t-carry" aria-label="Carried cards">
          <div class="t-close-lead">
            <h2 class="t-review-head" ref={heading} tabIndex={-1}>
              Carried <span class="dim-3 num">{left.length === 0 ? 'all decided' : `${left.length} left`}</span>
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
                {WAYS.map((d) => (
                  <button
                    key={d}
                    type="button"
                    class={d === 'next' ? 'btn primary' : 'btn'}
                    ref={(el) => void (ways.current = { ...ways.current, [d]: el })}
                    aria-label={`${top?.title ?? ''}: ${wayName[d]}`}
                    disabled={sending}
                    onClick={() => commit(d, d)}
                  >
                    {d === 'next' ? <>{wayText[d][1]} <span aria-hidden="true">{wayText[d][0]}</span></> : <><span aria-hidden="true">{wayText[d][0]}</span> {wayText[d][1]}</>}
                  </button>
                ))}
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
        <button type="button" class="btn primary" ref={closeButton} aria-disabled={sending} onClick={() => void close()}>
          {sending ? 'Closing…' : `Close ${fromLabel}`}
        </button>
      </div>
    </>
  )
}
