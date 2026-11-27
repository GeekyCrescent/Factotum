/**
 * `activity()`: the completed cards per day and the streak, for `GET /activity` (design D8; crit. 5.3).
 *
 * Days are the board's zone's calendar days, never UTC ones and never 24-hour steps: Sydney changes
 * its clock in April and in October, and a completion near midnight lands on the day the owner lived.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { plusDays } from '../cycle.ts'
import { board, NOW, task, ZONE } from '../test-support.ts'
import type { Board, ClosedCycle, Task } from '../types.ts'
import { activity, ACTIVITY_DAYS, ACTIVITY_MAX_DAYS } from './activity.ts'

/** NOW of test-support: Wednesday 2026-10-14, 10:00 in Sydney. */
const TODAY = '2026-10-14'

/** 10:00 in Sydney of a day in October after the clock change (+11). */
function sydneyMorning(date: string): string {
  return new Date(`${date}T10:00:00+11:00`).toISOString()
}

function done(id: string, completedAt: string): Task {
  return task({ id, status: 'done', cycle: '2026-W42', completedAt })
}

function closedWith(id: string, cards: readonly Task[]): ClosedCycle {
  return { id, closedAt: '2026-10-12T00:00:00.000Z', done: cards, canceled: [], carried: [] }
}

/** One completion on each of these days (in Sydney), all on the board. */
function onDays(dates: readonly string[]): Board {
  return board(dates.map((date, i) => done(`d${i}`, sydneyMorning(date))))
}

function countOn(result: ReturnType<typeof activity>, date: string): number | undefined {
  return result.days.find((day) => day.date === date)?.done
}

test('crit. 5.3: 28 days that end today, oldest first, one per calendar day, zero on an empty board', () => {
  const result = activity(board(), NOW, ZONE)
  assert.equal(result.days.length, 28)
  assert.equal(result.days[0]?.date, plusDays(TODAY, -27))
  assert.equal(result.days[27]?.date, TODAY)
  result.days.forEach((day, i) => assert.equal(day.date, plusDays(TODAY, i - 27)))
  assert.ok(result.days.every((day) => day.done === 0))
  assert.equal(result.streak, 0)
})

test('crit. 5.3: today is the board zone’s day, not the UTC one', () => {
  // 13:30 UTC on the 14th is 00:30 on the 15th in Sydney.
  const lateNight = new Date('2026-10-14T13:30:00Z')
  const result = activity(board([done('a', lateNight.toISOString())]), lateNight, ZONE)
  assert.equal(result.days[27]?.date, '2026-10-15')
  assert.equal(countOn(result, '2026-10-15'), 1)
  assert.equal(result.streak, 1)
})

test('crit. 5.3: counts the done of the board and of every closed cycle, and nothing else', () => {
  const view = board(
    [
      done('here', sydneyMorning(TODAY)),
      task({ id: 'open', status: 'todo', cycle: '2026-W42' }),
      task({ id: 'gone', status: 'canceled', cycle: '2026-W42', updatedAt: sydneyMorning(TODAY) }),
    ],
    {
      cycles: [
        closedWith('2026-W40', [done('w40a', sydneyMorning('2026-10-01')), done('w40b', sydneyMorning('2026-10-01'))]),
        { ...closedWith('2026-W41', [done('w41', sydneyMorning(TODAY))]), canceled: [task({ id: 'c', status: 'canceled' })] },
      ],
    },
  )
  const result = activity(view, NOW, ZONE)
  assert.equal(countOn(result, TODAY), 2)
  assert.equal(countOn(result, '2026-10-01'), 2)
  assert.equal(result.days.reduce((sum, day) => sum + day.done, 0), 4)
})

test('crit. 5.3: a completion older than the window is not in the days', () => {
  const result = activity(onDays([plusDays(TODAY, -28)]), NOW, ZONE)
  assert.equal(result.days.reduce((sum, day) => sum + day.done, 0), 0)
})

test('crit. 5.3: the October clock change in Sydney (+10 → +11 on the 4th) keeps each completion on its day', () => {
  const view = board([
    // 23:30 on the 3rd, before the change (+10).
    done('before', '2026-10-03T13:30:00Z'),
    // 00:30 on the 5th, after the change (+11). At +10 it would still be the 4th.
    done('after', '2026-10-04T13:30:00Z'),
  ])
  const result = activity(view, NOW, ZONE)
  assert.equal(countOn(result, '2026-10-03'), 1)
  assert.equal(countOn(result, '2026-10-04'), 0)
  assert.equal(countOn(result, '2026-10-05'), 1)
})

