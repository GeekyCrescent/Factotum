/**
 * Repeating cards (spec 2026-11-28-calendario, design D4). PURE, as `ops.ts`: every op takes the board and
 * gives a new one, and borrows `fail`, `place`, `endOf` and `withTask` from there instead of copying them.
 *
 * THE RULE: of a series only today's occurrence (the latest pattern day that has come) and, if it was
 * left undone, the latest overdue one are cards. The future ones are virtual (`occurrence-index.ts`);
 * the past ones nobody did are lost. So a daily left for three days is one overdue card, not three.
 *
 * - `repeatTask` makes a card the first occurrence of a new series, and generates today in the same
 *   write. It never touches the card's reminder: its alarm keeps its key (crit. 3.19).
 * - `patchSeries` changes what is to come and makes or touches NO card (crit. 3.9). Today's, if the new
 *   pattern has one, comes with the next tick — unless the tick already dealt with today under the old
 *   pattern (`through` is today): then the next card is the new pattern's next day. Lowering `through`
 *   instead would bring back a card of today the owner deleted.
 * - `stopSeries` ends it today. `materializeOne` makes one future date a card and notes it in `ahead`,
 *   without moving `through`.
 * - `generate` is the daily pass: create today's (unless it already had a card, or was made ahead),
 *   then lose the overdue ones but the latest — only those still in Todo or Backlog and not snoozed.
 *
 * NO DAY BEHIND IS EVER MADE (review of phase 3): a series made, or given a new pattern, has its
 * `through` at yesterday at least, so the generation can only make today's or later. Otherwise a day
 * that already passed would be made, become the latest overdue, and lose the owner's real card.
 */

import { localDate, plusDays } from '../cycle.ts'
import { latestOnOrBefore } from '../series.ts'
import { MAX_AHEAD, MAX_SERIES } from '../shape.ts'
import type { Board, RepeatInput, Result, Series, SeriesPatch, SeriesTemplate, Task } from '../types.ts'
import { localTime, zonedInstant } from '../zone.ts'
import { applyAlarm, settleAlarm } from './alarm-rules.ts'
import { findOccurrence, hasCard, isVirtual, occurrenceIndex } from './occurrence-index.ts'
import { endOf, fail, place, withTask, type Changed, type OpContext } from './ops.ts'

export interface SeriesChanged {
  readonly board: Board
  readonly series: Series
}

export interface Generated {
  readonly board: Board
  /** The ids of the cards made, and of the ones lost: what the tick logs (never a title, crit. 5.3). */
  readonly created: readonly string[]
  readonly lost: readonly string[]
}

const LOSABLE: readonly Task['status'][] = ['todo', 'backlog']
const OPEN: readonly Task['status'][] = ['backlog', 'todo', 'in_progress', 'blocked']

const notFound = <T>(id: string): Result<T> => fail({ code: 'not-found', reason: `there is no series ${id}` })

function templateOf(card: Task): SeriesTemplate {
  return {
    title: card.title,
    notes: card.notes,
    area: card.area,
    project: card.project,
    priority: card.priority,
    labels: card.labels,
    estimate: card.estimate,
    subtasks: card.subtasks.map((s) => s.text),
  }
}

function seriesIn(board: Board, id: string): Series | undefined {
  return board.series?.find((s) => s.id === id)
}

function withSeries(board: Board, next: Series): Board {
  return { ...board, series: (board.series ?? []).map((s) => (s.id === next.id ? next : s)) }
}

/** The series with its `alarm` as the rule wants it: `true` only with a time, the key ABSENT otherwise. */
function withAlarm(s: Series, alarm: boolean): Series {
  if (alarm && s.remindTime !== null) return { ...s, alarm: true }
  const { alarm: _gone, ...rest } = s
  return rest
}

/** `through` never behind yesterday: the days before today are dealt with, never made now. */
function notBehind(through: string, today: string): string {
  const yesterday = plusDays(today, -1)
  return through > yesterday ? through : yesterday
}

/** The series with `ahead` as given, the key ABSENT when there is none (never `[]`). */
function withAhead(s: Series, ahead: readonly string[]): Series {
  const { ahead: _old, ...rest } = s
  return ahead.length === 0 ? rest : { ...rest, ahead }
}

function pendingReminder(card: Task): boolean {
  return card.remindAt !== null && card.remindedAt === null && !card.reminderMissed
}

