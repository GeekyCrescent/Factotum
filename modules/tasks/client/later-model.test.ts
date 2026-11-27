import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { DealStore } from './deal-model.ts'
import { CLOSE_LATER, createLater } from './later-model.ts'
import { isDeferred } from './review-model.ts'

const W48 = '2026-W48'
const W49 = '2026-W49'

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

test('crit. 5.1: «Later» stores the open cycle under factotum.tasks.closeLater, and it reads back after a remount', () => {
  const store = memoryStore()
  createLater(() => store).write(W48)
  assert.equal(store.items.get(CLOSE_LATER), W48)
  assert.equal(CLOSE_LATER, 'factotum.tasks.closeLater')
  // A new `<Board>` (back from Cycles) reads what the page stored: no review again for this cycle.
  assert.equal(isDeferred(createLater(() => store).read(), W48), true)
})

test('crit. 5.1: a new session, or another open cycle, is not deferred', () => {
  assert.equal(isDeferred(createLater(() => memoryStore()).read(), W48), false)
  const store = memoryStore()
  createLater(() => store).write(W48)
  assert.equal(isDeferred(createLater(() => store).read(), W49), false)
})

test('a sessionStorage that throws, or none at all, falls back to the module state for the page', () => {
  for (const store of [() => broken, () => undefined, () => { throw new Error('SecurityError') }]) {
    const later = createLater(store)
    assert.equal(later.read(), null)
    later.write(W48)
    assert.equal(later.read(), W48)
  }
})

test('a storage that reads but cannot write: the module state remembers the «Later»', () => {
  const store = memoryStore()
  const later = createLater(() => ({ getItem: store.getItem, setItem: broken.setItem }))
  later.write(W48)
  assert.equal(later.read(), W48)
})

test('a storage that reads and writes is the truth: what it holds now wins over what this page remembers', () => {
  const store = memoryStore()
  const later = createLater(() => store)
  later.write(W48)
  store.items.set(CLOSE_LATER, W49)
  assert.equal(later.read(), W49)
  store.items.delete(CLOSE_LATER)
  assert.equal(later.read(), null)
})
