import { test } from 'node:test'
import assert from 'node:assert/strict'
import { backToDrop, closeUnfinished, focusAfterWake, isBack, keepBack, isSnoozed, MAX_SNOOZE_DAYS, pickable, plusDays, snoozedOf, snoozeOptions, visible, wakesOnOpen } from './snooze-model.ts'

const TODAY = '2026-11-27' // a Friday

interface Card {
  readonly id: string
  readonly snoozedUntil?: string
}

const awake: Card = { id: 'a' }
const later: Card = { id: 'b', snoozedUntil: '2026-11-28' }
const backToday: Card = { id: 'c', snoozedUntil: TODAY }
const backBefore: Card = { id: 'd', snoozedUntil: '2026-11-20' }

test('crit. 4.2: a card is snoozed only while its day of return is after today', () => {
  assert.equal(isSnoozed(later, TODAY), true)
  assert.equal(isSnoozed(backToday, TODAY), false, 'the day of return it is no longer snoozed')
  assert.equal(isSnoozed(backBefore, TODAY), false)
  assert.equal(isSnoozed(awake, TODAY), false, 'no key, never snoozed')
})

test('crit. 4.3: a card is back from its day of return on, until the key is cleared', () => {
  assert.equal(isBack(backToday, TODAY), true)
  assert.equal(isBack(backBefore, TODAY), true)
  assert.equal(isBack(later, TODAY), false)
  assert.equal(isBack(awake, TODAY), false, 'no key, never back')
})

test('crit. 4.2 (2a): visible drops the snoozed cards, keeps the back and the awake ones, in order', () => {
  const tasks = [awake, later, backToday, backBefore]
  assert.deepEqual(visible(tasks, TODAY).map((t) => t.id), ['a', 'c', 'd'])
  assert.deepEqual(tasks.map((t) => t.id), ['a', 'b', 'c', 'd'], 'the input is not touched')
  assert.deepEqual(visible([], TODAY), [])
})

test('plusDays counts calendar days: month end, year end and a leap year', () => {
  assert.equal(plusDays('2026-11-30', 1), '2026-12-01')
  assert.equal(plusDays('2026-12-31', 1), '2027-01-01')
  assert.equal(plusDays('2028-02-28', 1), '2028-02-29', '2028 is a leap year')
  assert.equal(plusDays('2027-02-28', 1), '2027-03-01', '2027 is not')
  assert.equal(plusDays('2026-04-04', 1), '2026-04-05', 'Sydney’s summer-time change is no day of its own')
  assert.equal(plusDays(TODAY, 0), TODAY)
})

test('crit. 4.1: tomorrow, and the min of the field, is the next calendar day', () => {
  assert.equal(snoozeOptions(TODAY).tomorrow, '2026-11-28')
  assert.equal(snoozeOptions(TODAY).min, '2026-11-28')
  assert.equal(snoozeOptions('2026-11-30').tomorrow, '2026-12-01', 'across a month end')
  assert.equal(snoozeOptions('2026-12-31').tomorrow, '2027-01-01', 'across a year end')
  assert.equal(snoozeOptions('2028-02-28').min, '2028-02-29', 'into a leap day')
})

test('crit. 4.1: Monday is the next one, and a week away when today is a Monday', () => {
  assert.equal(snoozeOptions(TODAY).monday, '2026-11-30', 'from a Friday')
  assert.equal(snoozeOptions('2026-11-29').monday, '2026-11-30', 'from a Sunday, the day after')
  assert.equal(snoozeOptions('2026-11-30').monday, '2026-12-07', 'from a Monday, the one after')
  assert.equal(snoozeOptions('2026-12-01').monday, '2026-12-07', 'from a Tuesday')
  assert.equal(snoozeOptions('2026-12-29').monday, '2027-01-04', 'across a year end')
})

test('crit. 4.1: max is today + 366 days, the daemon’s limit', () => {
  assert.equal(MAX_SNOOZE_DAYS, 366)
  assert.equal(snoozeOptions(TODAY).max, '2027-11-28')
  assert.equal(snoozeOptions('2027-03-01').max, '2028-03-01', 'a year with a leap day in it')
  assert.equal(snoozeOptions('2028-02-29').max, '2029-03-01', 'from a leap day')
})