/** A new card for (series, date): the template, in Todo of the open cycle, at its end. Never in place. */
function newOccurrence(s: Series, date: string, board: Board, ctx: OpContext): { readonly board: Board; readonly card: Task } {
  const at = ctx.now.toISOString()
  const remindAt = s.remindTime === null ? null : (zonedInstant(date, s.remindTime, ctx.timeZone) ?? null)
  const blank: Task = {
    id: ctx.newId(),
    ...s.template,
    subtasks: s.template.subtasks.map((text) => ({ id: ctx.newId(), text, done: false })),
    status: 'todo',
    order: '',
    cycle: board.openCycle,
    due: date,
    remindAt,
    remindedAt: null,
    reminderMissed: false,
    source: { kind: 'owner' },
    sessions: [],
    createdAt: at,
    updatedAt: at,
    completedAt: null,
    occurrence: { series: s.id, date },
  }
  // The alarm through the same rule as any card: a series with an alarm and no reminder gives none.
  const marked = applyAlarm(blank, s.alarm === true ? true : undefined)
  const card = marked.ok ? marked.value : settleAlarm(blank)
  const tasks = place(board.tasks, card, endOf(board.tasks, 'todo', card.id))
  return { board: { ...board, tasks }, card }
}

export function repeatTask(board: Board, cardId: string, input: RepeatInput, ctx: OpContext): Result<{ readonly board: Board; readonly series: Series; readonly task: Task }> {
  const card = board.tasks.find((t) => t.id === cardId)
  if (card === undefined) return fail({ code: 'not-found', reason: `there is no card ${cardId} on the board` })
  if (!OPEN.includes(card.status)) return fail({ code: 'conflict', reason: `a card in ${card.status} cannot repeat` })
  if (card.occurrence !== undefined) return fail({ code: 'conflict', reason: 'the card already repeats; edit its series' })
  if ((board.series?.length ?? 0) >= MAX_SERIES) return fail({ code: 'conflict', reason: `there are already ${MAX_SERIES} series` })
  const today = localDate(ctx.now, ctx.timeZone)
  const start = card.due ?? today
  const until = input.until ?? null
  if (until !== null && until < start) return fail({ code: 'invalid', field: 'until', reason: 'ends before the card’s day' })
  const reminderDay = card.remindAt === null ? undefined : localDate(new Date(card.remindAt), ctx.timeZone)
  const deduced = card.remindAt !== null && reminderDay === card.due ? localTime(card.remindAt, ctx.timeZone) : null
  const remindTime = input.remindTime !== undefined ? input.remindTime : deduced
  // The card's alarm is carried only with a time to give the series; asked for with none, it is a 400.
  const alarm = input.alarm ?? (card.alarm === true && remindTime !== null)
  if (alarm && remindTime === null) return fail({ code: 'invalid', field: 'alarm', reason: 'an alarm needs a reminder' })
  // A reminder after the card's day would ring as the card's AND as that day's occurrence (crit. 3.3).
  if (remindTime !== null && pendingReminder(card) && reminderDay !== undefined && reminderDay > start) {
    return fail({ code: 'conflict', reason: 'the reminder rings after the card’s day; move the card to that day first' })
  }
  const at = ctx.now.toISOString()
  const series = withAlarm(
    { id: ctx.newId(), template: templateOf(card), repeat: input.repeat, start, since: start, until, remindTime, through: notBehind(start, today), createdAt: at, updatedAt: at },
    alarm,
  )
  const first: Task = { ...card, due: start, occurrence: { series: series.id, date: start }, updatedAt: at }
  const made: Board = { ...board, tasks: board.tasks.map((t) => (t.id === cardId ? first : t)), series: [...(board.series ?? []), series] }
  // Today's, if the card's day is already behind: in the same write, not a minute later — and only of
  // this series: another series' losses are the tick's to make, and to log.
  const generated = generate(made, ctx, series.id)?.board ?? made
  return { ok: true, value: { board: generated, series: seriesIn(generated, series.id) ?? series, task: first } }
}

function sameRepeat(a: Series['repeat'], b: Series['repeat']): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

export function patchSeries(board: Board, seriesId: string, input: SeriesPatch, ctx: OpContext): Result<SeriesChanged> {
  const s = seriesIn(board, seriesId)
  if (s === undefined) return notFound(seriesId)
  let template = s.template
  if (input.templateFrom !== undefined) {
    const found = board.tasks.find((t) => t.id === input.templateFrom) ?? board.cycles.flatMap((c) => [...c.done, ...c.canceled]).find((t) => t.id === input.templateFrom)
    if (found?.occurrence?.series !== seriesId) return fail({ code: 'invalid', field: 'templateFrom', reason: 'is not an occurrence of this series' })
    template = templateOf(found)
  }
  const today = localDate(ctx.now, ctx.timeZone)
  const repeat = input.repeat ?? s.repeat
  const changed = !sameRepeat(repeat, s.repeat)
  const until = input.until !== undefined ? input.until : s.until
  if (until !== null && until < s.start) return fail({ code: 'invalid', field: 'until', reason: 'ends before the series starts' })
  const remindTime = input.remindTime !== undefined ? input.remindTime : s.remindTime
  const alarm = input.alarm ?? s.alarm === true
  if (input.alarm === true && remindTime === null) return fail({ code: 'invalid', field: 'alarm', reason: 'an alarm needs a reminder' })
  const through = changed ? notBehind(s.through, today) : s.through
  // Every day made ahead is kept while it is ahead, on the new pattern or not: it is the only trace that
  // the day was dealt with, and a card made and deleted must not come back if the old pattern does.
  const ahead = (s.ahead ?? []).filter((d) => d > through)
  const next = withAlarm(
    withAhead({ ...s, template, repeat, since: changed ? today : s.since, until, remindTime, through, updatedAt: ctx.now.toISOString() }, ahead),
    alarm,
  )
  return { ok: true, value: { board: withSeries(board, next), series: next } }
}

