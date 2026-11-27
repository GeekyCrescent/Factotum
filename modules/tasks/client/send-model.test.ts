import { test } from 'node:test'
import assert from 'node:assert/strict'
import { errorAfterClear, resultOf } from './send-model.ts'

/** What `api.ts` throws: an ordinary `Error` with `status` and `body` on it. */
const apiError = (message: string, status: number) => Object.assign(new Error(message), { status, body: undefined })

test('resultOf: an answer from the daemon keeps its status and message, so a 409 can be told apart (design D1)', () => {
  assert.deepEqual(resultOf(apiError('the cycle is already closed', 409)), {
    ok: false,
    status: 409,
    message: 'the cycle is already closed',
  })
})

test('resultOf: no answer at all is status 0, as api.ts writes it (crit. 1.5)', () => {
  assert.deepEqual(resultOf(apiError('could not reach the daemon', 0)), { ok: false, status: 0, message: 'could not reach the daemon' })
})

test('resultOf: an error with no status, or no number for one, is status 0 too', () => {
  assert.deepEqual(resultOf(new Error('boom')), { ok: false, status: 0, message: 'boom' })
  assert.deepEqual(resultOf(Object.assign(new Error('odd'), { status: '500' })), { ok: false, status: 0, message: 'odd' })
})

test('resultOf: something thrown that is not an Error still gives a message', () => {
  assert.deepEqual(resultOf('down'), { ok: false, status: 0, message: 'down' })
  assert.deepEqual(resultOf(undefined), { ok: false, status: 0, message: 'undefined' })
})

test('clearing one send\'s notice leaves a newer one alone; clearing with no message clears any', () => {
  assert.equal(errorAfterClear('already closed', 'already closed'), undefined)
  assert.equal(errorAfterClear('Failed to fetch', 'already closed'), 'Failed to fetch')
  assert.equal(errorAfterClear('anything', undefined), undefined)
  assert.equal(errorAfterClear(undefined, 'already closed'), undefined)
})
