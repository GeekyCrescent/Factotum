import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createDealt, DEALT_SHEET, type DealStore } from './deal-model.ts'

const A = '2026-11-27T01:00:00.000Z'
const B = '2026-11-27T02:00:00.000Z'

function memoryStore(): DealStore & { readonly items: Map<string, string> } {
  const items = new Map<string, string>()
  return { items, getItem: (key) => items.get(key) ?? null, setItem: (key, value) => void items.set(key, value) }
}

const broken: DealStore = {
  getItem: () => {
    throw new Error('SecurityError')
  },
  setItem: () => {
    throw new Error('QuotaExceededError')
  },
}

test('the sheet deals a new answer once, and saves its at under factotum.tasks.dealt.sheet (crit. 1.9)', () => {
  const store = memoryStore()
  const dealt = createDealt(() => store)
  assert.equal(DEALT_SHEET, 'factotum.tasks.dealt.sheet')
  assert.equal(dealt.claim(DEALT_SHEET, A), true)
  assert.equal(store.items.get(DEALT_SHEET), A)
  assert.equal(dealt.claim(DEALT_SHEET, A), false, 'a poll that brings the same answer does not deal')
  assert.equal(dealt.claim(DEALT_SHEET, B), true, 'Ask again: a new at deals')
  assert.equal(store.items.get(DEALT_SHEET), B)
})

test('reopening an answer already seen this session does not deal it again, even after a reload of the page (crit. 1.9)', () => {
  const store = memoryStore()
  createDealt(() => store).claim(DEALT_SHEET, A)
  const later = createDealt(() => store)
  assert.equal(later.claim(DEALT_SHEET, A), false)
  assert.equal(later.claim(DEALT_SHEET, B), true)
})

test('a sessionStorage that throws, or none at all, falls back to the module state: still once per answer', () => {
  for (const store of [() => broken, () => undefined, () => { throw new Error('SecurityError') }]) {
    const dealt = createDealt(store)
    assert.equal(dealt.claim(DEALT_SHEET, A), true)
    assert.equal(dealt.claim(DEALT_SHEET, A), false)
    assert.equal(dealt.claim(DEALT_SHEET, B), true)
  }
})

test('a storage that reads but cannot write: the module state remembers what was dealt', () => {
  const store = memoryStore()
  const dealt = createDealt(() => ({ getItem: store.getItem, setItem: broken.setItem }))
  assert.equal(dealt.claim(DEALT_SHEET, A), true)
  assert.equal(dealt.claim(DEALT_SHEET, A), false)
})

test('no answer, nothing to deal', () => {
  const dealt = createDealt(() => memoryStore())
  assert.equal(dealt.claim(DEALT_SHEET, null), false)
  assert.equal(dealt.claim(DEALT_SHEET, undefined), false)
})

test('each place keeps its own count: dealing in one does not turn the other off (crit. 3.2)', () => {
  const dealt = createDealt(() => memoryStore())
  assert.equal(dealt.claim(DEALT_SHEET, A), true)
  assert.equal(dealt.claim('factotum.tasks.dealt.today', A), true)
  assert.equal(dealt.claim('factotum.tasks.dealt.today', A), false)
})
