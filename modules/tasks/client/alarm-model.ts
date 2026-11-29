/**
 * The alarm on a card (spec 2026-11-28-alarmas, D9), PURE so `node --test` reaches it.
 *
 * The switch: whether it is offered, and how the draft holds it. Under it, the line of its state
 * (crit. 28), from `alarmStates` of `GET /board`: the client never reads `phone.json`. And the phone
 * itself (crit. 29): the chip of the bar and the rows of `paired-phone-sheet`, from `GET /phone`.
 */

import type { AlarmState, PhoneView, Status } from '../types.ts'

/** How the draft holds the switch: every field of `Draft` is a string, and `edit` takes one. */
export const ALARM_ON = 'on'

/** Only with a reminder, and only on an open card: the board refuses an alarm anywhere else (D1). */
export function canMarkAlarm(remind: string, status: Status): boolean {
  return remind !== '' && status !== 'done' && status !== 'canceled'
}

/** The colour of a line: `ok` green, `quiet` grey, `warn` amber (it goes as a push), `done` faint, `err` red. */
export type Tone = 'ok' | 'quiet' | 'warn' | 'done' | 'err'

const LINES: Readonly<Record<AlarmState, { readonly text: string; readonly tone: Tone }>> = {
  'on-phone': { text: 'On the phone ✓', tone: 'ok' },
  'pending': { text: 'Not on the phone yet — a push goes at the hour if it is not', tone: 'quiet' },
  'will-push': { text: 'It goes as a push', tone: 'warn' },
  'no-phone': { text: 'No phone paired — it goes as a push', tone: 'warn' },
  'dismissed': { text: 'Dismissed on the phone', tone: 'done' },
  'pushed': { text: 'Sent as a push', tone: 'done' },
  'not-answered': { text: 'Not answered', tone: 'err' },
}

/** Crit. 28: what the sheet says under the switch. */
export function alarmLineOf(state: AlarmState): { readonly text: string; readonly tone: Tone } {
  return LINES[state]
}

/** What is off on the phone: each permission, and an FCM token the board can no longer use. */
function offOf(phone: PhoneView): number {
  const { notifications, exactAlarm, fullScreen } = phone.permissions
  return [notifications, exactAlarm, fullScreen].filter((granted) => !granted).length + (phone.fcm === 'stale' ? 1 : 0)
}

/**
 * The chip of the bar (crit. 29): grey with no phone — it is still the way to learn how to pair —,
 * green with everything granted, amber with what is to fix. FCM `off` is the config's choice, not a fault.
 */
export function phoneChipOf(phone: PhoneView | null): { readonly tone: 'none' | 'ok' | 'warn'; readonly toFix: number } {
  if (phone === null) return { tone: 'none', toFix: 0 }
  const toFix = offOf(phone)
  return { tone: toFix === 0 ? 'ok' : 'warn', toFix }
}

export interface PhoneRow {
  readonly label: string
  readonly value: string
  readonly tone: Tone
}

const on = (label: string): PhoneRow => ({ label, value: 'On', tone: 'ok' })

/** The rows of `paired-phone-sheet`: what each permission off means, and where it is turned on. */
export function phoneRowsOf(phone: PhoneView): readonly PhoneRow[] {
  const { notifications, exactAlarm, fullScreen } = phone.permissions
  const fcm: PhoneRow =
    phone.fcm === 'ok'
      ? on('Sync push (FCM)')
      : phone.fcm === 'stale'
        ? { label: 'Sync push (FCM)', value: 'Stale — open the app to refresh it', tone: 'warn' }
        : { label: 'Sync push (FCM)', value: 'Off on this board — the app syncs every 15 min', tone: 'quiet' }
  return [
    notifications ? on('Notifications') : { label: 'Notifications', value: 'Off — the alarm cannot show; turn it on in the app', tone: 'warn' },
    exactAlarm ? on('Exact alarms') : { label: 'Exact alarms', value: 'Off — nothing is confirmed, every alarm goes as a push', tone: 'warn' },
    fullScreen ? on('Full screen') : { label: 'Full screen', value: 'Off — it rings as a notice; turn it on in the app', tone: 'warn' },
    fcm,
  ]
}

/**
 * How to pair, with no phone (crit. 29). On the board's own host, the address the page was loaded from.
 * Through the relay (`boardHost` set), the board host's NAME and no address: the client does not know
 * the other host's origin, and this one's would answer `501` (design D9).
 */
export function pairHelpOf(boardHost: string | undefined, origin: string): { readonly kind: 'address'; readonly address: string } | { readonly kind: 'host'; readonly host: string } {
  return boardHost === undefined ? { kind: 'address', address: origin } : { kind: 'host', host: boardHost }
}
