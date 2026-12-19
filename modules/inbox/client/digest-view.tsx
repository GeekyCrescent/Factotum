/**
 * One digest, and the "Check mail" button (spec 2026-10-05, D9).
 *
 * WITHOUT AN `id` it is the latest digest, and the button: while a run goes on the button is
 * disabled and the progress is polled every two seconds; when the run ends, the new digest is
 * fetched and drawn without a reload (criterion 18). Opening the screen with a run already going —
 * the owner left and came back — does the same, because the first `GET status` says so (criterion 17).
 *
 * The latest digest is the pile (`latest.tsx`); WITH AN `id` it is a past digest from the history,
 * read-only (`past-body.tsx`).
 */

import { useCallback, useEffect, useRef, useState } from 'preact/hooks'
import type { AccountStatus, Digest, InboxStatus } from '../types.ts'
import type { ViewProps } from './contract.ts'
import { Latest } from './latest.tsx'
import { dollars, progressText, seconds, tokens } from './model.ts'
import { PastBody } from './past-body.tsx'

const POLL_MS = 2_000

export function DigestView({ view, id }: { readonly view: ViewProps; readonly id?: string }) {
  const { api, navigate } = view
  const [status, setStatus] = useState<InboxStatus | undefined>(undefined)
  /** `null`: there is none yet (404). `undefined`: not loaded. */
  const [digest, setDigest] = useState<Digest | null | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const [pressing, setPressing] = useState(false)
  /** Bumped by a failed poll, so the poll re-arms instead of stopping with the screen stuck on "running". */
  const [retry, setRetry] = useState(0)
  /** The id on screen NOW: a response for another one, arriving late, is dropped. */
  const shown = useRef(id)
  shown.current = id

  const loadStatus = useCallback(async (): Promise<InboxStatus> => {
    const next = await api.get<InboxStatus>('status')
    setStatus(next)
    return next
  }, [api])

  const loadDigest = useCallback(async (): Promise<void> => {
    try {
      const next = await api.get<Digest>(id === undefined ? 'digests/latest' : `digests/${encodeURIComponent(id)}`)
      if (shown.current !== id) return
      setDigest(next)
      setError(undefined)
    } catch (cause) {
      if (shown.current !== id) return
      if (statusOf(cause) === 404) setDigest(null)
      else setError(messageOf(cause))
    }
  }, [api, id])

  useEffect(() => {
    setDigest(undefined)
    void loadStatus().catch((cause: unknown) => setError(messageOf(cause)))
    void loadDigest()
  }, [loadStatus, loadDigest])

  // THE POLL: re-armed by every new status while a run goes on, and gone when it ends.
  useEffect(() => {
    if (status?.running !== true) return
    let live = true
    const timer = setTimeout(() => {
      void loadStatus()
        .then(async (next) => {
          if (live && !next.running && id === undefined) await loadDigest()
        })
        .catch((cause: unknown) => {
          if (!live) return
          setError(messageOf(cause))
          setRetry((count) => count + 1)
        })
    }, POLL_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [status, retry, loadStatus, loadDigest, id])

  const checkMail = async (): Promise<void> => {
    setPressing(true)
    try {
      await api.post('run')
      setError(undefined)
    } catch (cause) {
      // 409: one is already going — the status below shows it, which is all the owner needs.
      if (statusOf(cause) !== 409) setError(messageOf(cause))
    } finally {
      try {
        // A run that ended before this first look — a password file that is wrong fails at once — arms
        // no poll: its digest is fetched here, or the screen keeps showing the previous one.
        const next = await loadStatus()
        if (!next.running) await loadDigest()
      } catch (cause) {
        setError(messageOf(cause))
      }
      setPressing(false)
    }
  }

  const running = status?.running === true
  const past = id !== undefined

  return (
    <div class="i-screen">
      <header class="i-head">
        <div class="i-head-text">
          <p class="i-when">
            {past
              ? `Check of ${digest ? when(digest.startedAt) : '…'}`
              : digest
                ? `Last checked ${when(digest.startedAt)}`
                : digest === null
                  ? 'Not checked yet'
                  : ' '}
          </p>
          {running && !past ? (
            <p class="i-progress" role="status">
              {progressText(status?.progress)}
            </p>
          ) : null}
        </div>
        {past ? (
          <button type="button" class="btn sm" onClick={() => navigate('')}>
            Latest
          </button>
        ) : (
          <button type="button" class="btn sm i-check" disabled={running || pressing || status === undefined} onClick={() => void checkMail()}>
            Check mail
          </button>
        )}
      </header>

      {error === undefined ? null : (
        <div class="notice err" role="alert">
          <div class="head">Something went wrong</div>
          <p>{error}</p>
        </div>
      )}

      <Accounts accounts={past ? (digest?.accounts ?? []) : accountsOf(status, digest)} />

      {digest === null && !running ? (
        <div class="center-state">
          <h2>No check yet</h2>
          <p>Check mail reads the last 48 hours of your inbox and sorts what needs you from the rest.</p>
        </div>
      ) : null}

      {digest ? past ? <PastBody digest={digest} past /> : <Latest view={view} digest={digest} /> : null}

      <footer class="i-foot">
        {digest ? <p class="dim-3">{usageLine(digest)}</p> : null}
        <button type="button" class="i-link" onClick={() => navigate('history')}>
          History
        </button>
      </footer>
    </div>
  )
}

function Accounts({ accounts }: { readonly accounts: readonly (AccountStatus | { readonly id: string; readonly label: string })[] }) {
  if (accounts.length === 0) return null
  return (
    <div class="i-accounts">
      {accounts.map((account) => {
        const failed = 'state' in account && account.state === 'failed'
        return (
          <span key={account.id} class={failed ? 'chip i-failed' : 'chip'} title={failed ? account.reason : undefined}>
            {account.label}
            {'state' in account ? (failed ? ' · failed' : ` · ${account.eligible}`) : ''}
            {failed && account.reason !== undefined ? <span class="i-reason">{account.reason}</span> : null}
          </span>
        )
      })}
    </div>
  )
}

/** The configured accounts with their last state: before the first check, names only (criterion 2). */
function accountsOf(status: InboxStatus | undefined, digest: Digest | null | undefined): readonly (AccountStatus | { id: string; label: string })[] {
  if (status === undefined) return digest?.accounts ?? []
  return status.accounts.map((account) => account.last ?? { id: account.id, label: account.label })
}

function usageLine(digest: Digest): string {
  const usage = digest.usage
  return [
    `${usage.model}${usage.effort === undefined ? '' : ` (${usage.effort})`}`,
    `${usage.batches} batch${usage.batches === 1 ? '' : 'es'}`,
    `${tokens(usage.inputTokens)} in / ${tokens(usage.outputTokens)} out`,
    // No cost with Codex on Plus: the segment goes, never «$0.00» (spec 2026-12-15, D6).
    ...(usage.costUsd === undefined ? [] : [`${dollars(usage.costUsd)} equivalent`]),
    seconds(usage.ms),
  ].join(' · ')
}

export function when(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

function statusOf(cause: unknown): number | undefined {
  const status = (cause as { status?: unknown } | null)?.status
  return typeof status === 'number' ? status : undefined
}

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}
