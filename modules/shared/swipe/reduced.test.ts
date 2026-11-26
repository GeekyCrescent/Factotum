import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isReducedMotion, REDUCED_MOTION_QUERY } from './reduced.ts'

const g = globalThis as { matchMedia?: unknown }

test('isReducedMotion: reads prefers-reduced-motion through matchMedia, on every call (crit. 1.10)', () => {
  const asked: string[] = []
  let reduce = true
  g.matchMedia = (query: string) => {
    asked.push(query)
    return { matches: reduce }
  }
  try {
    assert.equal(isReducedMotion(), true)
    reduce = false
    assert.equal(isReducedMotion(), false)
    assert.deepEqual(asked, [REDUCED_MOTION_QUERY, REDUCED_MOTION_QUERY])
  } finally {
    delete g.matchMedia
  }
})

test('isReducedMotion: without matchMedia (no browser) it is false, never a throw', () => {
  delete g.matchMedia
  assert.equal(isReducedMotion(), false)
})