test('crit. 5.3: the April clock change in Sydney (+11 → +10 on the 5th), and the days around it are all there', () => {
  const now = new Date('2026-04-10T00:00:00Z')
  const view = board([
    // 00:30 on the 5th, before the change (+11). At +10 it would be the 4th.
    done('before', '2026-04-04T13:30:00Z'),
    // 23:30 on the 5th, after the change (+10). At +11 it would be the 6th.
    done('after', '2026-04-05T13:30:00Z'),
  ])
  const result = activity(view, now, ZONE)
  assert.equal(result.days[27]?.date, '2026-04-10')
  result.days.forEach((day, i) => assert.equal(day.date, plusDays('2026-04-10', i - 27)))
  assert.equal(countOn(result, '2026-04-04'), 0)
  assert.equal(countOn(result, '2026-04-05'), 2)
  assert.equal(countOn(result, '2026-04-06'), 0)
})

test('crit. 5.3: the streak starts today when today has one', () => {
  const result = activity(onDays([TODAY, plusDays(TODAY, -1), plusDays(TODAY, -2)]), NOW, ZONE)
  assert.equal(result.streak, 3)
})

test('crit. 5.3: with none today, the streak starts yesterday; with none yesterday either, it is zero', () => {
  assert.equal(activity(onDays([plusDays(TODAY, -1), plusDays(TODAY, -2)]), NOW, ZONE).streak, 2)
  assert.equal(activity(onDays([plusDays(TODAY, -2), plusDays(TODAY, -3)]), NOW, ZONE).streak, 0)
})

test('crit. 5.3: a day without any cuts the streak', () => {
  const result = activity(onDays([TODAY, plusDays(TODAY, -1), plusDays(TODAY, -3), plusDays(TODAY, -4)]), NOW, ZONE)
  assert.equal(result.streak, 2)
})

test('crit. 5.3: a streak longer than 28 days is counted whole, past the window', () => {
  const forty = Array.from({ length: 40 }, (_, i) => plusDays(TODAY, -i))
  const result = activity(onDays(forty), NOW, ZONE)
  assert.equal(result.days.length, 28)
  assert.equal(result.streak, 40)
})

test('crit. 5.3 and 6.5: only counts — no title, no notes, no id of a card', () => {
  const secret = task({ id: 'SECRET-ID', title: 'SECRET-TITLE', notes: 'SECRET-NOTES', status: 'done', completedAt: sydneyMorning(TODAY) })
  const result = activity(board([secret]), NOW, ZONE)
  assert.deepEqual(Object.keys(result).sort(), ['days', 'streak'])
  assert.ok(result.days.every((day) => Object.keys(day).sort().join() === 'date,done'))
  assert.ok(!JSON.stringify(result).includes('SECRET'))
})

test('activity does not change the board it reads', () => {
  const view = onDays([TODAY])
  const before = JSON.stringify(view)
  activity(view, NOW, ZONE)
  assert.equal(JSON.stringify(view), before)
})

test('crit. 5.3: a completedAt that is no date is skipped, never a failed GET /activity', () => {
  const broken = task({ id: 'bad', status: 'done', cycle: '2026-W42', completedAt: 'not a date' })
  const result = activity(board([broken, done('ok', sydneyMorning(TODAY))]), NOW, ZONE)
  assert.equal(countOn(result, TODAY), 1)
  assert.equal(result.streak, 1)
})

test('crit. 5.3: the days asked for are held to 1..ACTIVITY_MAX_DAYS = 366; a count that is not one is the default', () => {
  const empty = board([])
  assert.equal(ACTIVITY_MAX_DAYS, 366)
  assert.equal(activity(empty, NOW, ZONE, 0).days.length, 1)
  assert.equal(activity(empty, NOW, ZONE, -5).days.length, 1)
  assert.equal(activity(empty, NOW, ZONE, 100_000).days.length, ACTIVITY_MAX_DAYS)
  assert.equal(activity(empty, NOW, ZONE, Number.NaN).days.length, ACTIVITY_DAYS)
  assert.equal(activity(empty, NOW, ZONE, 2.5).days.length, ACTIVITY_DAYS)
  assert.equal(activity(empty, NOW, ZONE, 7).days.at(-1)?.date, TODAY)
})
