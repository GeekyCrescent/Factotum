/**
 * A past check from the history, read-only: the sections as the first inbox screen drew them
 * (spec 2026-10-05, D9). The latest check is the pile (`latest.tsx`); a past one is a record, so it
 * has nothing to decide.
 *
 * Also the fallback when the marks cannot be read: the mail is still shown, without the actions.
 */

import type { ComponentChildren } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import type { Digest, DigestEntry } from '../types.ts'
import { Icon } from './icon.tsx'
import { dueText, metaLine, priorityOf, sectionsOf, splitFrom, type SenderGroup } from './model.ts'
import { localDay } from './pile-model.ts'

/** How long the copy button shows how it went before it is a copy button again. */
const COPIED_MS = 2_000
/** The only links drawn: the ones the daemon builds. A tampered file cannot make one `javascript:`. */
const GMAIL = 'https://mail.google.com/'

export function PastBody({ digest, past }: { readonly digest: Digest; readonly past: boolean }) {
  const sections = sectionsOf(digest.entries)
  // A past check is read against the day it ran: otherwise every due date in it turns red and late.
  const today = localDay(past ? new Date(digest.startedAt) : new Date())
  return (
    <>
      {digest.state === 'ok' ? null : (
        <div class={digest.state === 'failed' ? 'notice err' : 'notice ask'}>
          <div class="head">{digest.state === 'failed' ? 'This check failed' : 'This check is incomplete'}</div>
          {digest.reason === undefined ? null : <p>{digest.reason}</p>}
        </div>
      )}
      {digest.overflow > 0 ? (
        <p class="dim-2 i-note">{digest.overflow} older mails were left out: a check classifies the newest 400.</p>
      ) : null}

      <div class="i-sections">
        <Section kind="todo" title="To do" count={sections.todo.length} none="nothing asks for you" open>
          <ul class="i-list">
            {sections.todo.map((entry) => (
              <TodoRow key={entry.key} entry={entry} today={today} />
            ))}
          </ul>
        </Section>
        <Section kind="unsub" title="Unsubscribe" count={sections.unsubscribe.length} none="none">
          <ul class="i-list i-small">
            {sections.unsubscribe.map((group) => (
              <SenderRow key={group.address} group={group} />
            ))}
          </ul>
        </Section>
        <Section kind="info" title="Info" count={sections.info.length} none="none">
          <MailRows entries={sections.info} />
        </Section>
        <Section kind="spam" title="Spam" count={sections.spam.length} none="none">
          <MailRows entries={sections.spam} />
        </Section>
        {sections.unclassified.length === 0 ? null : (
          <Section kind="other" title="Unclassified" count={sections.unclassified.length} none="none">
            <MailRows entries={sections.unclassified} />
          </Section>
        )}
      </div>
    </>
  )
}

type SectionKind = 'todo' | 'unsub' | 'info' | 'spam' | 'other'

/** A heading with its colour and count that folds what is under it; with nothing under it, one quiet line. */
function Section(props: {
  readonly kind: SectionKind
  readonly title: string
  readonly count: number
  readonly none: string
  readonly open?: boolean
  readonly children: ComponentChildren
}) {
  const { kind, title, count, none, open = false, children } = props
  const heading = (
    <>
      <span class="i-swatch" aria-hidden="true" />
      <span class="i-name">{title}</span>
      <span class="i-count">{count === 0 ? none : count}</span>
    </>
  )
  if (count === 0) return <div class={`i-sec i-sec-${kind} i-sec-empty`}>{heading}</div>
  return (
    <details class={`i-sec i-sec-${kind}`} open={open}>
      <summary>
        {heading}
        <Icon name="caret-down" size={18} class="i-caret" />
      </summary>
      {children}
    </details>
  )
}

type CopyState = 'idle' | 'copied' | 'failed'

const COPY_LABEL: Readonly<Record<CopyState, string>> = { idle: 'Copy draft', copied: 'Copied', failed: 'Could not copy' }

function TodoRow({ entry, today }: { readonly entry: DigestEntry; readonly today: string }) {
  const [open, setOpen] = useState(false)
  const [copy, setCopy] = useState<CopyState>('idle')
  const due = entry.due === undefined ? undefined : dueText(entry.due, today)
  const ask = entry.ask ?? entry.subject

  useEffect(() => {
    if (copy === 'idle') return
    const timer = setTimeout(() => setCopy('idle'), COPIED_MS)
    return () => clearTimeout(timer)
  }, [copy])

  const copyDraft = async (): Promise<void> => {
    if (entry.draft === undefined) return
    try {
      await navigator.clipboard.writeText(entry.draft)
      setCopy('copied')
    } catch {
      setCopy('failed')
    }
  }

  return (
    <li>
      <div class="i-todo">
        <button type="button" class="i-todo-text" aria-expanded={open} onClick={() => setOpen((was) => !was)}>
          <span class="i-ask">
            {priorityOf(entry) === 'high' ? <span class="i-dot" role="img" aria-label="Urgent" /> : null}
            {ask}
          </span>
          <span class="i-meta">
            {due === undefined ? null : (
              <>
                <span class={due.urgent ? 'i-late' : undefined}>{due.text}</span>
                {' · '}
              </>
            )}
            {metaLine(entry)}
          </span>
        </button>
        <div class="i-acts">
          {entry.draft === undefined ? null : (
            <button
              type="button"
              class={`icon-btn i-icon i-copy-${copy}`}
              aria-label={COPY_LABEL[copy]}
              title={COPY_LABEL[copy]}
              onClick={() => void copyDraft()}
            >
              <Icon name={copy === 'copied' ? 'check' : 'copy'} />
            </button>
          )}
          <span class="sr-only" role="status">
            {copy === 'idle' ? '' : COPY_LABEL[copy]}
          </span>
          {isGmail(entry.link) ? (
            <a class="icon-btn i-icon" href={entry.link} target="_blank" rel="noreferrer noopener" aria-label="Open in Gmail" title="Open in Gmail">
              <Icon name="envelope-simple" />
            </a>
          ) : null}
        </div>
      </div>
      {open ? (
        <div class="i-more">
          {entry.ask === undefined || entry.subject === '' ? null : <p class="i-subject">{entry.subject}</p>}
          {entry.why === undefined ? null : <p class="i-why">{entry.why}</p>}
          {entry.draft === undefined ? null : <pre class="i-draft">{entry.draft}</pre>}
        </div>
      ) : null}
    </li>
  )
}

function SenderRow({ group }: { readonly group: SenderGroup }) {
  return (
    <li class="i-row">
      <span class="i-row-main">{group.sender}</span>
      <span class="dim-2 num">
        {group.count}
        {group.hasUnsubscribe ? '' : ' · no unsubscribe link'}
      </span>
    </li>
  )
}

function MailRows({ entries }: { readonly entries: readonly DigestEntry[] }) {
  return (
    <ul class="i-list i-small">
      {entries.map((entry) => (
        <li key={entry.key} class="i-row i-row-stack">
          <span class="i-row-main">{entry.subject || '(no subject)'}</span>
          <span class="dim-2">
            {senderOf(entry)} · {entry.account}
            {entry.why === undefined ? '' : ` · ${entry.why}`}
          </span>
        </li>
      ))}
    </ul>
  )
}

function senderOf(entry: DigestEntry): string {
  const { name, address } = splitFrom(entry.from)
  return name || address
}

function isGmail(link: string | undefined): link is string {
  return link !== undefined && link.startsWith(GMAIL)
}
