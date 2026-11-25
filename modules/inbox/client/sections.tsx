/**
 * Unsubscribe, Spam, Info — and Unclassified when a batch failed — folded under the pile and acted on
 * in batch, never as cards.
 *
 * A BATCH IS A MARK IN FACTOTUM, NOT IN GMAIL (ADR-0018): «Mark unsubscribed» puts those senders away
 * here and says so. Each sender opens its newest mail in Gmail, where the real unsubscribe link is.
 */

import type { ComponentChildren, RefObject } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import type { DigestEntry } from '../types.ts'
import { Icon } from './icon.tsx'
import { splitFrom, unsubscribeGroups } from './model.ts'
import { numberer, strikeAndCollapse } from './motion.ts'
import { markKey, type BatchState } from './pile-model.ts'

const GMAIL = 'https://mail.google.com/'

export type SectionKind = 'todo' | 'unsub' | 'info' | 'spam' | 'other'

interface Row {
  readonly id: string
  readonly label: string
  readonly detail: string
  readonly keys: readonly string[]
  readonly link: string | undefined
}

export interface SectionsProps {
  /** The digest's entries that are not put away yet. */
  readonly entries: readonly DigestEntry[]
  readonly onBatch: (keys: readonly string[], state: BatchState, label: string) => Promise<boolean>
}

export function Sections({ entries, onBatch }: SectionsProps) {
  const unsub = unsubscribeRows(entries)
  const spam = mailRows(entries.filter((entry) => entry.category === 'spam'))
  const info = mailRows(entries.filter((entry) => entry.category === 'info'))
  const other = mailRows(entries.filter((entry) => entry.category === 'unclassified'))
  return (
    <ul class="i-sections" aria-label="Other sections">
      <BatchSection kind="unsub" title="Unsubscribe" rows={unsub} verb="Mark unsubscribed" state="unsubscribed" done={(n) => `${n} sender${n === 1 ? '' : 's'} marked unsubscribed · Gmail is unchanged`} onBatch={onBatch} />
      <BatchSection kind="spam" title="Spam" rows={spam} verb="Mark spam" state="spam" done={(n) => `${n} marked spam · Gmail is unchanged`} onBatch={onBatch} />
      <BatchSection kind="info" title="Info" rows={info} onBatch={onBatch} />
      {other.length === 0 ? null : <BatchSection kind="other" title="Unclassified" rows={other} onBatch={onBatch} />}
    </ul>
  )
}

function unsubscribeRows(entries: readonly DigestEntry[]): readonly Row[] {
  return unsubscribeGroups(entries).map((group) => {
    const mails = entries.filter((entry) => entry.category === 'unsubscribe' && splitFrom(entry.from).address === group.address)
    const newest = mails.slice().sort((a, b) => Date.parse(b.date) - Date.parse(a.date))[0]
    return {
      id: group.address,
      label: group.sender,
      detail: `${group.count} mail${group.count === 1 ? '' : 's'}${group.hasUnsubscribe ? '' : ' · no unsubscribe link'}`,
      keys: mails.map(markKey),
      link: newest?.link,
    }
  })
}

function mailRows(entries: readonly DigestEntry[]): readonly Row[] {
  return entries.map((entry) => {
    const { name, address } = splitFrom(entry.from)
    return {
      id: markKey(entry),
      label: entry.subject || '(no subject)',
      detail: [name || address, entry.account, entry.why ?? ''].filter((part) => part !== '').join(' · '),
      keys: [markKey(entry)],
      link: entry.link,
    }
  })
}

interface BatchSectionProps {
  readonly kind: SectionKind
  readonly title: string
  readonly rows: readonly Row[]
  readonly verb?: string
  readonly state?: BatchState
  readonly done?: (count: number) => string
  readonly onBatch: SectionsProps['onBatch']
}

