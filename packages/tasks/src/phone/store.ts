/**
 * `phone.json`: the paired phone, its confirmations and how each alarm ended (design D3; crit. 7c).
 *
 * APART FROM `board.json` ON PURPOSE: the phone's state is not the board's, and the board gains a
 * single key (D1). Same promise as `board/store.ts`: one queue, written atomically (`0600`), memory
 * swapped only after the disk did.
 *
 * A DAMAGED FILE DOES NOT STOP `tasks`. Unlike the board, this is state that pairing again rebuilds:
 * it is copied to `phone.json.bad-<date>` and the store starts with no phone, so the alarms fall back
 * to the push.
 *
 * THE PRUNING LOOKS AT THE CARD, NOT AT `alarmsAhead`: an alarm leaves that list at its hour, exactly
 * when the tick needs its confirmation (blocker 3 of the v1 audit). A virtual occurrence's confirmation
 * (calendario D10) is kept while it stands — its series still rings that day at that hour — and goes
 * when the series stops, loses the alarm or changes its hour.
 */

import { copyFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type { Logger } from '@factotum/core'
import { writeAtomically } from '../board/store.ts'
import type { Board, Result } from '../types.ts'
import { resolveAlarm, standsStill } from './alarms.ts'

export const PHONE_FILE = 'phone.json'
export const MAX_OUTCOMES = 500
export const MAX_PHONE_NAME_CHARS = 60

/** What the PHONE did. `pushed` and `not-answered` come from the board, never from here (design D4). */
export type Outcome = 'dismissed' | 'completed'

export interface PhonePermissions {
  readonly notifications: boolean
  readonly exactAlarm: boolean
  readonly fullScreen: boolean
}

export interface PairedPhone {
  /** A UUID the app makes when installed. Not a secret: it keeps two phones from mixing confirmations. */
  readonly deviceId: string
  readonly name: string
  /** Never leaves by a GET nor to the log. */
  readonly fcmToken: string | null
  /** FCM said UNREGISTERED: until the next `pair` (crit. 27). */
  readonly fcmStale: boolean
  readonly permissions: PhonePermissions
  readonly pairedAt: string
  /** Any valid request from the phone. */
  readonly lastSeenAt: string
}

export interface Ack {
  readonly at: string
  /** When the FIRST confirmation in time arrived: a later `ack` never moves it (crit. 7b). */
  readonly receivedAt: string
}

export interface PhoneFile {
  readonly version: 1
  readonly phone: PairedPhone | null
  readonly acks: Readonly<Record<string, Ack>>
  readonly outcomes: Readonly<Record<string, Outcome>>
}

export const EMPTY_PHONE_FILE: PhoneFile = { version: 1, phone: null, acks: {}, outcomes: {} }

const iso = z.string().min(1).max(64)
const key = z.string().min(1).max(160)
const phoneFileSchema = z.strictObject({
  version: z.literal(1),
  phone: z
    .strictObject({
      deviceId: z.string().min(1).max(64),
      name: z.string().max(MAX_PHONE_NAME_CHARS),
      fcmToken: z.string().min(1).max(4096).nullable(),
      fcmStale: z.boolean(),
      permissions: z.strictObject({ notifications: z.boolean(), exactAlarm: z.boolean(), fullScreen: z.boolean() }),
      pairedAt: iso,
      lastSeenAt: iso,
    })
    .nullable(),
  acks: z.record(key, z.strictObject({ at: iso, receivedAt: iso })),
  outcomes: z.record(key, z.enum(['dismissed', 'completed'])),
})

/** Confirmations of alarms still standing and unanswered; outcomes of keys that resolve, the newest 500. */
export function pruneFile(file: PhoneFile, board: Board): PhoneFile {
  const acks = Object.entries(file.acks).filter(([k, ack]) => {
    const found = resolveAlarm(board, k)
    if (found === undefined || ack.at !== found.at || !standsStill(board, k)) return false
    // A virtual occurrence has no card to answer it yet: standing is enough (calendario crit. 3.16).
    return 'virtual' in found || (found.card.remindedAt === null && !found.card.reminderMissed)
  })
  const resolving = Object.entries(file.outcomes).filter(([k]) => resolveAlarm(board, k) !== undefined)
  const outcomes = resolving.slice(Math.max(0, resolving.length - MAX_OUTCOMES))
  const sameAcks = acks.length === Object.keys(file.acks).length
  const sameOutcomes = outcomes.length === Object.keys(file.outcomes).length
  if (sameAcks && sameOutcomes) return file
  return { ...file, acks: Object.fromEntries(acks), outcomes: Object.fromEntries(outcomes) }
}

export interface PhoneStore {
  readonly current: () => PhoneFile
  /** Runs `op` on the file of that moment, writes what it returns, and swaps it in. Never rejects. */
  readonly change: (op: (file: PhoneFile) => PhoneFile) => Promise<Result<PhoneFile>>
  readonly idle: () => Promise<void>
}

export interface PhoneStoreInput {
  /** The module's state folder, already made by the board's store. */
  readonly dir: string
  readonly now: Date
  readonly log: Logger
}

function codeOf(error: unknown): string {
  return typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown'
}

async function load(file: string, input: PhoneStoreInput): Promise<PhoneFile> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if (codeOf(error) !== 'ENOENT') input.log.warn(`${PHONE_FILE} could not be read (${codeOf(error)}); no phone, alarms go by push`)
    return EMPTY_PHONE_FILE
  }
  let parsed: ReturnType<typeof phoneFileSchema.safeParse> | undefined
  try {
    parsed = phoneFileSchema.safeParse(JSON.parse(text))
  } catch {
    parsed = undefined
  }
  if (parsed?.success === true) return parsed.data
  const copy = `${PHONE_FILE}.bad-${input.now.toISOString().replace(/[:.]/g, '-')}`
  try {
    await copyFile(file, join(input.dir, copy))
    input.log.warn(`${PHONE_FILE} is damaged; copied to ${copy}. No phone until it pairs again: alarms go by push`)
  } catch (error) {
    input.log.warn(`${PHONE_FILE} is damaged and could not be copied aside (${codeOf(error)}). No phone: alarms go by push`)
  }
  return EMPTY_PHONE_FILE
}

export async function openPhoneStore(input: PhoneStoreInput): Promise<PhoneStore> {
  const path = join(input.dir, PHONE_FILE)
  let file = await load(path, input)
  let tail: Promise<unknown> = Promise.resolve()

  const change = (op: (current: PhoneFile) => PhoneFile): Promise<Result<PhoneFile>> => {
    const run = async (): Promise<Result<PhoneFile>> => {
      let next: PhoneFile
      try {
        next = op(file)
      } catch (error) {
        input.log.error(`a change to ${PHONE_FILE} failed before writing: ${error instanceof Error ? error.message : 'unknown'}`)
        return { ok: false, error: { code: 'module-error', reason: 'the change could not be applied' } }
      }
      if (next === file) return { ok: true, value: file }
      try {
        await writeAtomically(path, next)
      } catch (error) {
        input.log.error(`${PHONE_FILE} could not be written (${codeOf(error)})`)
        return { ok: false, error: { code: 'module-error', reason: `${PHONE_FILE} could not be written (${codeOf(error)})` } }
      }
      file = next
      return { ok: true, value: next }
    }
    const next = tail.then(run)
    tail = next.catch(() => undefined)
    return next
  }

  return {
    current: () => file,
    change,
    idle: async () => {
      await tail
    },
  }
}
