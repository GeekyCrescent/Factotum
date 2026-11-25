/**
 * One to-do as a card of the pile: due, source and «new» on a stamp line; the ask as its title with
 * the figures inked; who sent it, and why it asks for you. A tap opens it in place: the subject, the
 * draft to edit and copy, and Open in Gmail.
 *
 * The stamp and the folded corner are drawn here, hidden, so the pile's motions have something to
 * animate (`motion.ts`).
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { DigestEntry } from '../types.ts'
import { Icon } from './icon.tsx'
import { dueText, splitFrom } from './model.ts'
import { settle, unfold } from './motion.ts'
import { figures, isUrgent } from './pile-model.ts'

const COPIED_MS = 2_000
/** Saved this long after the last key, and on leaving the field. */
const DRAFT_SAVE_MS = 700
/** The only links drawn: the ones the daemon builds. A tampered file cannot make one `javascript:`. */
const GMAIL = 'https://mail.google.com/'

export type Depth = 0 | 1 | 2 | 3
export type Leave = 'done' | 'later' | 'tasks' | 'filter'

export interface CardProps {
  readonly entry: DigestEntry
  readonly depth: Depth
  readonly leaving: Leave | undefined
  readonly open: boolean
  readonly riseOnMount: boolean
  readonly today: string
  readonly isNew: boolean
  readonly draft: string | undefined
  readonly register: (key: string, el: HTMLElement | null) => void
  readonly cardKey: string
  readonly onPointerDown: ((event: PointerEvent) => void) | undefined
  readonly onDraft: (text: string) => void
  readonly onCopyFailed: () => void
}

export function Ask({ text }: { readonly text: string }) {
  return (
    <>
      {figures(text).map((segment, i) =>
        segment.figure ? (
          <span key={i} class="i-ink">
            {segment.text}
          </span>
        ) : (
          segment.text
        ),
      )}
    </>
  )
}

export function Card(props: CardProps) {
  const { entry, depth, leaving, open, riseOnMount, today, isNew, draft, register, cardKey } = props
  const el = useRef<HTMLElement | null>(null)
  const [fresh, setFresh] = useState(riseOnMount)
  const [copied, setCopied] = useState(false)
  const [text, setText] = useState(draft ?? '')
  const lastDepth = useRef<Depth>(depth)
  const lastHeight = useRef(0)
  const lastOpen = useRef(open)
  const saveTimer = useRef<number | undefined>(undefined)

  if (leaving === undefined) lastDepth.current = depth

  // A card that joins the pile starts at the back, then rises to its place.
  useEffect(() => {
    if (!fresh) return
    const frame = requestAnimationFrame(() => setFresh(false))
    return () => cancelAnimationFrame(frame)
  }, [fresh])

  // Back in the pile after leaving (a write that failed): its exit held the last frame — let go of it.
  const wasLeaving = useRef(leaving !== undefined)
  useLayoutEffect(() => {
    const node = el.current
    if (wasLeaving.current && leaving === undefined && node !== null) settle(node)
    wasLeaving.current = leaving !== undefined
  }, [leaving])

  // Opening: the card unfolds downwards to show the draft.
  useLayoutEffect(() => {
    const node = el.current
    if (node === null) return
    const height = node.offsetHeight
    if (lastOpen.current !== open && lastHeight.current > 0) void unfold(node, lastHeight.current, height)
    lastOpen.current = open
    lastHeight.current = height
  })

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), COPIED_MS)
    return () => clearTimeout(timer)
  }, [copied])

  // Leaving with an edit still waiting for its timer: it is saved, not dropped.
  const pending = useRef<{ readonly text: string; readonly save: (text: string) => void } | undefined>(undefined)
  useEffect(
    () => () => {
      window.clearTimeout(saveTimer.current)
      if (pending.current !== undefined) pending.current.save(pending.current.text)
    },
    [],
  )

  const edit = (next: string): void => {
    setText(next)
    window.clearTimeout(saveTimer.current)
    pending.current = { text: next, save: props.onDraft }
    saveTimer.current = window.setTimeout(() => {
      pending.current = undefined
      props.onDraft(next)
    }, DRAFT_SAVE_MS)
  }

  const flush = (): void => {
    if (pending.current === undefined) return
    window.clearTimeout(saveTimer.current)
    pending.current = undefined
    if (text !== (draft ?? '')) props.onDraft(text)
  }

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
    } catch {
      props.onCopyFailed()
    }
  }

  const due = entry.due === undefined ? undefined : dueText(entry.due, today)
  const { name, address } = splitFrom(entry.from)
  const ask = entry.ask ?? entry.subject
  const classes = ['i-card', depth === 0 && leaving === undefined ? 'is-top' : '', open ? 'is-open' : '', leaving === undefined ? '' : `is-out is-out-${leaving}`]

  return (
    <article
      ref={(node) => {
        el.current = node
        register(cardKey, node)
      }}
      class={classes.filter((c) => c !== '').join(' ')}
      data-depth={fresh ? 3 : lastDepth.current}
      aria-hidden={depth > 0 || leaving !== undefined ? true : undefined}
      aria-label={`${ask}. From ${name || address}.${due === undefined ? '' : ` ${due.text}.`}`}
      onPointerDown={depth === 0 && leaving === undefined ? props.onPointerDown : undefined}
    >
      <div class="i-card-meta mono">
        {due === undefined ? null : <span class={due.urgent ? 'i-due i-late' : 'i-due'}>{due.text}</span>}
        {due === undefined ? null : <span aria-hidden="true">·</span>}
        <span>{entry.account}</span>
        {isNew ? <span class="i-new">New</span> : null}
      </div>
      <h2 class="i-card-ask">
        {isUrgent(entry, today) ? <span class="i-dot" role="img" aria-label="Urgent" /> : null}
        <Ask text={ask} />
      </h2>
      <p class="i-card-from">{name || address}</p>
      {entry.why === undefined ? null : <p class="i-card-why">{entry.why}</p>}
      {open ? null : <p class="i-card-foot">{draft === undefined ? 'Tap to open' : 'Draft ready · tap to open'}</p>}

      {open ? (
        <div class="i-detail">
          {entry.subject === '' ? null : (
            <p class="i-detail-subject">
              <span class="i-label mono">Subject</span>
              {entry.subject}
            </p>
          )}
          {draft === undefined ? (
            <p class="dim-2">No draft for this one: reply from Gmail.</p>
          ) : (
            <label class="i-draft-edit">
              <span class="i-label mono">Draft · edit before copying</span>
              <textarea value={text} rows={5} onInput={(event) => edit(event.currentTarget.value)} onBlur={flush} />
            </label>
          )}
          <div class="i-detail-acts">
            {draft === undefined ? null : (
              <button type="button" class={copied ? 'btn sm i-copied' : 'btn sm'} onClick={() => void copy()}>
                <Icon name={copied ? 'check' : 'copy'} size={18} />
                {copied ? 'Copied' : 'Copy draft'}
              </button>
            )}
            {entry.link !== undefined && entry.link.startsWith(GMAIL) ? (
              <a class="btn sm" href={entry.link} target="_blank" rel="noreferrer noopener">
                <Icon name="envelope-simple" size={18} />
                Open in Gmail
              </a>
            ) : null}
          </div>
          <span class="sr-only" role="status">
            {copied ? 'Copied' : ''}
          </span>
        </div>
      ) : null}

      <span class="i-stamp mono" aria-hidden="true">
        DONE
      </span>
      <span class="i-fold" aria-hidden="true" />
    </article>
  )
}
