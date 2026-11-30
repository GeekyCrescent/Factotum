/**
 * FCM HTTP v1 from the module, with no npm dependency (spec 2026-11-28-alarmas, design D5; crit. 25, 27, 34).
 *
 * NOT `ctx.notify`: a message to the app is not a notice to the owner. It is never shown, carries no
 * text, and only means something to this module's phone (ADR, block H). `ctx.notify` stays the only
 * way to tell the owner something.
 *
 * THE ACCESS TOKEN: a JWT RS256 signed with `node:crypto`, traded at Google's token endpoint, kept in
 * memory until 5 min before it expires. Measured against Google in A3 (tasks §M).
 *
 * THE MESSAGE CARRIES NOTHING OF THE CARD: `data` is exactly `{ kind: 'sync' }` (crit. 25). The app
 * then pulls through the tailnet.
 *
 * NOTHING SECRET IN THE LOG (crit. 34): never the phone's token, the JWT, the access token nor the
 * key. A line carries an HTTP status or the name of an error, and nothing that came back in a body.
 */

import { createSign } from 'node:crypto'
import { z } from 'zod'
import type { Logger } from '@factotum/core'

export const TOKEN_URL = 'https://oauth2.googleapis.com/token'
export const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging'
export const FCM_TIMEOUT_MS = 10_000
const JWT_LIFETIME_S = 3600
/** The access token is renewed this long before it expires. */
const RENEW_BEFORE_MS = 5 * 60_000

export interface ServiceAccount {
  readonly projectId: string
  readonly clientEmail: string
  readonly privateKey: string
}

export type FcmResult = 'sent' | 'unregistered' | 'failed'

export interface FcmDeps {
  readonly fetch: typeof fetch
  readonly now: () => Date
  readonly log: Logger
}

export interface Fcm {
  /** One `{ kind: sync }` to the phone. Never rejects. */
  readonly sync: (token: string) => Promise<FcmResult>
}

const accountSchema = z.object({
  project_id: z.string().min(1).max(128),
  client_email: z.string().min(3).max(256).includes('@'),
  private_key: z.string().includes('-----BEGIN PRIVATE KEY-----'),
})

/** The key file of the service account, read in `start()`. A reason names the field, never the value. */
export function parseServiceAccount(raw: unknown): { readonly ok: true; readonly account: ServiceAccount } | { readonly ok: false; readonly reason: string } {
  const parsed = accountSchema.safeParse(raw)
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path.join('.') ?? ''
    return { ok: false, reason: field === '' ? 'it is not a service account key' : `its ${field} is missing or not what a service account key carries` }
  }
  return { ok: true, account: { projectId: parsed.data.project_id, clientEmail: parsed.data.client_email, privateKey: parsed.data.private_key } }
}

/** Crit. 25: data only, high priority, and nothing of the card. */
export function syncMessage(token: string): object {
  return { message: { token, data: { kind: 'sync' }, android: { priority: 'high' } } }
}

const base64url = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url')

function signedJwt(account: ServiceAccount, now: Date): string {
  const iat = Math.floor(now.getTime() / 1000)
  const unsigned = `${base64url({ alg: 'RS256', typ: 'JWT' })}.${base64url({ iss: account.clientEmail, scope: FCM_SCOPE, aud: TOKEN_URL, iat, exp: iat + JWT_LIFETIME_S })}`
  return `${unsigned}.${createSign('RSA-SHA256').update(unsigned).sign(account.privateKey, 'base64url')}`
}

const errorSchema = z.object({
  error: z.object({
    details: z
      .array(z.object({ errorCode: z.string().optional(), fieldViolations: z.array(z.object({ field: z.string().optional() })).optional() }))
      .optional(),
  }),
})

/**
 * `UNREGISTERED` (a token FCM forgot), or a `400` whose violation is on `message.token` (a token with
 * no valid shape, measured in A3): neither is fixed by trying again. Any other `400` is ours, and a
 * `404` WITHOUT `UNREGISTERED` is the project (a wrong `project_id`, no FCM on it): `failed`, or a
 * mistake in the config would mark a healthy phone stale.
 */
async function isTokenGone(response: Response): Promise<boolean> {
  let body: unknown
  try {
    body = await response.json()
  } catch {
    return false
  }
  const parsed = errorSchema.safeParse(body)
  const details = parsed.success ? (parsed.data.error.details ?? []) : []
  if (details.some((d) => d.errorCode === 'UNREGISTERED')) return true
  return response.status === 400 && details.some((d) => d.fieldViolations?.some((v) => v.field === 'message.token') === true)
}

const nameOf = (error: unknown): string => (error instanceof Error ? error.name : 'unknown')

export function createFcm(account: ServiceAccount, deps: FcmDeps): Fcm {
  let cached: { readonly token: string; readonly expiresAt: number } | undefined

  const accessToken = async (): Promise<string | undefined> => {
    const now = deps.now()
    if (cached !== undefined && now.getTime() < cached.expiresAt - RENEW_BEFORE_MS) return cached.token
    const response = await deps.fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: signedJwt(account, now) }).toString(),
      signal: AbortSignal.timeout(FCM_TIMEOUT_MS),
    })
    const body = (await response.json().catch(() => undefined)) as { access_token?: unknown; expires_in?: unknown } | undefined
    if (!response.ok || typeof body?.access_token !== 'string') {
      deps.log.warn(`fcm: no access token (HTTP ${response.status}); the pull covers it`)
      return undefined
    }
    // Clamped: a zero or a negative would ask for a token on every send, a huge one would keep it too long.
    const seconds = typeof body.expires_in === 'number' ? Math.min(Math.max(body.expires_in, RENEW_BEFORE_MS / 1000 + 60), JWT_LIFETIME_S) : JWT_LIFETIME_S
    cached = { token: body.access_token, expiresAt: now.getTime() + seconds * 1000 }
    return cached.token
  }

  const send = async (token: string): Promise<FcmResult> => {
    const bearer = await accessToken()
    if (bearer === undefined) return 'failed'
    const response = await deps.fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(account.projectId)}/messages:send`, {
      method: 'POST',
      headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
      body: JSON.stringify(syncMessage(token)),
      signal: AbortSignal.timeout(FCM_TIMEOUT_MS),
    })
    if (response.ok) {
      // The body is not needed; reading it to the end lets the connection go back to the pool.
      await response.body?.cancel()
      return 'sent'
    }
    if (response.status === 401) cached = undefined
    if (await isTokenGone(response)) {
      deps.log.warn(`fcm: the phone's token is no longer registered (HTTP ${response.status}); it waits for the next pair`)
      return 'unregistered'
    }
    deps.log.warn(`fcm: the sync was not sent (HTTP ${response.status}); the pull covers it`)
    return 'failed'
  }

  return {
    sync: async (token) => {
      try {
        return await send(token)
      } catch (error) {
        deps.log.warn(`fcm: the sync was not sent (${nameOf(error)}); the pull covers it`)
        return 'failed'
      }
    },
  }
}
