import { test } from 'node:test'
import assert from 'node:assert/strict'
import { commandOf, focusesCard, MAX_TITLE_CHARS, neighbourOf, renameOf, step, submitsTitle, type KeyTarget, type Mods } from './keys-model.ts'

const NONE: Mods = { meta: false, ctrl: false, alt: false }
const BOARD: KeyTarget = { tag: 'LI', editable: false, inDialog: false, inCard: true, inWidget: false }
const PAGE: KeyTarget = { tag: 'BODY', editable: false, inDialog: false, inCard: false, inWidget: false }

// --- commandOf: each key (crit. 2.10) ---------------------------------------------------------

test('commandOf: j and k move the selection down and up (crit. 2.10)', () => {
  assert.deepEqual(commandOf('j', NONE, BOARD), { kind: 'select', step: 1 })
  assert.deepEqual(commandOf('k', NONE, BOARD), { kind: 'select', step: -1 })
})

test('commandOf: x completes, e edits, Enter opens, s snoozes, z undoes (crit. 2.10, 2.5)', () => {
  assert.deepEqual(commandOf('x', NONE, BOARD), { kind: 'complete' })
  assert.deepEqual(commandOf('e', NONE, BOARD), { kind: 'edit' })
  assert.deepEqual(commandOf('Enter', NONE, BOARD), { kind: 'open' })
  assert.deepEqual(commandOf('s', NONE, BOARD), { kind: 'snooze' })
  assert.deepEqual(commandOf('z', NONE, BOARD), { kind: 'undo' })
})

test('commandOf: 0–4 set the priority, and 0 takes it away (crit. 2.10)', () => {
  for (const value of [0, 1, 2, 3, 4] as const) {
    assert.deepEqual(commandOf(String(value), NONE, BOARD), { kind: 'priority', value })
  }
  assert.equal(commandOf('5', NONE, BOARD), undefined)
  assert.equal(commandOf('9', NONE, BOARD), undefined)
})

test('commandOf: a letter reads the same with caps lock or shift, as N does', () => {
  assert.deepEqual(commandOf('J', NONE, BOARD), { kind: 'select', step: 1 })
  assert.deepEqual(commandOf('Z', NONE, BOARD), { kind: 'undo' })
})

test('commandOf: any other key, and N (it stays with useCaptureKey), give nothing (crit. 2.10)', () => {
  for (const key of ['n', 'N', 'a', 'Escape', 'ArrowDown', ' ', 'Tab', '']) assert.equal(commandOf(key, NONE, BOARD), undefined)
})

// --- commandOf: where a key is not the board's (crit. 2.10) ----------------------------------

test('commandOf: none with meta, ctrl or alt held (crit. 2.10)', () => {
  for (const mods of [{ ...NONE, meta: true }, { ...NONE, ctrl: true }, { ...NONE, alt: true }]) {
    for (const key of ['j', 'k', 'x', '0', '4', 'e', 'Enter', 's', 'z']) assert.equal(commandOf(key, mods, BOARD), undefined, `${key} ${JSON.stringify(mods)}`)
  }
})

test('commandOf: none inside an input, a textarea or a select (crit. 2.10)', () => {
  for (const tag of ['INPUT', 'TEXTAREA', 'SELECT']) {
    for (const key of ['j', 'x', '1', 'e', 'Enter', 'z']) assert.equal(commandOf(key, NONE, { ...BOARD, tag }), undefined, `${key} in ${tag}`)
  }
})

test('commandOf: none inside a contenteditable (crit. 2.10)', () => {
  assert.equal(commandOf('x', NONE, { ...BOARD, tag: 'DIV', editable: true }), undefined)
  assert.equal(commandOf('j', NONE, { ...BOARD, tag: 'DIV', editable: true }), undefined)
})

test('commandOf: none while a sheet or a dialog is open (crit. 2.10)', () => {
  for (const key of ['j', 'k', 'x', '0', 'e', 'Enter', 's', 'z']) assert.equal(commandOf(key, NONE, { ...BOARD, inDialog: true }), undefined, key)
})

test('commandOf: Enter on a button or a link is the browser\'s click, not a second open', () => {
  assert.equal(commandOf('Enter', NONE, { ...BOARD, tag: 'BUTTON' }), undefined)
  assert.equal(commandOf('Enter', NONE, { ...BOARD, tag: 'A' }), undefined)
  // The letters still work with the focus on a button (the card's own, a column's «+»).
  assert.deepEqual(commandOf('x', NONE, { ...BOARD, tag: 'BUTTON' }), { kind: 'complete' })
})

test('commandOf: Enter opens only with the focus on the page or inside a card (crit. 2.10)', () => {
  assert.deepEqual(commandOf('Enter', NONE, PAGE), { kind: 'open' })
  assert.deepEqual(commandOf('Enter', NONE, BOARD), { kind: 'open' })
  // On a column's heading, a rail, the toolbar: not the selected card's to open.
  assert.equal(commandOf('Enter', NONE, { ...PAGE, tag: 'DIV' }), undefined)
  assert.equal(commandOf('Enter', NONE, { ...PAGE, tag: 'SECTION' }), undefined)
  // The letters still work there.
  assert.deepEqual(commandOf('j', NONE, { ...PAGE, tag: 'DIV' }), { kind: 'select', step: 1 })
})

