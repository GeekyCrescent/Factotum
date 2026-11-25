/**
 * The latest check as a pile of decisions (docs/inbox.md §7): how much there is at a glance, the
 * to-dos as cards, and the other sections folded beneath for batches. On a laptop the pile keeps the
 * centre and the whole list sits beside it.
 *
 * THE PREVIOUS CHECK is read here, once per digest, only to say what changed since it.
 * THE CLOCK TICKS each minute: a «later» whose time has come puts its card back on the pile.
 */

import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { Digest, DigestSummary } from '../types.ts'
import type { ViewProps } from './contract.ts'
import { Filters } from './filters.tsx'
import { PastBody } from './past-body.tsx'
import { PileView } from './pile.tsx'
import {
  accountLabels,
  changesSince,
  isPending,
  isUrgent,
  localDay,
  markKey,
  matches,
  NO_FILTER,
  queueOf,
  tallyOf,
  type Filter,
} from './pile-model.ts'
import { Sections } from './sections.tsx'
import { StatusLine } from './status-line.tsx'
import { Toast } from './toast.tsx'
import { TodoList } from './todo-list.tsx'
import { usePile } from './use-pile.ts'

const TICK_MS = 60_000
/** Enough to step over a failed check or two to the one before. */
const PREVIOUS_LOOKUP = 5

export function Latest({ view, digest }: { readonly view: ViewProps; readonly digest: Digest }) {
  const { api, peerModule, openModule } = view
  const pile = usePile(api, peerModule)
  const [filter, setFilter] = useState<Filter>(NO_FILTER)
  const [now, setNow] = useState(() => new Date())
  const [previous, setPrevious] = useState<Digest | undefined>(undefined)
  const [openedAt] = useState(() => Date.now())
  const laterTray = useRef<HTMLElement>(null)
  const tasksTab = useRef<HTMLElement>(null)

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), TICK_MS)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    let live = true
    setPrevious(undefined)
    const load = async (): Promise<void> => {
      const { digests } = await api.get<{ digests: DigestSummary[] }>(`digests?limit=${PREVIOUS_LOOKUP}`)
      const before = digests.find((one) => one.id !== digest.id && one.startedAt < digest.startedAt && one.state !== 'failed')
      if (before === undefined) return
      const found = await api.get<Digest>(`digests/${encodeURIComponent(before.id)}`)
      if (live) setPrevious(found)
    }
    // Without it the line says less, and nothing else is lost.
    load().catch(() => undefined)
    return () => {
      live = false
    }
  }, [api, digest.id, digest.startedAt])

  const today = localDay(now)
  const changes = useMemo(() => changesSince(digest, previous), [digest, previous])
  const fresh = useMemo(() => {
    const before = previous === undefined ? undefined : new Set(previous.entries.map(markKey))
    return new Set(digest.entries.filter((entry) => (before === undefined ? !entry.seenLastTime : !before.has(markKey(entry)))).map(markKey))
  }, [digest, previous])

  if (pile.loadError !== undefined) {
    return (
      <>
        <div class="notice ask" role="alert">
          <div class="head">The actions are off for now</div>
          <p>{pile.loadError}</p>
        </div>
        <PastBody digest={digest} past={false} />
      </>
    )
  }
  const index = pile.index
  if (index === undefined) return <p class="dim-3">Loading…</p>

  const queue = queueOf(digest.entries, index, now, filter)
  const tally = tallyOf(digest.entries, index, now)
  const rest = digest.entries.filter((entry) => entry.category !== 'action' && isPending(entry, index, now) && matches(entry, filter))
  const tasksHere = peerModule('tasks', undefined) !== undefined

  return (
    <div class="i-pile-screen">
      <div class="i-col-main">
        {digest.state === 'ok' ? null : (
          <div class={digest.state === 'failed' ? 'notice err' : 'notice ask'}>
            <div class="head">{digest.state === 'failed' ? 'This check failed' : 'This check is incomplete'}</div>
            {digest.reason === undefined ? null : <p>{digest.reason}</p>}
          </div>
        )}
        <StatusLine
          pending={queue.length}
          urgent={queue.filter((entry) => isUrgent(entry, today)).length}
          changes={changes}
          hasPrevious={previous !== undefined}
          tally={tally}
          laterTray={laterTray}
          tasksTab={tasksTab}
          canOpenTasks={tasksHere}
          onOpenTasks={() => openModule('tasks', '')}
        />
        <Filters
          labels={accountLabels(digest.entries.filter((entry) => entry.category === 'action'))}
          filter={filter}
          countFor={(candidate) => queueOf(digest.entries, index, now, candidate).length}
          onChange={setFilter}
        />
        <PileView
          queue={queue}
          index={index}
          filter={filter}
          fresh={fresh}
          today={today}
          tally={tally}
          dealKey={digest.id}
          undone={pile.undone}
          laterTray={laterTray}
          tasksTab={tasksTab}
          startedAt={openedAt}
          onDecide={pile.decide}
          onUndo={pile.undo}
          onDraft={pile.saveDraft}
          onCopyFailed={() => pile.say('Could not copy: select the text and copy it by hand')}
        />
        {digest.overflow > 0 ? <p class="dim-2 i-note">{digest.overflow} older mails were left out: a check classifies the newest 400.</p> : null}
      </div>
      <aside class="i-col-side" aria-label="Everything, as a list">
        <TodoList entries={digest.entries} index={index} filter={filter} today={today} now={now} pending={queue.length} />
        <Sections entries={rest} onBatch={pile.batch} />
      </aside>
      <Toast toast={pile.toast} onUndo={pile.undo} onHide={pile.hideToast} />
    </div>
  )
}
