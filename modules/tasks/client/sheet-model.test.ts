import { test } from 'node:test'
import assert from 'node:assert/strict'
import { returnTarget, tabTo } from './sheet-model.ts'

const live = { name: 'live', isConnected: true }
const gone = { name: 'gone', isConnected: false }
const root = { name: 'root', isConnected: true }

test('a sheet that closes gives the focus back where it was, while that is still on the page', () => {
  assert.equal(returnTarget(live, () => root), live)
  assert.equal(returnTarget(live, undefined), live)
})

test('crit. 4.2: where it was is gone (a card sunk, the chip of the last one): the nearest live target', () => {
  assert.equal(returnTarget(gone, () => root), root)
  assert.equal(returnTarget(null, () => root), root)
  assert.equal(returnTarget(gone, () => gone), undefined, 'a target that is gone too is no target')
  assert.equal(returnTarget(gone, () => null), undefined)
  assert.equal(returnTarget(gone, undefined), undefined)
})

test('a sheet that closes to open a card leaves the focus to the view: false, even with where it was still there', () => {
  assert.equal(returnTarget(live, () => false), undefined)
})

test('Tab stays in the sheet: from the last to the first, Shift+Tab from the first to the last', () => {
  assert.equal(tabTo(2, 3, false), 0)
  assert.equal(tabTo(0, 3, true), 2)
  assert.equal(tabTo(1, 3, false), undefined, 'inside: the browser moves it')
  assert.equal(tabTo(1, 3, true), undefined)
})

test('Tab from outside the stops (the title, -1) goes to the first, Shift+Tab to the last; no stops, nowhere', () => {
  assert.equal(tabTo(-1, 3, false), 0)
  assert.equal(tabTo(-1, 3, true), 2)
  assert.equal(tabTo(-1, 0, false), undefined)
})

test('calendario P8: the page itself (focus that had fallen to <body>) is no place to go back to', () => {
  const body = { name: 'body', isConnected: true, tagName: 'BODY' }
  assert.equal(returnTarget(body, () => root), root)
  assert.equal(returnTarget(body, undefined), undefined)
})