function BatchSection({ kind, title, rows, verb, state, done, onBatch }: BatchSectionProps) {
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [working, setWorking] = useState(false)
  const rowEls = useRef(new Map<string, HTMLElement>())
  const countEl = useRef<HTMLSpanElement>(null)
  const lastCount = useRef(rows.length)
  const bodyId = `i-section-${kind}`

  useEffect(() => {
    if (countEl.current !== null && lastCount.current !== rows.length) numberer(countEl.current, rows.length < lastCount.current ? 'down' : 'up')
    lastCount.current = rows.length
  }, [rows.length])

  const toggle = (id: string): void =>
    setSelected((was) => {
      const next = new Set(was)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const picked = rows.filter((row) => selected.has(row.id))

  // Struck through, collapsed in cascade, then saved; a failed save brings the rows back.
  const run = async (): Promise<void> => {
    if (state === undefined || done === undefined || picked.length === 0 || working) return
    setWorking(true)
    const els = picked.map((row) => rowEls.current.get(row.id)).filter((el): el is HTMLElement => el !== undefined)
    await strikeAndCollapse(els)
    const saved = await onBatch(
      picked.flatMap((row) => row.keys),
      state,
      done(picked.length),
    )
    if (!saved) for (const el of els) for (const animation of el.getAnimations({ subtree: true })) animation.cancel()
    setSelected(new Set())
    setWorking(false)
  }

  if (rows.length === 0) {
    return (
      <li class={`i-sec i-sec-${kind} i-sec-empty`}>
        <Heading title={title} count={rows.length} countRef={countEl} />
      </li>
    )
  }

  return (
    <li class={`i-sec i-sec-${kind}`}>
      <button type="button" class="i-sec-head" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen((was) => !was)}>
        <Heading title={title} count={rows.length} countRef={countEl}>
          <Icon name="caret-down" size={18} class={open ? 'i-caret is-open' : 'i-caret'} />
        </Heading>
      </button>
      {open ? (
        <div class="i-sec-body" id={bodyId}>
          <ul class="i-batch-rows">
            {rows.map((row) => (
              <li
                key={row.id}
                class="i-batch-row"
                ref={(el) => {
                  if (el === null) rowEls.current.delete(row.id)
                  else rowEls.current.set(row.id, el)
                }}
              >
                {state === undefined ? (
                  <RowText row={row} />
                ) : (
                  <label class="i-batch-pick">
                    <input type="checkbox" checked={selected.has(row.id)} disabled={working} onChange={() => toggle(row.id)} />
                    <RowText row={row} />
                  </label>
                )}
                {row.link !== undefined && row.link.startsWith(GMAIL) ? (
                  <a class="icon-btn i-icon" href={row.link} target="_blank" rel="noreferrer noopener" aria-label={`Open ${row.label} in Gmail`} title="Open in Gmail">
                    <Icon name="envelope-simple" />
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
          {verb === undefined ? null : (
            <div class="i-sec-foot">
              <button type="button" class="btn sm" disabled={working} onClick={() => setSelected(picked.length === rows.length ? new Set() : new Set(rows.map((row) => row.id)))}>
                {picked.length === rows.length ? 'None' : 'All'}
              </button>
              <button type="button" class="btn sm primary" disabled={picked.length === 0 || working} onClick={() => void run()}>
                {verb} · {picked.length}
              </button>
            </div>
          )}
        </div>
      ) : null}
    </li>
  )
}

function Heading({ title, count, countRef, children }: { readonly title: string; readonly count: number; readonly countRef: RefObject<HTMLSpanElement>; readonly children?: ComponentChildren }) {
  return (
    <>
      <span class="i-swatch" aria-hidden="true" />
      <span class="i-name">{title}</span>
      <span class="i-count num" ref={countRef}>
        {count === 0 ? 'none' : count}
      </span>
      {children}
    </>
  )
}

function RowText({ row }: { readonly row: Row }) {
  return (
    <span class="i-batch-text">
      <span class="i-batch-label">
        {row.label}
        <span class="i-strike" aria-hidden="true" />
      </span>
      <span class="i-batch-detail">{row.detail}</span>
    </span>
  )
}
