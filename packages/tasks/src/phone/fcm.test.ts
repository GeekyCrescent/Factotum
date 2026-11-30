import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createVerify, generateKeyPairSync } from 'node:crypto'
import { captureLog, NOW } from '../test-support.ts'
import { createFcm, FCM_SCOPE, FCM_TIMEOUT_MS, parseServiceAccount, syncMessage, TOKEN_URL, type ServiceAccount } from './fcm.ts'

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const ACCOUNT: ServiceAccount = {
  projectId: 'demo-project',
  clientEmail: 'sender@demo-project.iam.gserviceaccount.com',
  privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
}
const PHONE_TOKEN = 'phone-token-SECRET-0123456789'
const ACCESS = 'ya29.ACCESS-SECRET'

interface Call {
  readonly url: string
  readonly init: RequestInit
}

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** A fetch that answers the token endpoint with `token` and the send with `send`, recording each call. */
function fakeFetch(send: () => Response | Promise<Response>, token: () => Response = () => json(200, { access_token: ACCESS, expires_in: 3599 })) {
  const calls: Call[] = []
  const fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input)
    calls.push({ url, init })
    return url === TOKEN_URL ? token() : send()
  }) as typeof globalThis.fetch
  return { fetch, calls }
}

function rig(send: () => Response | Promise<Response>, token?: () => Response) {
  const clock = { now: NOW }
  const log = captureLog()
  const f = fakeFetch(send, token)
  const fcm = createFcm(ACCOUNT, { fetch: f.fetch, now: () => clock.now, log })
  return { fcm, calls: f.calls, clock, log }
}

const decodePart = (part: string): Record<string, unknown> => JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>

// --- the message (crit. 25) -------------------------------------------------------------------

test('crit. 25: the message is data only, high priority, and its data is exactly { kind: sync }', () => {
  assert.deepEqual(syncMessage('tok'), { message: { token: 'tok', data: { kind: 'sync' }, android: { priority: 'high' } } })
})

// --- the JWT and the access token -------------------------------------------------------------

