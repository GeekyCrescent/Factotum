import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { CalendarCard, CalendarItem } from '../types.ts'
import { canDrag, cellAt, dropOf, withHeld, type CellBox } from './month-drag-model.ts'

/** A 7 × 2 grid of 100 × 80 boxes from (10, 20): enough to tell rows, columns, edges and gaps apart. */
const BOXES: readonly CellBox[] = Array.from({ length: 14 }, (_, i) => ({
  date: `2026-12-${String(i + 1).padStart(2, '0')}`,
  left: 10 + (i % 7) * 100,
  top: 20 + Math.floor(i / 7) * 80,
  right: 10 + (i % 7) * 100 + 99,
  bottom: 20 + Math.floor(i / 7) * 80 + 79,
}))

function card(id: string, over: Partial<CalendarCard> = {}): CalendarCard {
  return { id, title: id, status: 'todo', priority: 0, area: null, due: '2026-12-01', remindAt: null, reminded: false, alarm: false, snoozed: false, ...over }
}

test('crit. 2.5: cellAt is the box under the point, edges included; between or outside them, none', () => {
  assert.equal(cellAt(BOXES, 10, 20), '2026-12-01')
  assert.equal(cellAt(BOXES, 109, 99), '2026-12-01')
  assert.equal(cellAt(BOXES, 110, 20), '2026-12-02')
  assert.equal(cellAt(BOXES, 650, 150), '2026-12-14')
  assert.equal(cellAt(BOXES, 9, 50), undefined)
  assert.equal(cellAt(BOXES, 300, 500), undefined)
})

test('crit. 2.5: dropOf sends only to ANOTHER cell: its own day, or outside the grid, is nothing', () => {
  assert.equal(dropOf('2026-12-01', BOXES, 250, 150), '2026-12-10')
  assert.equal(dropOf('2026-12-01', BOXES, 50, 50), undefined)
  assert.equal(dropOf('2026-12-01', BOXES, 2000, 50), undefined)
})

test('crit. 2.8: a day the daemon would refuse (beyond 366 days of today) is not a drop either', () => {
  const bounds = { min: '2026-12-03', max: '2026-12-12' }
  assert.equal(dropOf('2026-12-05', BOXES, 250, 50, bounds), '2026-12-03')
  assert.equal(dropOf('2026-12-05', BOXES, 150, 50, bounds), undefined)
  assert.equal(dropOf('2026-12-05', BOXES, 650, 150, bounds), undefined)
  assert.equal(dropOf('2026-12-05', BOXES, 450, 150, bounds), '2026-12-12')
})

test('crit. 2.5, 2.8: only an open card or a Triage card on its day is dragged; done, reminder lines and unknown kinds are not', () => {
  assert.equal(canDrag({ kind: 'card', date: '2026-12-01', card: card('a') }), true)
  assert.equal(canDrag({ kind: 'card', date: '2026-12-01', card: card('t', { status: 'triage' }) }), true)
  assert.equal(canDrag({ kind: 'done', date: '2026-12-01', card: card('d', { status: 'done' }) }), false)
  assert.equal(canDrag({ kind: 'reminder', date: '2026-12-01', time: '18:00', card: card('r') }), false)
  assert.equal(canDrag({ kind: 'occurrence', date: '2026-12-01' } as unknown as CalendarItem), false)
})

test('crit. 2.5, 2.9: withHeld shows the card on its new day while the move is on its way, and nothing else changes', () => {
  const items: readonly CalendarItem[] = [
    { kind: 'card', date: '2026-12-01', card: card('a') },
    { kind: 'reminder', date: '2026-12-01', time: '09:00', card: card('b') },
    { kind: 'card', date: '2026-12-02', card: card('b', { due: '2026-12-02' }) },
  ]
  assert.equal(withHeld(items, undefined), items)
  const held = withHeld(items, { id: 'a', date: '2026-12-05' })
  assert.deepEqual(
    held.map((item) => `${item.date} ${item.kind} ${'card' in item ? item.card.id : ''}`),
    ['2026-12-01 reminder b', '2026-12-02 card b', '2026-12-05 card a'],
  )
  // The view itself is not changed.
  assert.equal(items[0]?.date, '2026-12-01')
})
