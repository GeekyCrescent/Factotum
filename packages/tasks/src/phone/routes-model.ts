/**
 * What the phone's routes decide, as pure functions (design D3; crit. 5–9, 7b, 8b, 20).
 *
 * Each takes the board, `phone.json` and the clock, and gives back the answer and the file to write.
 * The facade (`phone.ts`) runs them inside the stores' queues; nothing here touches a disk.
 *
 * THE ACK ORDER IS THE DESIGN (D3):
 * 1. already confirmed with the same `at` → `accepted`, `receivedAt` untouched. Every `Sync`
 *    re-confirms everything scheduled, also under two minutes from the hour, and that must never
 *    unconfirm (blocker 2 of the v1 audit). «Already confirmed» is also ANOTHER key of the same card
 *    (`keysOf`) confirmed with that `at`: the virtual one an occurrence was confirmed under before it
 *    was born at midnight. The key is `accepted` with that confirmation's `receivedAt`, the one that
 *    came in time (calendario D10, crit. 3.17c);
 * 2. unconfirmed, standing, `now < at − ACK_LEAD_MS` → `accepted`, and kept;
 * 3. unconfirmed, standing, no margin → `late`. ONLY AN UNCONFIRMED KEY CAN BE `late`, so the phone
 *    only unschedules what the board is about to push. AND ONLY IF THE BOARD CAN PUSH: with no device
 *    subscribed (`canPush` false) it is `accepted` and kept, or it would neither ring nor go (crit. 24);
 * 4. anything else → `unknown`; so is any key whose `at` is beyond the horizon (`ALARM_HORIZON_MS`).
 *
 * THE ACTION ORDER makes a repeat idempotent even when the first time already changed the card
 * (`moved` to Done clears `remindAt`): finished or archived answers ok before `at` is compared.
 *
 * A VIRTUAL KEY (calendario D10): a check of one whose card is already confirmed under its own key says
 * `ring: false`, so the two never both ring; an action on one still virtual makes the occurrence first
 * (`materializeOne`) and then acts on that card, and one whose day is gone is `stale` (crit. 3.18).
 */

import { z } from 'zod'
import { moveTask, type OpContext } from '../board/ops.ts'
import { materializeOne } from '../board/series-ops.ts'
import { shape, type Shaped } from '../shape.ts'
import type { Board, Task } from '../types.ts'
import { ALARM_HORIZON_MS, alarmsAhead, keyOf, keysOf, MAX_ALARMS, resolveAlarm, standsStill, type Alarm } from './alarms.ts'
import { MAX_PHONE_NAME_CHARS, pruneFile, type Outcome, type PairedPhone, type PhoneFile, type PhonePermissions } from './store.ts'

/** A confirmation counts if it reached the daemon before `remindAt − 2 min` (design D4; crit. 20). */
export const ACK_LEAD_MS = 2 * 60_000
const MAX_KEY_CHARS = 160
const MAX_TOKEN_CHARS = 4096

export type PhoneRefusal =
  | { readonly code: 'invalid'; readonly field: string; readonly reason: string }
  | { readonly code: 'not-paired'; readonly reason: string }
  | { readonly code: 'stale'; readonly reason: string }

export type Decided<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly refusal: PhoneRefusal }

// --- the shapes -------------------------------------------------------------------------------

const deviceId = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'a deviceId is a UUID')
const key = z.string().min(1).max(MAX_KEY_CHARS)
const at = z.iso.datetime({ offset: true, error: 'an at is an ISO date-time' })
const permissions = z.strictObject({ notifications: z.boolean(), exactAlarm: z.boolean(), fullScreen: z.boolean() })

const pairSchema = z.strictObject({
  deviceId,
  name: z.string().trim().min(1).max(MAX_PHONE_NAME_CHARS),
  fcmToken: z.string().min(1).max(MAX_TOKEN_CHARS).optional(),
  permissions,
})
const ackSchema = z.strictObject({ deviceId, scheduled: z.array(z.strictObject({ key, at })).max(MAX_ALARMS), permissions })
const checkSchema = z.strictObject({ deviceId, key, at })
const actionSchema = z.strictObject({ deviceId, key, at, action: z.enum(['dismiss', 'complete']) })