test('commandOf: none on a menu, a menu item, a role=button, a tab, a summary or a label (crit. 2.10)', () => {
  for (const key of ['j', 'k', 'x', '0', 'e', 'Enter', 's', 'z']) {
    assert.equal(commandOf(key, NONE, { ...PAGE, tag: 'DIV', inWidget: true }), undefined, key)
    assert.equal(commandOf(key, NONE, { ...BOARD, inWidget: true }), undefined, key)
  }
})

// --- submitsTitle: Enter in the field, but not while an IME composes (crit. 2.11) --------------

test('submitsTitle: Enter sends the title (crit. 2.11)', () => {
  assert.equal(submitsTitle('Enter', false, 13), true)
})

test('submitsTitle: an Enter that ends an IME composition sends nothing (crit. 2.11)', () => {
  assert.equal(submitsTitle('Enter', true, 13), false)
  assert.equal(submitsTitle('Enter', false, 229), false)
  assert.equal(submitsTitle('Process', false, 229), false)
})

test('submitsTitle: any other key sends nothing', () => {
  assert.equal(submitsTitle('a', false, 65), false)
  assert.equal(submitsTitle('Escape', false, 27), false)
})

// --- focusesCard: when the selected card takes the focus (crit. 2.10, 2.11) -------------------

test('focusesCard: a card that becomes selected takes the focus (crit. 2.10)', () => {
  assert.equal(focusesCard({ selected: true, editing: false, wasEditing: false, focusFree: false }), true)
})

test('focusesCard: not while it is edited, nor when it is not selected', () => {
  assert.equal(focusesCard({ selected: true, editing: true, wasEditing: false, focusFree: true }), false)
  assert.equal(focusesCard({ selected: false, editing: false, wasEditing: true, focusFree: true }), false)
})

test('focusesCard: back from an edit, only if the focus is free (on the page or in the card) (crit. 2.11)', () => {
  assert.equal(focusesCard({ selected: true, editing: false, wasEditing: true, focusFree: true }), true)
  // The edit ended because the owner pressed another control: the focus stays there.
  assert.equal(focusesCard({ selected: true, editing: false, wasEditing: true, focusFree: false }), false)
})

// --- step: the selection in the order (crit. 2.10) ---------------------------------------------

const ORDER = ['a', 'b', 'c']

test('step: one card on, or one back (crit. 2.10)', () => {
  assert.equal(step(ORDER, 'a', 1), 'b')
  assert.equal(step(ORDER, 'c', -1), 'b')
})

test('step: at the ends it stays, it does not wrap around (crit. 2.10)', () => {
  assert.equal(step(ORDER, 'c', 1), 'c')
  assert.equal(step(ORDER, 'a', -1), 'a')
})

test('step: with nothing selected, j takes the first card and k the last', () => {
  assert.equal(step(ORDER, undefined, 1), 'a')
  assert.equal(step(ORDER, undefined, -1), 'c')
})

test('step: a selection no longer shown (completed, filtered out) starts again from the end', () => {
  assert.equal(step(ORDER, 'gone', 1), 'a')
  assert.equal(step(ORDER, 'gone', -1), 'c')
})

test('step: an empty board selects nothing', () => {
  assert.equal(step([], undefined, 1), undefined)
  assert.equal(step([], 'a', -1), undefined)
})

// --- neighbourOf: where the selection goes when its card leaves (x) ---------------------------

test('neighbourOf: the next card, or the one before when it was the last', () => {
  assert.equal(neighbourOf(ORDER, 'a'), 'b')
  assert.equal(neighbourOf(ORDER, 'b'), 'c')
  assert.equal(neighbourOf(ORDER, 'c'), 'b')
})

test('neighbourOf: alone, or not in the order, there is none', () => {
  assert.equal(neighbourOf(['a'], 'a'), undefined)
  assert.equal(neighbourOf(ORDER, 'gone'), undefined)
})

// --- renameOf: the title edited in place (crit. 2.11) -----------------------------------------

test('renameOf: the trimmed title goes (crit. 2.11)', () => {
  assert.equal(renameOf('  Call the bank  ', 'Call'), 'Call the bank')
})

test('renameOf: empty, or only spaces, sends nothing (crit. 2.11)', () => {
  assert.equal(renameOf('', 'Call'), undefined)
  assert.equal(renameOf('   \t ', 'Call'), undefined)
})

test('renameOf: the same title, once trimmed, sends nothing (crit. 2.11)', () => {
  assert.equal(renameOf('Call', 'Call'), undefined)
  assert.equal(renameOf('  Call ', 'Call'), undefined)
})

test('renameOf: never past 200 characters, the limit of shape.ts (crit. 2.11)', () => {
  assert.equal(MAX_TITLE_CHARS, 200)
  const sent = renameOf('x'.repeat(250), 'Call')
  assert.equal(sent?.length, MAX_TITLE_CHARS)
})
