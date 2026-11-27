import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Task } from '../types.ts'
import { placedIn, popUndo, pushUndo, sendUndo, UNDO_DEPTH, undoOf, undoWhenDone, withoutUndo, type Stacked, type Undo } from './undo-model.ts'

function card(id: string, over: Partial<Task> = {}): Task {
  return {
    id, title: id, notes: '', status: 'todo', order: 'V', cycle: '2026-W48', area: null, project: null, priority: 0,
    labels: [], estimate: null, due: null, remindAt: null, remindedAt: null, reminderMissed: false, subtasks: [],
    source: { kind: 'owner' }, sessions: [], createdAt: 'a', updatedAt: 'a', completedAt: null, ...over,
  }
}

// --- undoOf: the card's place and its reminder (crit. 2.5) ------------------------------------

test('undoOf: back in front of the card that followed it in its column (crit. 2.5)', () => {
  const undo = undoOf(card('b', { status: 'in_progress' }), ['a', 'b', 'c'])
  assert.deepEqual(undo, { id: 'b', move: { status: 'in_progress', before: 'c' } })
})

test('undoOf: the last of its column goes back after the one before it (crit. 2.5)', () => {
  assert.deepEqual(undoOf(card('c'), ['a', 'b', 'c']).move, { status: 'todo', after: 'b' })
})

test('undoOf: the first of its column goes back in front of the second (crit. 2.5)', () => {
  assert.deepEqual(undoOf(card('a', { status: 'blocked' }), ['a', 'b']).move, { status: 'blocked', before: 'b' })
})

test('undoOf: alone in its column, or not found in it, it goes back to the end of the column', () => {
  assert.deepEqual(undoOf(card('a', { status: 'backlog' }), ['a']).move, { status: 'backlog' })
  assert.deepEqual(undoOf(card('z'), ['a', 'b']).move, { status: 'todo' })
  assert.deepEqual(undoOf(card('z'), []).move, { status: 'todo' })
})

test('undoOf: a reminder not yet sent is put back, since Done takes it away (crit. 2.5)', () => {
  const undo = undoOf(card('a', { remindAt: '2026-11-28T09:00:00.000Z', remindedAt: null }), ['a'])
  assert.deepEqual(undo.patch, { remindAt: '2026-11-28T09:00:00.000Z' })
})

test('undoOf: no patch for no reminder, or one already sent (it stays as it was)', () => {
  assert.equal('patch' in undoOf(card('a'), ['a']), false)
  const sent = card('a', { remindAt: '2026-11-27T09:00:00.000Z', remindedAt: '2026-11-27T09:00:01.000Z' })
  assert.equal('patch' in undoOf(sent, ['a']), false)
})

// --- the stack: the last ten, and a pop that is synchronous ----------------------------------

const undo = (id: string): Undo => ({ id, move: { status: 'todo' } })

test('pushUndo: keeps the last ten, the newest last, and never changes the stack it gets (crit. 2.5)', () => {
  assert.equal(UNDO_DEPTH, 10)
  let stack: readonly Stacked[] = []
  for (let i = 0; i < 12; i += 1) {
    const was = stack
    stack = pushUndo(stack, undo(`c${i}`), i)
    assert.notEqual(stack, was)
    assert.equal(was.length, Math.min(i, UNDO_DEPTH))
  }
  assert.equal(stack.length, UNDO_DEPTH)
  assert.deepEqual(stack.map((s) => s.undo.id), ['c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c11'])
})

test('popUndo: the newest comes off, so two undos in a row undo two different steps (crit. 2.5)', () => {
  const stack = pushUndo(pushUndo([], undo('a'), 1), undo('b'), 2)
  const first = popUndo(stack)
  assert.equal(first.top?.undo.id, 'b')
  const second = popUndo(first.rest)
  assert.equal(second.top?.undo.id, 'a')
  assert.deepEqual(popUndo(second.rest), { top: undefined, rest: [] })
  assert.equal(stack.length, 2)
})