export interface PairInput {
  readonly deviceId: string
  readonly name: string
  readonly fcmToken?: string
  readonly permissions: PhonePermissions
}
export interface AckInput {
  readonly deviceId: string
  readonly scheduled: readonly { readonly key: string; readonly at: string }[]
  readonly permissions: PhonePermissions
}
export interface CheckInput {
  readonly deviceId: string
  readonly key: string
  readonly at: string
}
export interface ActionInput extends CheckInput {
  readonly action: 'dismiss' | 'complete'
}

export const parsePair = (raw: unknown): Shaped<PairInput> => shape(pairSchema, raw)
export const parseAck = (raw: unknown): Shaped<AckInput> => shape(ackSchema, raw)
export const parseCheck = (raw: unknown): Shaped<CheckInput> => shape(checkSchema, raw)
export const parseAction = (raw: unknown): Shaped<ActionInput> => shape(actionSchema, raw)

// --- the decisions ----------------------------------------------------------------------------

const NOT_PAIRED: Decided<never> = { ok: false, refusal: { code: 'not-paired', reason: 'this is not the paired phone; pair it again' } }
const STALE: Decided<never> = { ok: false, refusal: { code: 'stale', reason: 'that alarm is no longer on the board' } }

/** The paired phone, if `deviceId` is it. `alarms`, `ack`, `check` and `action` all ask this first (crit. 9). */
export function requirePaired(file: PhoneFile, id: string): Decided<PairedPhone> {
  return file.phone !== null && file.phone.deviceId === id ? { ok: true, value: file.phone } : NOT_PAIRED
}

function seen(file: PhoneFile, phone: PairedPhone, now: Date, permissions?: PhonePermissions): PhoneFile {
  return { ...file, phone: { ...phone, lastSeenAt: now.toISOString(), ...(permissions === undefined ? {} : { permissions }) } }
}

/** A pair always writes; `announce` when it is another phone than the one before (crit. 5). */
export function decidePair(file: PhoneFile, input: PairInput, now: Date): { readonly file: PhoneFile; readonly announce: boolean } {
  const same = file.phone !== null && file.phone.deviceId === input.deviceId
  const stamp = now.toISOString()
  const phone: PairedPhone = {
    deviceId: input.deviceId,
    name: input.name,
    fcmToken: input.fcmToken ?? null,
    fcmStale: false,
    permissions: input.permissions,
    pairedAt: same && file.phone !== null ? file.phone.pairedAt : stamp,
    lastSeenAt: stamp,
  }
  // Another phone's confirmations are not this one's: it has scheduled none of them.
  return { file: { ...file, phone, acks: same ? file.acks : {} }, announce: !same }
}

export function decideAlarms(
  board: Board,
  file: PhoneFile,
  id: string,
  now: Date,
): Decided<{ readonly body: { readonly now: string; readonly alarms: readonly Alarm[] }; readonly file: PhoneFile }> {
  const paired = requirePaired(file, id)
  if (!paired.ok) return paired
  return { ok: true, value: { body: { now: now.toISOString(), alarms: alarmsAhead(board, now) }, file: seen(file, paired.value, now) } }
}

export interface AckBody {
  readonly accepted: readonly string[]
  readonly late: readonly string[]
  readonly unknown: readonly string[]
}

