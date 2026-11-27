import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createTurnWrites, MAX_TURN_WRITES } from './turn-writes.ts'

const HUB = { kind: 'hub', hubPath: '/v/01-projects/x/x.md' } as const

test('a session nobody began has no snapshot, and noting into it does nothing', () => {
  const writes = createTurnWrites()
  writes.note('s1', '/p/a.md')
  writes.markBlocked('s1')
  assert.equal(writes.snapshot('s1'), undefined)
})

test('begin opens an empty list with the hub of the turn; note adds in order (crit. 11)', () => {
  const writes = createTurnWrites()
  writes.begin('s1', HUB)
  writes.note('s1', '/p/a.md')
  writes.note('s1', '/p/b.ts')
  assert.deepEqual(writes.snapshot('s1'), { writes: ['/p/a.md', '/p/b.ts'], hub: HUB, blocked: false })
})

test('a new turn starts EMPTY and unblocked (crit. 11, 13)', () => {
  const writes = createTurnWrites()
  writes.begin('s1', HUB)
  writes.note('s1', '/p/a.md')
  writes.markBlocked('s1')
  writes.begin('s1', undefined)
  assert.deepEqual(writes.snapshot('s1'), { writes: [], hub: undefined, blocked: false })
})

test('sessions do not see each other', () => {
  const writes = createTurnWrites()
  writes.begin('s1', HUB)
  writes.begin('s2', undefined)
  writes.note('s1', '/p/a.md')
  assert.deepEqual(writes.snapshot('s2')?.writes, [])
})

test('the same path twice is listed once', () => {
  const writes = createTurnWrites()
  writes.begin('s1', HUB)
  writes.note('s1', '/p/a.md')
  writes.note('s1', '/p/a.md')
  assert.deepEqual(writes.snapshot('s1')?.writes, ['/p/a.md'])
})

test('markBlocked is remembered for the turn', () => {
  const writes = createTurnWrites()
  writes.begin('s1', HUB)
  writes.markBlocked('s1')
  assert.equal(writes.snapshot('s1')?.blocked, true)
})

test('a snapshot is a copy: what was handed out does not change afterwards', () => {
  const writes = createTurnWrites()
  writes.begin('s1', HUB)
  writes.note('s1', '/p/a.md')
  const before = writes.snapshot('s1')
  writes.note('s1', '/p/b.md')
  writes.markBlocked('s1')
  assert.deepEqual(before, { writes: ['/p/a.md'], hub: HUB, blocked: false })
  // And the other way: changing what was handed out does not reach the list.
  ;(before?.writes as string[] | undefined)?.push('/p/injected.md')
  assert.deepEqual(writes.snapshot('s1')?.writes, ['/p/a.md', '/p/b.md'])
})

test('the list stops at 200 paths: a turn that writes 10 000 files does not grow without bound', () => {
  const writes = createTurnWrites()
  writes.begin('s1', HUB)
  for (let i = 0; i < 10_000; i++) writes.note('s1', `/p/f${i}.md`)
  const snapshot = writes.snapshot('s1')
  assert.equal(MAX_TURN_WRITES, 200)
  assert.equal(snapshot?.writes.length, MAX_TURN_WRITES)
  assert.equal(snapshot?.writes[0], '/p/f0.md')
})

test('forget drops the session', () => {
  const writes = createTurnWrites()
  writes.begin('s1', HUB)
  writes.forget('s1')
  assert.equal(writes.snapshot('s1'), undefined)
})
