/**
 * The facade `Phone` (spec 2026-11-28-alarmas, design D3): the decisions of `routes-model.ts` run
 * inside the queues of the two stores, the board's and `phone.json`.
 *
 * EVERY INPUT ARRIVES AS `unknown` and is shaped by `routes-model.ts`, as the board's facade does with
 * `shape.ts`. A decision is taken on the file OF THAT MOMENT, inside the queue, never on a copy read
 * before it.
 *
 * NOTHING HERE LOGS A TITLE OR A TOKEN (crit. 34): only keys, ids and codes.
 */

import type { Logger, Notifier } from '@factotum/core'
import type { OpContext } from '../board/ops.ts'
import type { BoardStore } from '../board/store.ts'
import type { Shaped } from '../shape.ts'
import { decideAck, decideAction, decideAlarms, decideCheck, decidePair, parseAck, parseAction, parseCheck, parsePair, requirePaired, type AckInput, type Decided, type PhoneRefusal } from './routes-model.ts'
import { pruneFile, type Outcome, type PhoneFile, type PhoneStore } from './store.ts'
import type { Phone, PhoneError, PhoneResult, PhoneView } from './types.ts'

export interface PhoneDeps {
  readonly board: BoardStore
  readonly store: PhoneStore
  readonly opContext: () => OpContext
  readonly now: () => Date
  readonly notify: Notifier
  readonly log: Logger
  /** Whether the daemon can send FCM at all (block F). Without it, the view says `off`. */
  readonly fcmOn?: () => boolean
}

function invalid(shaped: Shaped<unknown> & { readonly ok: false }): PhoneResult<never> {
  return { ok: false, error: { code: 'invalid', field: shaped.field, reason: shaped.reason } }
}

function refused(refusal: PhoneRefusal): PhoneResult<never> {
  return { ok: false, error: refusal }
}

/** The outcome kept last, so the cap of 500 drops the oldest (`pruneFile`). */
function withOutcome(file: PhoneFile, key: string, outcome: Outcome): PhoneFile {
  const { [key]: _old, ...rest } = file.outcomes
  return { ...file, outcomes: { ...rest, [key]: outcome } }
}

export function viewOf(file: PhoneFile, fcmOn: boolean): PhoneView | null {
  const phone = file.phone
  if (phone === null) return null
  const fcm = !fcmOn || phone.fcmToken === null ? 'off' : phone.fcmStale ? 'stale' : 'ok'
  return { name: phone.name, pairedAt: phone.pairedAt, lastSeenAt: phone.lastSeenAt, permissions: phone.permissions, fcm }
}