test('the JWT is RS256, for the messaging scope, one hour, and its signature verifies with the public key', async () => {
  const r = rig(() => json(200, { name: 'projects/demo-project/messages/1' }))
  assert.equal(await r.fcm.sync(PHONE_TOKEN), 'sent')
  const tokenCall = r.calls[0]
  assert.equal(tokenCall?.url, TOKEN_URL)
  const form = new URLSearchParams(String(tokenCall?.init.body))
  assert.equal(form.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer')
  const [header, claims, signature] = (form.get('assertion') ?? '').split('.')
  assert.deepEqual(decodePart(header ?? ''), { alg: 'RS256', typ: 'JWT' })
  const iat = Math.floor(NOW.getTime() / 1000)
  assert.deepEqual(decodePart(claims ?? ''), { iss: ACCOUNT.clientEmail, scope: FCM_SCOPE, aud: TOKEN_URL, iat, exp: iat + 3600 })
  const verified = createVerify('RSA-SHA256').update(`${header}.${claims}`).verify(publicKey, signature ?? '', 'base64url')
  assert.equal(verified, true)
})

test('the send goes to the project with the bearer token, and the access token is kept until 5 min before it expires', async () => {
  const r = rig(() => json(200, {}))
  await r.fcm.sync(PHONE_TOKEN)
  const sendCall = r.calls[1]
  assert.equal(sendCall?.url, 'https://fcm.googleapis.com/v1/projects/demo-project/messages:send')
  assert.equal(new Headers(sendCall?.init.headers).get('authorization'), `Bearer ${ACCESS}`)
  assert.deepEqual(JSON.parse(String(sendCall?.init.body)), syncMessage(PHONE_TOKEN))
  r.clock.now = new Date(NOW.getTime() + (3599 - 301) * 1000)
  await r.fcm.sync(PHONE_TOKEN)
  assert.equal(r.calls.filter((c) => c.url === TOKEN_URL).length, 1, 'cached')
  r.clock.now = new Date(NOW.getTime() + (3599 - 299) * 1000)
  await r.fcm.sync(PHONE_TOKEN)
  assert.equal(r.calls.filter((c) => c.url === TOKEN_URL).length, 2, 'renewed inside the last 5 min')
})

test('every call carries a timeout signal of its own', async () => {
  const r = rig(() => json(200, {}))
  await r.fcm.sync(PHONE_TOKEN)
  for (const call of r.calls) assert.ok(call.init.signal instanceof AbortSignal)
  assert.equal(FCM_TIMEOUT_MS, 10_000)
})

// --- the errors (crit. 27) --------------------------------------------------------------------

test('crit. 27: 404 UNREGISTERED is unregistered', async () => {
  const r = rig(() => json(404, { error: { code: 404, status: 'NOT_FOUND', details: [{ '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode: 'UNREGISTERED' }] } }))
  assert.equal(await r.fcm.sync(PHONE_TOKEN), 'unregistered')
})

test('crit. 27: a 400 on the field message.token is unregistered (measured in A3); any other 400 is failed', async () => {
  const onToken = rig(() =>
    json(400, {
      error: {
        code: 400,
        status: 'INVALID_ARGUMENT',
        details: [
          { '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode: 'INVALID_ARGUMENT' },
          { '@type': 'type.googleapis.com/google.rpc.BadRequest', fieldViolations: [{ field: 'message.token', description: 'not valid' }] },
        ],
      },
    }),
  )
  assert.equal(await onToken.fcm.sync(PHONE_TOKEN), 'unregistered')
  const elsewhere = rig(() => json(400, { error: { code: 400, status: 'INVALID_ARGUMENT', details: [{ '@type': 'type.googleapis.com/google.rpc.BadRequest', fieldViolations: [{ field: 'message.data' }] }] } }))
  assert.equal(await elsewhere.fcm.sync(PHONE_TOKEN), 'failed')
  const unreadable = rig(() => new Response('<html>', { status: 400 }))
  assert.equal(await unreadable.fcm.sync(PHONE_TOKEN), 'failed')
})

test('crit. 27: a 404 without UNREGISTERED (a wrong project, no FCM on it) is failed, never a dead token', async () => {
  const project = rig(() => json(404, { error: { code: 404, status: 'NOT_FOUND', message: 'Requested entity was not found.' } }))
  assert.equal(await project.fcm.sync(PHONE_TOKEN), 'failed')
  const bare = rig(() => new Response('Not Found', { status: 404 }))
  assert.equal(await bare.fcm.sync(PHONE_TOKEN), 'failed')
})

test('crit. 27: Google down, a timeout, or no access token is failed, with one line of its code', async () => {
  const down = rig(() => json(503, { error: { code: 503, status: 'UNAVAILABLE' } }))
  assert.equal(await down.fcm.sync(PHONE_TOKEN), 'failed')
  assert.ok(down.log.lines.some((line) => line.includes('503')))
  const timeout = rig(() => Promise.reject(new DOMException('timed out', 'TimeoutError')))
  assert.equal(await timeout.fcm.sync(PHONE_TOKEN), 'failed')
  const noToken = rig(() => json(200, {}), () => json(400, { error: 'invalid_grant' }))
  assert.equal(await noToken.fcm.sync(PHONE_TOKEN), 'failed')
  assert.equal(noToken.calls.length, 1, 'no send without an access token')
  const oddToken = rig(() => json(200, {}), () => json(200, { access_token: 42 }))
  assert.equal(await oddToken.fcm.sync(PHONE_TOKEN), 'failed')
})

test('a 401 drops the cached access token, so the next send asks for a new one', async () => {
  let status = 401
  const r = rig(() => json(status, {}))
  assert.equal(await r.fcm.sync(PHONE_TOKEN), 'failed')
  status = 200
  assert.equal(await r.fcm.sync(PHONE_TOKEN), 'sent')
  assert.equal(r.calls.filter((c) => c.url === TOKEN_URL).length, 2)
})

// --- the log (crit. 34) -----------------------------------------------------------------------

test('crit. 34: neither the phone token, the JWT, the access token nor the key reaches the log', async () => {
  const outcomes = [() => json(200, {}), () => json(404, {}), () => json(500, { error: { message: PHONE_TOKEN } }), () => Promise.reject(new Error(ACCESS))]
  const lines: string[] = []
  for (const send of outcomes) {
    const r = rig(send)
    await r.fcm.sync(PHONE_TOKEN)
    lines.push(...r.log.lines)
  }
  const keyLine = ACCOUNT.privateKey.split('\n')[1] ?? 'unreachable'
  for (const line of lines) {
    for (const secret of [PHONE_TOKEN, ACCESS, 'eyJ', keyLine]) assert.equal(line.includes(secret), false, `${secret.slice(0, 8)} in «${line}»`)
  }
})

// --- the service account file -----------------------------------------------------------------

test('parseServiceAccount takes project_id, client_email and private_key, and says what is wrong without a value', () => {
  const raw = { type: 'service_account', project_id: 'p', client_email: 'e@p.iam.gserviceaccount.com', private_key: '-----BEGIN PRIVATE KEY-----\nX\n-----END PRIVATE KEY-----\n', other: 1 }
  assert.deepEqual(parseServiceAccount(raw), { ok: true, account: { projectId: 'p', clientEmail: 'e@p.iam.gserviceaccount.com', privateKey: raw.private_key } })
  const bad = parseServiceAccount({ ...raw, private_key: 'not a key SECRET' })
  assert.equal(bad.ok, false)
  assert.equal(!bad.ok && bad.reason.includes('SECRET'), false)
  assert.equal(parseServiceAccount('nope').ok, false)
})
