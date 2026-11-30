/**
 * The alarms of repeating cards (spec 2026-11-28-calendario, design D10; crit. 3.11c, 3.16–3.19).
 * `alarms.test.ts` keeps its cases as they were: a card that is not an occurrence behaves the same.
 *
 * Sydney; `NOW` is Wednesday 2026-10-14, 10:00. A daily with an alarm at 08:00 made today: today's card
 * exists (its 08:00 is gone), and the 15th onwards are virtual.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { board, ctx, NOW, task } from '../test-support.ts'
import type { Board, Result, Series, Task } from '../types.ts'
import { moveTask, removeTask } from '../board/ops.ts'
import { rescheduleTask } from '../board/reschedule.ts'
import { generate, materializeOne, patchSeries, repeatTask, stopSeries } from '../board/series-ops.ts'
import { ALARM_HORIZON_MS, alarmKey, alarmsAhead, fingerprint, keyOf, keysOf, MAX_ALARMS, resolveAlarm, seriesKey, standsStill } from './alarms.ts'

const AT = (date: string): string => `${date}T08:00:00+11:00`
const MIDNIGHT = new Date('2026-10-14T13:00:30Z')

function ok<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(`expected ok, got ${result.error.code}: ${result.error.reason}`)
  return result.value
}

function daily(over: Partial<Task> = {}): { readonly b: Board; readonly s: Series; readonly today: Task } {
  const card = task({ id: 'c', title: 'Pills', status: 'todo', cycle: '2026-W42', due: '2026-10-14', remindAt: AT('2026-10-14'), alarm: true, ...over })
  const made = ok(repeatTask(board([card]), 'c', { repeat: { every: 'day', interval: 1 } }, ctx()))
  return { b: made.board, s: made.series, today: made.task }
}

const virtualOf = (s: Series, date: string): string => seriesKey(s.id, date, AT(date))

test('crit. 3.17: a card — also an occurrence — keeps its key; a virtual one has the series’, its pattern date and its hour', () => {
  const { b, s, today } = daily()
  assert.equal(keyOf(today), alarmKey('c', AT('2026-10-14')))
  const first = alarmsAhead(b, NOW)[0]
  assert.deepEqual(first, { key: `${s.id}/2026-10-15@${AT('2026-10-15')}`, taskId: s.id, title: 'Pills', at: AT('2026-10-15') })
})

test('crit. 3.16: the virtual ones in the horizon only — at > now and ≤ now + 14 days — one a day', () => {
  const { b } = daily()
  const ahead = alarmsAhead(b, NOW)
  const dates = ahead.map((a) => a.at.slice(0, 10))
  assert.equal(dates[0], '2026-10-15')
  assert.equal(dates[dates.length - 1], '2026-10-28')
  assert.equal(dates.length, 14)
  assert.ok(ahead.every((a) => Date.parse(a.at) > NOW.getTime() && Date.parse(a.at) <= NOW.getTime() + ALARM_HORIZON_MS))
})

test('crit. 3.16, 3.11c: none for a date with a card, ≤ through, or in ahead with its card gone', () => {
  const { b, s } = daily()
  const made = ok(materializeOne(b, s.id, '2026-10-16', ctx()))
  const withCard = alarmsAhead(made.board, NOW)
  assert.deepEqual(withCard.filter((a) => a.at.startsWith('2026-10-16')).map((a) => a.key), [alarmKey(made.task.id, AT('2026-10-16'))])
  const gone = ok(removeTask(made.board, made.task.id)).board
  assert.equal(alarmsAhead(gone, NOW).some((a) => a.at.startsWith('2026-10-16')), false)
  const movedAndGone = ok(removeTask(ok(rescheduleTask(made.board, made.task.id, { due: '2026-10-18' }, ctx())).board, made.task.id)).board
  assert.equal(alarmsAhead(movedAndGone, NOW).some((a) => a.at.startsWith('2026-10-16')), false)
})

test('crit. 3.16: a series in a zone Intl does not know gives no virtual alarm, and does not throw', () => {
  const { b } = daily()
  assert.deepEqual(alarmsAhead({ ...b, timeZone: 'Mars/Olympus' }, NOW), [])
})

test('crit. 3.16: cards and virtual ones are sorted together and cut together at MAX_ALARMS', () => {
  const { b, s } = daily()
  const many = Array.from({ length: 8 }, (_, i) => ({ ...s, id: `s${i}` }))
  const card = task({ id: 'soon', status: 'todo', cycle: '2026-W42', remindAt: '2026-10-14T12:00:00+11:00', alarm: true })
  const ahead = alarmsAhead({ ...b, series: many, tasks: [...b.tasks, card] }, NOW)
  assert.equal(ahead.length, MAX_ALARMS)
  assert.equal(ahead[0]?.taskId, 'soon')
  assert.deepEqual(ahead.map((a) => a.at), [...ahead.map((a) => a.at)].sort())
})

test('crit. 3.17: before midnight the virtual; after generate, the card’s — and the virtual key resolves to it', () => {
  const { b, s } = daily()
  const before = alarmsAhead(b, new Date('2026-10-14T12:59:00Z'))
  assert.equal(before[0]?.key, virtualOf(s, '2026-10-15'))
  const after = generate(b, ctx(MIDNIGHT))
  assert.ok(after !== undefined)
  const born = after.board.tasks.find((t) => t.occurrence?.date === '2026-10-15')
  assert.ok(born !== undefined)
  assert.equal(alarmsAhead(after.board, MIDNIGHT)[0]?.key, keyOf(born))
  const found = resolveAlarm(after.board, virtualOf(s, '2026-10-15'))
  assert.ok(found !== undefined && 'card' in found)
  assert.equal(found.card.id, born.id)
  assert.equal(standsStill(after.board, virtualOf(s, '2026-10-15')), true)
  assert.deepEqual(keysOf(born), [keyOf(born), virtualOf(s, '2026-10-15')])
})

test('crit. 3.17b: a moved occurrence keeps the card’s key with its new hour; D has no virtual, D+1 has its own', () => {
  const { b, s } = daily()
  const made = ok(materializeOne(b, s.id, '2026-10-15', ctx()))
  const moved = ok(rescheduleTask(made.board, made.task.id, { due: '2026-10-16' }, ctx()))
  assert.equal(keyOf(moved.task), alarmKey(made.task.id, AT('2026-10-16')))
  const ahead = alarmsAhead(moved.board, NOW)
  assert.equal(new Set(ahead.map((a) => a.key)).size, ahead.length)
  assert.equal(ahead.some((a) => a.key === virtualOf(s, '2026-10-15')), false)
  const on16 = ahead.filter((a) => a.at === AT('2026-10-16')).map((a) => a.key).sort()
  assert.deepEqual(on16, [keyOf(moved.task), virtualOf(s, '2026-10-16')].sort())
})

test('keysOf: a completed occurrence, or one without the alarm, has no key at all — no ghost series key', () => {
  const { b, today } = daily()
  const done = ok(moveTask(b, today.id, { status: 'done' }, ctx())).task
  assert.deepEqual(keysOf(done), [])
  assert.deepEqual(keysOf({ ...today, alarm: undefined } as unknown as Task), [])
  assert.deepEqual(keysOf(task({ id: 'p', remindAt: AT('2026-10-14'), alarm: true })), [alarmKey('p', AT('2026-10-14'))])
})

test('crit. 3.11c: made a card ahead and deleted — also after moving it — its virtual key no longer resolves nor stands', () => {
  const { b, s } = daily()
  const made = ok(materializeOne(b, s.id, '2026-10-17', ctx()))
  for (const gone of [ok(removeTask(made.board, made.task.id)).board, ok(removeTask(ok(rescheduleTask(made.board, made.task.id, { due: '2026-10-19' }, ctx())).board, made.task.id)).board]) {
    assert.equal(resolveAlarm(gone, virtualOf(s, '2026-10-17')), undefined)
    assert.equal(standsStill(gone, virtualOf(s, '2026-10-17')), false)
  }
})

test('resolveAlarm of a virtual key: a live card, an archived card, a virtual day, no series, a day dealt with', () => {
  const { b, s, today } = daily()
  const live = resolveAlarm(b, seriesKey(s.id, '2026-10-14', AT('2026-10-14')))
  assert.ok(live !== undefined && 'card' in live && live.card.id === today.id && !live.archived)
  const archived = { ...b, tasks: [], cycles: [{ id: '2026-W42', closedAt: 'x', done: [{ ...today, status: 'done' as const }], canceled: [], carried: [] }] }
  const old = resolveAlarm(archived, seriesKey(s.id, '2026-10-14', AT('2026-10-14')))
  assert.ok(old !== undefined && 'card' in old && old.archived)
  assert.deepEqual(resolveAlarm(b, virtualOf(s, '2026-10-20')), { virtual: { series: s, date: '2026-10-20' }, at: AT('2026-10-20') })
  assert.equal(resolveAlarm(b, seriesKey('ghost', '2026-10-20', AT('2026-10-20'))), undefined)
  // The 14th lost its card (≤ through, no card): dealt with.
  assert.equal(resolveAlarm({ ...b, tasks: [] }, seriesKey(s.id, '2026-10-14', AT('2026-10-14'))), undefined)
  for (const bad of [`${s.id}/@${AT('2026-10-20')}`, `/2026-10-20@${AT('2026-10-20')}`]) assert.equal(resolveAlarm(b, bad), undefined, bad)
})

test('standsStill of a virtual: false once the series stops, loses its alarm or changes its hour — the clock never asked', () => {
  const { b, s } = daily()
  const key = virtualOf(s, '2026-10-20')
  assert.equal(standsStill(b, key), true)
  assert.equal(standsStill(ok(stopSeries(b, s.id, ctx())).board, key), false)
  assert.equal(standsStill(ok(patchSeries(b, s.id, { alarm: false }, ctx())).board, key), false)
  assert.equal(standsStill(ok(patchSeries(b, s.id, { remindTime: '09:00' }, ctx())).board, key), false)
})

test('crit. 3.18b: fingerprint changes when an entry keeps its key and its title but changes its taskId', () => {
  const a = { key: 'k', taskId: 's1', title: 'Pills', at: AT('2026-10-15') }
  assert.notEqual(fingerprint([a]), fingerprint([{ ...a, taskId: 'card' }]))
  assert.equal(fingerprint([a]), fingerprint([{ ...a }]))
})

test('crit. 3.19: making a card with an alarm repeat does not change its key', () => {
  const card = task({ id: 'c', status: 'todo', cycle: '2026-W42', due: '2026-10-15', remindAt: AT('2026-10-15'), alarm: true })
  const made = ok(repeatTask(board([card]), 'c', { repeat: { every: 'day', interval: 1 } }, ctx()))
  assert.equal(keyOf(made.task), keyOf(card))
})

test('O10: a virtual key with a date that is not one (2030-02-30) resolves to nothing — never a card for it', () => {
  const { b, s } = daily()
  // `Date.parse` would roll the 31st of November over to 1 December, ahead of the series.
  const forged = seriesKey(s.id, '2026-11-31', '2026-12-01T08:00:00+11:00')
  assert.equal(resolveAlarm(b, forged), undefined)
  assert.equal(standsStill(b, forged), false)
  assert.equal(resolveAlarm(b, seriesKey(s.id, '2026-10-2', AT('2026-10-02'))), undefined)
})
