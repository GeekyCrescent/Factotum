/**
 * The phone's public shapes (spec 2026-11-28-alarmas, design D3). `types.ts` hands `Phone` on as a
 * member of `Tasks`; `modules/tasks/types.ts` declares the same shapes by hand (CLAUDE.md §1).
 *
 * MEMBERS ARE FUNCTION-TYPED PROPERTIES, never method syntax, for the reason in `types.ts`.
 */

export interface PhonePermissionsView {
  readonly notifications: boolean
  readonly exactAlarm: boolean
  readonly fullScreen: boolean
}

/** `GET /phone`: what the board shows. NO token, NO deviceId, NO origin (design D9). */
export interface PhoneView {
  readonly name: string
  readonly pairedAt: string
  readonly lastSeenAt: string
  readonly permissions: PhonePermissionsView
  readonly fcm: 'ok' | 'stale' | 'off'
}

/** Where one alarm stands, for the card's sheet (design D4; crit. 28). */
export type AlarmState = 'no-phone' | 'pending' | 'will-push' | 'on-phone' | 'dismissed' | 'pushed' | 'not-answered'

export interface AlarmView {
  readonly key: string
  readonly taskId: string
  readonly title: string
  readonly at: string
}

export type PhoneError =
  | { readonly code: 'invalid'; readonly field: string; readonly reason: string }
  /** `409`: not the paired phone, or none is (crit. 9). */
  | { readonly code: 'not-paired'; readonly reason: string }
  /** `409`: the alarm is no longer on the board as the phone has it (crit. 8). */
  | { readonly code: 'stale'; readonly reason: string }
  | { readonly code: 'module-error'; readonly reason: string }

export type PhoneResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: PhoneError }

export interface Phone {
  readonly pair: (raw: unknown) => Promise<PhoneResult<{ readonly paired: true }>>
  readonly alarms: (deviceId: string | undefined) => Promise<PhoneResult<{ readonly now: string; readonly alarms: readonly AlarmView[] }>>
  readonly ack: (raw: unknown) => Promise<PhoneResult<{ readonly accepted: readonly string[]; readonly late: readonly string[]; readonly unknown: readonly string[] }>>
  readonly check: (raw: unknown) => Promise<PhoneResult<{ readonly ring: boolean }>>
  readonly action: (raw: unknown) => Promise<PhoneResult<{ readonly ok: true }>>
  readonly unpair: () => Promise<PhoneResult<{ readonly paired: false }>>
  readonly view: () => PhoneView | null
}
