/**
 * `tasks.phone`, read apart from the rest of the block (spec 2026-11-28-alarmas, design D5; crit. 27).
 *
 * `tasksConfigSchema` is strict and its failure switches `tasks` off, so `phone` enters it as
 * `z.unknown()` and is read here, after the rest passed. AN ERROR HERE SWITCHES FCM OFF, NEVER THE
 * BOARD: the alarms go on by pull.
 *
 * The key of the service account lives OUTSIDE the state folder (`~/.factotum/secrets/`), named by an
 * absolute path in the config, as `inbox.passwordFile` does. It is read in `start()`.
 *
 * A WARNING NEVER CARRIES A VALUE, nor the whole path of the key: only the config path, the file's own
 * name and a code.
 */

import { readFile, stat } from 'node:fs/promises'
import { basename, isAbsolute } from 'node:path'
import { z } from 'zod'
import type { Logger } from '@factotum/core'
import { parseServiceAccount, type ServiceAccount } from './fcm.ts'

const phoneSchema = z.strictObject({
  fcm: z
    .strictObject({
      /** ABSOLUTE path to the JSON key of the service account. 0600. Never its content in the config. */
      serviceAccountFile: z.string().max(4096).refine(isAbsolute, 'serviceAccountFile must be an absolute path'),
    })
    .optional(),
})

export interface PhoneConfig {
  readonly fcmFile?: string
  readonly warning?: string
}

export function parsePhoneConfig(raw: unknown): PhoneConfig {
  if (raw === undefined) return {}
  const parsed = phoneSchema.safeParse(raw)
  if (parsed.success) return parsed.data.fcm === undefined ? {} : { fcmFile: parsed.data.fcm.serviceAccountFile }
  const issue = parsed.error.issues[0]
  const path = ['tasks', 'phone', ...(issue?.path ?? []).map(String)].join('.')
  return { warning: `${path}: ${issue?.message ?? 'invalid'}. FCM is off; the alarms go on by pull` }
}

const codeOf = (error: unknown): string => (typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown')

/** The account, or `undefined` with one line saying why. A key more open than 0600 is used, and said. */
export async function loadFcmAccount(file: string, log: Logger): Promise<ServiceAccount | undefined> {
  const name = basename(file)
  let text: string
  let mode: number
  try {
    mode = (await stat(file)).mode
    text = await readFile(file, 'utf8')
  } catch (error) {
    log.warn(`the FCM key ${name} could not be read (${codeOf(error)}). FCM is off; the alarms go on by pull`)
    return undefined
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    log.warn(`the FCM key ${name} is not JSON. FCM is off; the alarms go on by pull`)
    return undefined
  }
  const parsed = parseServiceAccount(raw)
  if (!parsed.ok) {
    log.warn(`the FCM key ${name}: ${parsed.reason}. FCM is off; the alarms go on by pull`)
    return undefined
  }
  if ((mode & 0o077) !== 0) log.warn(`the FCM key ${name} is readable by others than its owner; make it 0600`)
  return parsed.account
}
