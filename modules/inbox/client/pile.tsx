/**
 * The pile of to-do cards: the top one is decided with the thumb, the buttons or the keys.
 *
 * GESTURES. Right is done, left is later (tomorrow 9:00), up is Tasks; a tap opens the card. Holding
 * «Later» picks another time. On a laptop: → done, ← later, ↑ Tasks, Z undo.
 *
 * EVERY CARD THAT LEAVES PLAYS ITS OWN EXIT and is kept in `leaving` until it ends, so the next one
 * can rise while the last one is still on its way. A card the filter drops slides behind the divider.
 */

import type { RefObject } from 'preact'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { DigestEntry } from '../types.ts'
import { Card, type Depth, type Leave } from './card.tsx'
import { DecideBar } from './decide-bar.tsx'
import { clearDrag, COMMIT_PX, dealIn, dragTo, fileBehind, fileToTasks, foldLater, returnCard, stampDone } from './motion.ts'
import { draftOf, isFiltering, markKey, type Decision, type Filter, type MarkIndex, type Tally } from './pile-model.ts'
import type { Undone } from './use-pile.ts'
import { Zero } from './zero.tsx'

const VISIBLE = 4
const TAP_SLOP_PX = 6

interface Leaving {
  readonly entry: DigestEntry
  readonly kind: Leave
}

interface Drag {
  readonly el: HTMLElement
  readonly x0: number
  readonly y0: number
  x: number
  y: number
  moving: boolean
}

export interface PileProps {
  readonly queue: readonly DigestEntry[]
  readonly index: MarkIndex
  readonly filter: Filter
  readonly fresh: ReadonlySet<string>
  readonly today: string
  readonly tally: Tally
  /** Changes when a new digest is dealt: the pile deals itself again. */
  readonly dealKey: string
  readonly undone: Undone | undefined
  readonly laterTray: RefObject<HTMLElement>
  readonly tasksTab: RefObject<HTMLElement>
  readonly startedAt: number
  readonly onDecide: (entry: DigestEntry, kind: Decision, until?: Date) => void
  readonly onUndo: () => void
  readonly onDraft: (entry: DigestEntry, text: string) => void
  readonly onCopyFailed: () => void
}