export function decideAck(
  board: Board,
  file: PhoneFile,
  input: AckInput,
  now: Date,
  canPush = true,
): Decided<{ readonly body: AckBody; readonly file: PhoneFile }> {
  const paired = requirePaired(file, input.deviceId)
  if (!paired.ok) return paired
  const pruned = pruneFile(file, board)
  const acks = { ...pruned.acks }
  const accepted: string[] = []
  const late: string[] = []
  const unknown: string[] = []
  for (const item of input.scheduled) {
    if (acks[item.key]?.at === item.at) {
      accepted.push(item.key)
      continue
    }
    // Beyond the horizon nothing was handed out (`alarmsAhead`): such a key is unknown, and never kept.
    if (Date.parse(item.at) > now.getTime() + ALARM_HORIZON_MS) {
      unknown.push(item.key)
      continue
    }
    const found = resolveAlarm(board, item.key)
    const standing = standsStill(board, item.key) && found?.at === item.at
    // Step 1, the other way in: the same card already confirmed under another of its keys.
    const other = standing && found !== undefined && 'card' in found ? keysOf(found.card).find((k) => k !== item.key && acks[k]?.at === item.at) : undefined
    const before = other === undefined ? undefined : acks[other]
    if (before !== undefined) {
      acks[item.key] = { at: item.at, receivedAt: before.receivedAt }
      accepted.push(item.key)
      continue
    }
    if (!standing) unknown.push(item.key)
    else if (!canPush || now.getTime() < Date.parse(item.at) - ACK_LEAD_MS) {
      acks[item.key] = { at: item.at, receivedAt: now.toISOString() }
      accepted.push(item.key)
    } else late.push(item.key)
  }
  const written = seen({ ...pruned, acks }, paired.value, now, input.permissions)
  return { ok: true, value: { body: { accepted, late, unknown }, file: written } }
}

/** Does it still ring? Never the clock (crit. 8b). Writes only `lastSeenAt`. */
export function decideCheck(board: Board, file: PhoneFile, input: CheckInput, now: Date): Decided<{ readonly body: { readonly ring: boolean }; readonly file: PhoneFile }> {
  const paired = requirePaired(file, input.deviceId)
  if (!paired.ok) return paired
  const found = resolveAlarm(board, input.key)
  const standing = standsStill(board, input.key) && found?.at === input.at
  // A virtual key whose card is confirmed under its own key: that one rings, this one keeps quiet.
  const own = found !== undefined && 'card' in found ? keyOf(found.card) : undefined
  const quiet = own !== undefined && own !== input.key && file.acks[own]?.at === input.at
  return { ok: true, value: { body: { ring: standing && !quiet }, file: seen(file, paired.value, now) } }
}

/** A virtual occurrence made a card first, so the action has one (crit. 3.18); nothing if it no longer stands or its day is gone. */
function materialized(
  board: Board,
  input: ActionInput,
  virtual: { readonly series: { readonly id: string }; readonly date: string },
  ctx: OpContext,
): { readonly board: Board; readonly found: { readonly card: Task; readonly at: string; readonly archived: boolean } } | undefined {
  if (!standsStill(board, input.key) || resolveAlarm(board, input.key)?.at !== input.at) return undefined
  const made = materializeOne(board, virtual.series.id, virtual.date, ctx)
  return made.ok ? { board: made.value.board, found: { card: made.value.task, at: input.at, archived: false } } : undefined
}

/**
 * The board after the action, and the outcome to keep. `board` is the same object when there is
 * nothing to write (a repeat), so the store writes nothing. The pairing is asked before, by the facade.
 */
export function decideAction(start: Board, input: ActionInput, ctx: OpContext): Decided<{ readonly board: Board; readonly outcome: Outcome | null }> {
  const resolved = resolveAlarm(start, input.key)
  if (resolved === undefined) return STALE
  const made = 'virtual' in resolved ? materialized(start, input, resolved.virtual, ctx) : { board: start, found: resolved }
  if (made === undefined) return STALE
  const { board, found } = made
  const { card } = found
  if (found.archived || card.status === 'done' || card.status === 'canceled') return { ok: true, value: { board, outcome: null } }
  if (card.remindAt !== input.at || found.at !== input.at) return STALE
  if (input.action === 'dismiss') {
    // Nothing to write on the board; the outcome is kept again, in case the first one was lost between the two files.
    if (card.remindedAt !== null) return { ok: true, value: { board, outcome: 'dismissed' } }
    const dismissed = { ...card, remindedAt: ctx.now.toISOString(), updatedAt: ctx.now.toISOString() }
    return { ok: true, value: { board: { ...board, tasks: board.tasks.map((t) => (t.id === card.id ? dismissed : t)) }, outcome: 'dismissed' } }
  }
  const moved = moveTask(board, card.id, { status: 'done' }, ctx)
  // A live card that is not in triage always moves; anything else is the board refusing, said as stale.
  if (!moved.ok) return STALE
  return { ok: true, value: { board: moved.value.board, outcome: 'completed' } }
}