export function createPhone(deps: PhoneDeps): Phone {
  /**
   * Runs `decide` on the file of the moment and writes what it gives. A refusal writes nothing and
   * comes back as it is; a write that fails is a `module-error`.
   */
  const decided = async <T>(decide: (file: PhoneFile) => Decided<{ readonly body: T; readonly file: PhoneFile }>): Promise<PhoneResult<T>> => {
    let answer: PhoneResult<T> | undefined
    const written = await deps.store.change((file) => {
      const result = decide(file)
      if (!result.ok) {
        answer = refused(result.refusal)
        return file
      }
      answer = { ok: true, value: result.value.body }
      return result.value.file
    })
    if (!written.ok) return { ok: false, error: { code: 'module-error', reason: written.error.reason } }
    return answer ?? { ok: false, error: { code: 'module-error', reason: 'the phone could not be answered' } }
  }

  const pair: Phone['pair'] = async (raw) => {
    const input = parsePair(raw)
    if (!input.ok) return invalid(input)
    let announce = false
    const result = await decided((file) => {
      const paired = decidePair(file, input.value, deps.now())
      announce = paired.announce
      return { ok: true, value: { body: { paired: true as const }, file: paired.file } }
    })
    if (result.ok && announce) {
      deps.log.info('a new phone was paired for alarms')
      await deps.notify.send({ title: 'Tasks', body: `A phone was paired for alarms: ${input.value.name}`, path: '/m/tasks', tag: 'tasks-phone-paired' })
    }
    return result
  }

  const action: Phone['action'] = async (raw) => {
    const input = parseAction(raw)
    if (!input.ok) return invalid(input)
    const paired = requirePaired(deps.store.current(), input.value.deviceId)
    if (!paired.ok) return refused(paired.refusal)
    let refusal: PhoneRefusal | undefined
    let outcome: Outcome | null = null
    const changed = await deps.board.change((board) => {
      const result = decideAction(board, input.value, deps.opContext())
      if (!result.ok) {
        refusal = result.refusal
        return { ok: false, error: { code: 'conflict', reason: result.refusal.reason } }
      }
      outcome = result.value.outcome
      return { ok: true, value: { board: result.value.board } }
    })
    if (refusal !== undefined) {
      // Said once in the log: a «stale» may also be a virtual day that could not be made (calendario D10).
      // The key carries ids and dates, never a title.
      deps.log.warn(`phone ${input.value.action} on ${input.value.key} refused: ${(refusal as PhoneRefusal).code}`)
      return refused(refusal)
    }
    if (!changed.ok) return { ok: false, error: { code: 'module-error', reason: changed.error.reason } }
    const kept: Outcome | null = outcome
    const written = await deps.store.change((file) => {
      const seen = file.phone === null ? file : { ...file, phone: { ...file.phone, lastSeenAt: deps.now().toISOString() } }
      // The board OF THIS MOMENT, not the one of the action: an ack may have landed in between (code review, block H).
      return pruneFile(kept === null ? seen : withOutcome(seen, input.value.key, kept), deps.board.current())
    })
    // The board already changed: the action is done even if the outcome could not be kept.
    if (!written.ok) deps.log.warn(`the outcome of ${input.value.key} could not be kept (${written.error.code})`)
    if (kept !== null) deps.log.info(`alarm ${input.value.key} ${kept} on the phone`)
    return { ok: true, value: { ok: true } }
  }

  const shapedCall =
    <I, T>(parse: (raw: unknown) => Shaped<I>, decide: (file: PhoneFile, input: I) => Decided<{ readonly body: T; readonly file: PhoneFile }>) =>
    async (raw: unknown): Promise<PhoneResult<T>> => {
      const input = parse(raw)
      if (!input.ok) return invalid(input)
      return decided((file) => decide(file, input.value))
    }

  return {
    pair,
    action,
    alarms: (deviceId) => decided((file) => decideAlarms(deps.board.current(), file, deviceId ?? '', deps.now())),
    ack: async (raw) => {
      const answer = await shapedCall(parseAck, (file, input: AckInput) => decideAck(deps.board.current(), file, input, deps.now(), deps.notify.canReach()))(raw)
      // Counts, and the keys that will go as a push: what the phone was told, never a title (crit. 34).
      if (answer.ok) {
        const { accepted, late, unknown } = answer.value
        deps.log.info(`ack: ${accepted.length} accepted, ${late.length} late, ${unknown.length} unknown${late.length > 0 ? ` (late: ${late.join(', ')})` : ''}`)
      }
      return answer
    },
    check: shapedCall(parseCheck, (file, input) => decideCheck(deps.board.current(), file, input, deps.now())),
    unpair: async () => {
      const written = await deps.store.change((file) => (file.phone === null && Object.keys(file.acks).length === 0 ? file : { ...file, phone: null, acks: {} }))
      if (!written.ok) return { ok: false, error: { code: 'module-error', reason: written.error.reason } satisfies PhoneError }
      deps.log.info('the alarms phone was unpaired')
      return { ok: true, value: { paired: false } }
    },
    view: () => viewOf(deps.store.current(), deps.fcmOn?.() ?? false),
  }
}
