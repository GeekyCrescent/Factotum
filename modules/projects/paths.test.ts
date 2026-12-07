import { test } from 'node:test'
import assert from 'node:assert/strict'
import { contains, expandHome, inside } from './paths.ts'

test('expandHome expands ~ and ~/ and refuses ~other', () => {
  assert.equal(expandHome('~', '/home/me'), '/home/me')
  assert.equal(expandHome('~/Obsidian', '/home/me'), '/home/me/Obsidian')
  assert.equal(expandHome('~bob/x', '/home/me'), null)
  assert.equal(expandHome('/abs', '/home/me'), '/abs')
})

test('contains is about path segments, not prefixes', () => {
  assert.equal(contains('/v', '/v'), true)
  assert.equal(contains('/v', '/v/a/b'), true)
  assert.equal(contains('/v/', '/v/a'), true)
  assert.equal(contains('/v', '/vault'), false)
  assert.equal(contains('/v', '/v/../x'), false)
})

test('inside folds case only when asked', () => {
  assert.equal(inside('/Users/Me/V', '/users/me/v/x', true), true)
  assert.equal(inside('/Users/Me/V', '/users/me/v/x', false), false)
})