export function stopSeries(board: Board, seriesId: string, ctx: OpContext): Result<SeriesChanged> {
  const s = seriesIn(board, seriesId)
  if (s === undefined) return notFound(seriesId)
  const today = localDate(ctx.now, ctx.timeZone)
  // Already ended by today: nothing to write.
  if (s.until !== null && s.until <= today) return { ok: true, value: { board, series: s } }
  const next = { ...s, until: today, updatedAt: ctx.now.toISOString() }
  return { ok: true, value: { board: withSeries(board, next), series: next } }
}

export function materializeOne(board: Board, seriesId: string, date: string, ctx: OpContext): Result<Changed> {
  const s = seriesIn(board, seriesId)
  if (s === undefined) return notFound(seriesId)
  const found = findOccurrence(board, seriesId, date)
  if (found !== undefined) return { ok: true, value: { board, task: found.card } }
  const today = localDate(ctx.now, ctx.timeZone)
  if (date < today || date > plusDays(today, MAX_AHEAD) || !isVirtual(s, occurrenceIndex(board), date)) {
    return fail({ code: 'invalid', field: 'date', reason: 'is not a coming day of this series that is still to make' })
  }
  if ((s.ahead?.length ?? 0) >= MAX_AHEAD) return fail({ code: 'conflict', reason: `${MAX_AHEAD} days of this series are made ahead already` })
  const made = newOccurrence(s, date, board, ctx)
  const ahead = [...(s.ahead ?? []), date].sort()
  return { ok: true, value: withTask(withSeries(made.board, { ...s, ahead }), made.board.tasks, made.card.id) }
}

/** One series' step 1: today's card and the new `through`. `undefined` when there is nothing to do. */
function advance(s: Series, board: Board, index: ReadonlySet<string>, today: string, ctx: OpContext): { readonly board: Board; readonly created?: string } | undefined {
  const day = latestOnOrBefore(s, today)
  if (day === undefined || day <= s.through) return undefined
  const madeAhead = s.ahead?.includes(day) ?? false
  const made = hasCard(index, s.id, day) || madeAhead ? undefined : newOccurrence(s, day, board, ctx)
  const next = withAhead({ ...s, through: day }, (s.ahead ?? []).filter((d) => d > day))
  const after = withSeries(made?.board ?? board, next)
  return made === undefined ? { board: after } : { board: after, created: made.card.id }
}

/** One series' step 2: of its overdue cards, the latest stays; the rest in Todo or Backlog, not snoozed, go. */
function lostOf(board: Board, seriesId: string, today: string): readonly string[] {
  const overdue = board.tasks
    .filter((t) => t.occurrence?.series === seriesId && OPEN.includes(t.status) && t.due !== null && t.due < today)
    .filter((t) => t.snoozedUntil === undefined || t.snoozedUntil <= today)
    .sort((a, b) => ((a.occurrence?.date ?? '') < (b.occurrence?.date ?? '') ? 1 : -1))
  return overdue.slice(1).filter((t) => LOSABLE.includes(t.status)).map((t) => t.id)
}

/** `only`: one series alone (`repeatTask`); without it, every series (the tick). */
export function generate(board: Board, ctx: OpContext, only?: string): Generated | undefined {
  const series = (board.series ?? []).filter((s) => only === undefined || s.id === only)
  if (series.length === 0) return undefined
  const today = localDate(ctx.now, ctx.timeZone)
  const index = occurrenceIndex(board)
  let next = board
  const created: string[] = []
  const lost: string[] = []
  for (const s of series) {
    const stepped = advance(s, next, index, today, ctx)
    if (stepped !== undefined) {
      next = stepped.board
      if (stepped.created !== undefined) created.push(stepped.created)
    }
    const gone = lostOf(next, s.id, today)
    if (gone.length > 0) {
      next = { ...next, tasks: next.tasks.filter((t) => !gone.includes(t.id)) }
      lost.push(...gone)
    }
  }
  return next === board ? undefined : { board: next, created, lost }
}
