/**
 * «Alarms phone» (spec 2026-11-28-alarmas, crit. 29; maqueta G1): the paired phone — its name, when it
 * last synced, each permission and FCM — and Unpair, asked first inside the sheet. Asking puts the focus
 * on «Keep it», the safe answer; once unpaired, it goes to the sheet's title and a status line says so. With no phone, how
 * to pair: the exact address on the board's own host; through the relay, only the board host's name,
 * because this host's address would answer `501` (design D9).
 *
 * Not `phone-*`: in this client that prefix is the narrow screen's layout (`phone.tsx`, `phone.css`).
 */

import { useEffect, useRef, useState } from 'preact/hooks'
import type { PhoneView } from '../types.ts'
import { pairHelpOf, phoneRowsOf } from './alarm-model.ts'
import { shortDay } from './model.ts'
import { Sheet } from './sheet.tsx'
import { agoOf } from './triage-model.ts'

const TITLE_ID = 't-phone-title'
const ASK_ID = 't-phone-ask'

export function PairedPhoneSheet({
  phone,
  boardHost,
  onUnpair,
  onClose,
  focusBack,
}: {
  readonly phone: PhoneView | null
  /** `props.host`: set when the board is shown through the relay. */
  readonly boardHost: string | undefined
  readonly onUnpair: () => Promise<boolean>
  readonly onClose: () => void
  readonly focusBack: () => HTMLElement | null
}) {
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [unpaired, setUnpaired] = useState(false)
  const keep = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (asking) keep.current?.focus()
  }, [asking])

  const ask = (open: boolean): void => {
    setFailed(false)
    setAsking(open)
  }
  const unpair = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    const ok = await onUnpair()
    setBusy(false)
    setFailed(!ok)
    if (!ok) return
    setAsking(false)
    setUnpaired(true)
    document.getElementById(TITLE_ID)?.focus()
  }

  const foot =
    phone === null || asking ? undefined : (
      <button type="button" class="btn quiet t-phone-unpair" onClick={() => ask(true)}>
        Unpair
      </button>
    )
  return (
    <Sheet id={TITLE_ID} title="Alarms phone" onClose={onClose} focusBack={focusBack} {...(foot === undefined ? {} : { foot })}>
      <div class="t-phone">
        {unpaired ? (
          <p class="t-phone-help" role="status">
            Unpaired.
          </p>
        ) : null}
        {phone === null ? (
          <NoPhone boardHost={boardHost} />
        ) : (
          <>
            <div class="t-phone-id">
              <b>{phone.name}</b>
              <span>
                paired {shortDay(phone.pairedAt.slice(0, 10))}
                {agoOf(phone.lastSeenAt, new Date()) === '' ? '' : ` · last synced ${agoOf(phone.lastSeenAt, new Date())}`}
              </span>
            </div>
            {asking ? (
              <div class="t-phone-confirm" role="group" aria-labelledby={ASK_ID}>
                <p>
                  <b id={ASK_ID}>Unpair {phone.name}?</b> Its alarms stop ringing on it, and every alarm goes as the usual push until a phone pairs again.
                </p>
                {failed ? <p role="alert">The board did not take it. Try again.</p> : null}
                <div class="t-phone-confirm-row">
                  <button type="button" class="btn sm quiet" ref={keep} onClick={() => ask(false)}>
                    Keep it
                  </button>
                  <button type="button" class="btn sm t-phone-unpair-go" aria-disabled={busy} onClick={() => void unpair()}>
                    {busy ? 'Unpairing…' : 'Unpair'}
                  </button>
                </div>
              </div>
            ) : (
              <ul class="t-phone-rows">
                {phoneRowsOf(phone).map((row) => (
                  <li key={row.label}>
                    <span>{row.label}</span>
                    <span data-tone={row.tone}>{row.value}</span>
                  </li>
                ))}
              </ul>
            )}
            {asking ? null : (
              <p class="t-phone-help">Alarms marked on a card ring on this phone. If it does not confirm one two minutes before its hour, the board sends the usual push instead.</p>
            )}
          </>
        )}
      </div>
    </Sheet>
  )
}

function NoPhone({ boardHost }: { readonly boardHost: string | undefined }) {
  const help = pairHelpOf(boardHost, location.origin)
  return (
    <>
      <div class="t-phone-id">
        <b>No phone paired</b>
        <span>alarms go as the usual push</span>
      </div>
      {help.kind === 'address' ? (
        <>
          <p class="t-phone-help">Install the Factotum Alarms app on your Android phone and enter this address:</p>
          <p class="t-phone-help">
            <code>{help.address}</code>
          </p>
        </>
      ) : (
        <p class="t-phone-help">
          The board lives on <b>{help.host}</b>. Install the Factotum Alarms app on your Android phone and enter the https address of <b>{help.host}</b> — the one you open the board with there, not this host's.
        </p>
      )}
      <p class="t-phone-help">Pairing is announced to your devices. Only one phone at a time: pairing another replaces it.</p>
    </>
  )
}