export function PileView(props: PileProps) {
  const { queue, index, filter, today, dealKey, undone, laterTray, tasksTab } = props
  const [leaving, setLeaving] = useState<readonly Leaving[]>([])
  const [openKey, setOpenKey] = useState<string | undefined>(undefined)
  const [dealt, setDealt] = useState<string | undefined>(undefined)
  const els = useRef(new Map<string, HTMLElement>())
  const started = useRef(new Set<string>())
  const busy = useRef(false)
  const drag = useRef<Drag | undefined>(undefined)
  const [finishedAt, setFinishedAt] = useState<number | undefined>(undefined)

  const leavingKeys = new Set(leaving.map((one) => markKey(one.entry)))
  const visible = queue.filter((entry) => !leavingKeys.has(markKey(entry))).slice(0, VISIBLE)
  const top = visible[0]
  const dealing = dealt !== dealKey

  // A change of filter files the cards it drops behind the divider.
  const filterKey = `${filter.account}|${filter.sender.trim().toLowerCase()}|${dealKey}`
  const [shown, setShown] = useState({ key: filterKey, entries: visible })
  if (shown.key !== filterKey) {
    const sameDeal = shown.key.endsWith(`|${dealKey}`)
    const keys = new Set(visible.map(markKey))
    const dropped = sameDeal ? shown.entries.filter((entry) => !keys.has(markKey(entry)) && !leavingKeys.has(markKey(entry))) : []
    setShown({ key: filterKey, entries: visible })
    if (dropped.length > 0) setLeaving((was) => [...was, ...dropped.map((entry) => ({ entry, kind: 'filter' as const }))])
  } else if (shown.entries.map(markKey).join() !== visible.map(markKey).join()) {
    setShown({ key: filterKey, entries: visible })
  }

  const register = useCallback((key: string, el: HTMLElement | null) => {
    if (el === null) els.current.delete(key)
    else els.current.set(key, el)
  }, [])

  // Opening the screen, and after every check: the cards are dealt one on another.
  useLayoutEffect(() => {
    if (!dealing) return
    setLeaving([])
    started.current.clear()
    busy.current = false
    setOpenKey(undefined)
    const cards = visible
      .slice(0, VISIBLE - 1)
      .map((entry) => els.current.get(markKey(entry)))
      .filter((el): el is HTMLElement => el !== undefined)
      .reverse()
    dealIn(cards)
    setDealt(dealKey)
  }, [dealing, dealKey, visible])

  // Every card that leaves plays its exit, then is gone.
  useLayoutEffect(() => {
    for (const one of leaving) {
      const key = markKey(one.entry)
      if (started.current.has(key)) continue
      started.current.add(key)
      const el = els.current.get(key)
      const computed = el === undefined ? 'none' : getComputedStyle(el).transform
      const start = computed === 'none' ? 'translate(0, 0)' : computed
      const motion =
        el === undefined
          ? Promise.resolve()
          : one.kind === 'done'
            ? stampDone(el, start)
            : one.kind === 'later'
              ? foldLater(el, start, laterTray.current)
              : one.kind === 'tasks'
                ? fileToTasks(el, start, tasksTab.current)
                : fileBehind(el, start)
      // A motion cancelled half-way (Undo during the exit) rejects: the card must leave `leaving` anyway.
      void motion.catch(() => undefined).then(() => {
        started.current.delete(key)
        setLeaving((was) => was.filter((other) => markKey(other.entry) !== key))
        if (one.kind !== 'filter') busy.current = false
      })
    }
  }, [leaving, laterTray, tasksTab])

  // Undo: the card comes back from wherever it went.
  useLayoutEffect(() => {
    if (undone === undefined) return
    // Undone before its exit ended: it is back in the pile now, and the pile is free again.
    setLeaving((was) => was.filter((one) => markKey(one.entry) !== undone.key))
    busy.current = false
    const el = els.current.get(undone.key)
    if (el === undefined) return
    const origin = undone.kind === 'later' ? laterTray.current : undone.kind === 'tasks' ? tasksTab.current : null
    void returnCard(el, undone.kind, origin)
    setFinishedAt(undefined)
  }, [undone?.seq])

  const decide = useCallback(
    (kind: Decision, until?: Date) => {
      if (top === undefined || busy.current) return
      busy.current = true
      setOpenKey(undefined)
      setLeaving((was) => [...was, { entry: top, kind }])
      if (queue.length === 1 && !isFiltering(filter)) setFinishedAt(Date.now())
      props.onDecide(top, kind, until)
    },
    [top, queue.length, filter, props.onDecide],
  )

  // On a laptop the keys stamp the same marks.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target
      if (target instanceof Element && target.closest('input, textarea, select, [role="menu"], [contenteditable="true"]') !== null) return
      if (event.key === 'ArrowRight') decide('done')
      else if (event.key === 'ArrowLeft') decide('later')
      else if (event.key === 'ArrowUp') {
        event.preventDefault()
        decide('tasks')
      } else if ((event.key === 'z' || event.key === 'Z') && !busy.current) props.onUndo()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [decide, props.onUndo])

  const latest = useRef({ top, openKey, decide })
  latest.current = { top, openKey, decide }

  const onPointerDown = (event: PointerEvent): void => {
    if (busy.current || event.button !== 0) return
    if ((event.target as HTMLElement).closest('textarea, button, a, input')) return
    const el = event.currentTarget as HTMLElement
    drag.current = { el, x0: event.clientX, y0: event.clientY, x: 0, y: 0, moving: false }

    const onMove = (move: PointerEvent): void => {
      const d = drag.current
      if (d === undefined) return
      d.x = move.clientX - d.x0
      d.y = move.clientY - d.y0
      if (!d.moving && Math.hypot(d.x, d.y) < TAP_SLOP_PX) return
      d.moving = true
      if (latest.current.openKey !== undefined) return
      d.el.classList.add('is-dragging')
      dragTo(d.el, d.x, d.y)
    }
    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      const d = drag.current
      drag.current = undefined
      const { top: current, openKey: opened, decide: commit } = latest.current
      if (d === undefined || current === undefined) return
      d.el.classList.remove('is-dragging')
      if (!d.moving) {
        const key = markKey(current)
        setOpenKey(opened === key ? undefined : key)
        return
      }
      if (opened !== undefined) return
      const up = -d.y > COMMIT_PX && Math.abs(d.y) > Math.abs(d.x)
      if (up) commit('tasks')
      else if (d.x > COMMIT_PX) commit('done')
      else if (d.x < -COMMIT_PX) commit('later')
      else clearDrag(d.el)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  const zero = queue.length === 0 && leaving.length === 0 && !isFiltering(filter)
  const cards: { entry: DigestEntry; depth: Depth; leave: Leave | undefined }[] = [
    ...leaving.map((one) => ({ entry: one.entry, depth: 0 as Depth, leave: one.kind })),
    ...visible.map((entry, i) => ({ entry, depth: i as Depth, leave: undefined })),
  ]

  return (
    <>
      <div class={isFiltering(filter) ? 'i-pile has-filter' : 'i-pile'} aria-label="To-do cards">
        {cards.map(({ entry, depth, leave }) => {
          const key = markKey(entry)
          return (
            <Card
              key={key}
              cardKey={key}
              entry={entry}
              depth={depth}
              leaving={leave}
              open={openKey === key && leave === undefined}
              riseOnMount={!dealing && undone?.key !== key}
              today={today}
              isNew={props.fresh.has(key)}
              draft={draftOf(entry, index)}
              register={register}
              onPointerDown={onPointerDown}
              onDraft={(text) => props.onDraft(entry, text)}
              onCopyFailed={props.onCopyFailed}
            />
          )
        })}
        {zero ? <Zero tally={props.tally} ms={finishedAt === undefined ? undefined : finishedAt - props.startedAt} /> : null}
        {!zero && visible.length === 0 && leaving.length === 0 ? (
          <div class="i-empty">
            <p>Nothing pending for this filter.</p>
          </div>
        ) : null}
        {isFiltering(filter) ? (
          <div class="i-divider" aria-hidden="true">
            <span class="i-divider-tab mono">{[filter.account, filter.sender.trim() && `from “${filter.sender.trim()}”`].filter(Boolean).join(' · ')}</span>
          </div>
        ) : null}
      </div>
      <DecideBar disabled={top === undefined} onDecide={decide} />
      <p class="i-hint i-hint-touch">Swipe right: done · left: later · up: Tasks · tap to open · hold Later to pick a time</p>
      <p class="i-hint i-hint-keys">Keys: → done · ← later · ↑ Tasks · Z undo · click a card to open it</p>
    </>
  )
}