test('crit. 4.1: «Pick a date» takes a day from tomorrow to today + 366, and nothing else', () => {
  const options = snoozeOptions(TODAY)
  assert.equal(pickable('2026-11-28', options), true, 'tomorrow')
  assert.equal(pickable(plusDays(TODAY, MAX_SNOOZE_DAYS), options), true, 'the last day')
  assert.equal(pickable(TODAY, options), false, 'today')
  assert.equal(pickable(plusDays(TODAY, MAX_SNOOZE_DAYS + 1), options), false, 'one day past')
  assert.equal(pickable('', options), false, 'an empty field')
  assert.equal(pickable('2026-12-1', options), false, 'not a calendar date')
})

test('crit. 4.2: the «N snoozed» list is the snoozed cards only, the soonest back first', () => {
  const soon: Card = { id: 'e', snoozedUntil: '2026-11-29' }
  const tasks = [awake, { id: 'f', snoozedUntil: '2026-12-10' }, later, backToday, soon, { id: 'g', snoozedUntil: '2026-11-28' }]
  assert.deepEqual(snoozedOf(tasks, TODAY).map((t) => t.id), ['b', 'g', 'e', 'f'], 'by day of return; a tie keeps the board order')
  assert.equal(tasks[1]?.id, 'f', 'the input is not touched')
  assert.deepEqual(snoozedOf([awake, backBefore], TODAY), [], 'none snoozed: no chip')
})

test('crit. 4.4: opening a card that is back wakes it once, and only a card that is back', () => {
  assert.equal(wakesOnOpen(backToday, TODAY, false), true)
  assert.equal(wakesOnOpen(backToday, TODAY, true), false, 'already sent in this opening: a re-read does not send again')
  assert.equal(wakesOnOpen(later, TODAY, false), false, 'still snoozed: opening it from the list does not wake it')
  assert.equal(wakesOnOpen(awake, TODAY, false), false)
  assert.equal(wakesOnOpen(undefined, TODAY, false), false, 'not read yet')
})

test('crit. 4.3: a card that is back drops in the first time it is drawn in this visit, never again', () => {
  const tasks = [awake, later, backToday, backBefore]
  assert.deepEqual(backToDrop(tasks, TODAY, new Set()), ['c', 'd'])
  assert.deepEqual(backToDrop(tasks, TODAY, new Set(['c'])), ['d'], 'one already dropped in')
  assert.deepEqual(backToDrop([awake, later], TODAY, new Set()), [])
})

test('crit. 4.3: a card that is no longer back leaves `seen`, so coming back again in the visit drops it again', () => {
  const seen = new Set(['c', 'd'])
  const woken: Card = { id: 'c' }
  assert.deepEqual([...keepBack([woken, backBefore], TODAY, seen)], ['d'], 'c was woken: it can fall in again')
  assert.equal(keepBack([backToday, backBefore], TODAY, seen), seen, 'nothing left: the same set, no new render')
  assert.deepEqual(backToDrop([backToday], TODAY, keepBack([woken], TODAY, seen)), ['c'])
})

test('crit. 4.7: the close lists the unfinished cards of its cycle, In progress first, and no snoozed card', () => {
  const W = '2026-W47'
  const card = (id: string, status: string, over: Partial<{ cycle: string | null; snoozedUntil: string }> = {}) => ({ id, status, cycle: W, ...over })
  const tasks = [
    card('t', 'todo'),
    card('asleep', 'todo', { snoozedUntil: '2026-11-28' }),
    card('p', 'in_progress'),
    card('b', 'blocked'),
    card('back', 'blocked', { snoozedUntil: TODAY }),
    card('d', 'done'),
    card('old', 'todo', { cycle: '2026-W46' }),
    card('bl', 'backlog', { cycle: null }),
  ]
  assert.deepEqual(closeUnfinished(tasks, W, TODAY).map((t) => t.id), ['p', 't', 'b', 'back'], 'a card that is back is listed')
})

test('crit. 4.2: after an Unsnooze the focus goes to the next row, or the one before at the end; none left, the title', () => {
  assert.equal(focusAfterWake(['a', 'b', 'c'], 'b', ['a', 'c']), 'c')
  assert.equal(focusAfterWake(['a', 'b', 'c'], 'c', ['a', 'b']), 'b', 'the last row: the one before it')
  assert.equal(focusAfterWake(['a'], 'a', []), undefined)
  assert.equal(focusAfterWake(['a', 'b'], 'a', ['a', 'b']), undefined, 'still there: nothing to move')
})