test('withoutUndo: a Complete that failed leaves the stack, by its number, and nothing else does', () => {
  const stack = pushUndo(pushUndo([], undo('a'), 1), undo('b'), 2)
  assert.deepEqual(withoutUndo(stack, 1).map((s) => s.undo.id), ['b'])
  assert.equal(withoutUndo(stack, 9).length, 2)
})

// --- sendUndo: the two requests, in order (crit. 2.5) ----------------------------------------

function recorder(fails: ReadonlySet<string> = new Set()) {
  const sent: { readonly path: string; readonly body: unknown }[] = []
  const send = async (path: string, body: unknown): Promise<{ readonly ok: boolean }> => {
    sent.push({ path, body })
    return { ok: !fails.has(path) }
  }
  return { sent, send }
}

test('sendUndo: the move, then the reminder, in that order (crit. 2.5)', async () => {
  const { sent, send } = recorder()
  const ok = await sendUndo({ id: 'a/b', move: { status: 'todo', before: 'c' }, patch: { remindAt: 'R' } }, send)
  assert.equal(ok, true)
  assert.deepEqual(sent, [
    { path: 'tasks/a%2Fb/move', body: { status: 'todo', before: 'c' } },
    { path: 'tasks/a%2Fb', body: { remindAt: 'R' } },
  ])
})

test('sendUndo: with no reminder, only the move', async () => {
  const { sent, send } = recorder()
  assert.equal(await sendUndo({ id: 'a', move: { status: 'blocked' } }, send), true)
  assert.deepEqual(sent, [{ path: 'tasks/a/move', body: { status: 'blocked' } }])
})

test('sendUndo: a move that fails sends no patch (crit. 2.5)', async () => {
  const { sent, send } = recorder(new Set(['tasks/a/move']))
  assert.equal(await sendUndo({ id: 'a', move: { status: 'todo' }, patch: { remindAt: 'R' } }, send), false)
  assert.deepEqual(sent.map((s) => s.path), ['tasks/a/move'])
})

test('sendUndo: a patch that fails is a failed undo', async () => {
  const { send } = recorder(new Set(['tasks/a']))
  assert.equal(await sendUndo({ id: 'a', move: { status: 'todo' }, patch: { remindAt: 'R' } }, send), false)
})

// --- placedIn: a neighbour that has gone since (crit. 2.5) -------------------------------------

test('placedIn: a neighbour still in the column keeps the place (crit. 2.5)', () => {
  assert.deepEqual(placedIn({ status: 'todo', before: 'c' }, ['a', 'c']), { status: 'todo', before: 'c' })
  assert.deepEqual(placedIn({ status: 'todo', after: 'a' }, ['a']), { status: 'todo', after: 'a' })
})

test('placedIn: a neighbour no longer in the column sends the card to its end, not a 400 (crit. 2.5)', () => {
  assert.deepEqual(placedIn({ status: 'todo', before: 'c' }, ['a', 'b']), { status: 'todo' })
  assert.deepEqual(placedIn({ status: 'blocked', after: 'a' }, []), { status: 'blocked' })
})

// --- undoWhenDone: only a Complete that went through is undone (crit. 2.5) ---------------------

test('undoWhenDone: once the Complete went, the move goes with the column as it is then (crit. 2.5)', async () => {
  const { sent, send } = recorder()
  let read = 0
  const columnOf = (status: string): readonly string[] => {
    read += 1
    assert.equal(status, 'todo')
    return ['a']
  }
  assert.equal(await undoWhenDone(Promise.resolve(true), { id: 'b', move: { status: 'todo', before: 'gone' } }, columnOf, send), true)
  assert.equal(read, 1)
  assert.deepEqual(sent, [{ path: 'tasks/b/move', body: { status: 'todo' } }])
})

test('undoWhenDone: a Complete that failed is not undone: nothing is sent (crit. 2.5)', async () => {
  const { sent, send } = recorder()
  assert.equal(await undoWhenDone(Promise.resolve(false), undo('a'), () => [], send), false)
  assert.deepEqual(sent, [])
})
