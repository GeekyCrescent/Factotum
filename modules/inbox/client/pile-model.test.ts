import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Digest, DigestEntry, Marks } from '../types.ts'
import {
  accountLabels,
  draftOf,
  changesSince,
  figures,
  indexOf,
  isFiltering,
  isPending,
  isUrgent,
  laterChoices,
  laterDefault,
  markKey,
  NO_FILTER,
  NO_MARKS,
  queueOf,
  tallyOf,
  taskFor,
  withMarks,
  withoutMarks,
} from './pile-model.ts'

let counter = 0
function entry(over: Partial<DigestEntry> = {}): DigestEntry {
  counter += 1
  return {
    key: `a:${counter}`,
    messageId: `<${counter}@x>`,
    account: 'Gmail',
    from: 'Ana <ana@example.com>',
    subject: `s${counter}`,
    date: '2026-11-20T07:00:00.000Z',
    link: undefined,
    category: 'action',
    unsubscribeHeader: false,
    attachments: 0,
    seenLastTime: false,
    ...over,
  }
}

function digest(entries: readonly DigestEntry[], startedAt = '2026-11-24T08:00:00.000Z'): Digest {
  return {
    id: '2026-11-24T0800',
    state: 'ok',
    startedAt,
    endedAt: startedAt,
    window: { since: startedAt, until: startedAt },
    accounts: [],
    entries,
    overflow: 0,
    usage: { batches: 1, failedBatches: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, ms: 0, model: 'haiku' },
  }
}

const NOW = new Date(2026, 10, 24, 10, 0)

function marks(over: Partial<Marks>): Marks {
  return { marks: [], drafts: [], ...over }
}

test('a mail is named by its Message-ID, or by its key when it has none', () => {
  assert.equal(markKey(entry({ messageId: '<m@x>' })), '<m@x>')
  assert.equal(markKey(entry({ key: 'personal:9', messageId: undefined })), 'personal:9')
})

test('the queue: pending to-dos in ranking order; done, sent and later-not-yet are out, later-come-due is back', () => {
  const high = entry({ priority: 'high', subject: 'high' })
  const done = entry({ subject: 'done' })
  const sent = entry({ subject: 'sent' })
  const waiting = entry({ subject: 'waiting' })
  const due = entry({ subject: 'due', priority: 'low' })
  const info = entry({ category: 'info', subject: 'info' })
  const index = indexOf(
    marks({
      marks: [
        { key: markKey(done), state: 'done', at: 'x' },
        { key: markKey(sent), state: 'tasks', at: 'x' },
        { key: markKey(waiting), state: 'later', at: 'x', until: new Date(2026, 10, 25, 9).toISOString() },
        { key: markKey(due), state: 'later', at: 'x', until: new Date(2026, 10, 24, 9).toISOString() },
      ],
    }),
  )
  const queue = queueOf([due, done, info, high, sent, waiting], index, NOW, NO_FILTER)
  assert.deepEqual(queue.map((e) => e.subject), ['high', 'due'])
  assert.equal(isPending(waiting, index, NOW), false)
  assert.deepEqual(tallyOf([due, done, info, high, sent, waiting], index, NOW), { done: 1, later: 1, tasks: 1 })
  assert.equal(isPending(high, NO_MARKS, NOW), true)
})

test('withMarks and withoutMarks return a new index and leave the old one alone; draftOf prefers the edit', () => {
  const todo = entry({ draft: 'model' })
  const marked = withMarks(NO_MARKS, [markKey(todo)], { state: 'done', at: 'x' })
  assert.equal(NO_MARKS.marks.size, 0)
  assert.equal(isPending(todo, marked, NOW), false)
  const cleared = withoutMarks(marked, [markKey(todo)])
  assert.equal(isPending(todo, cleared, NOW), true)
  assert.equal(marked.marks.size, 1)
  assert.equal(draftOf(todo, NO_MARKS), 'model')
  assert.equal(draftOf(todo, indexOf(marks({ drafts: [{ key: markKey(todo), text: 'mine', at: 'x' }] }))), 'mine')
})

test('the filter: by account label and by a piece of the sender, either case', () => {
  const uni = entry({ account: 'University', from: 'Registrar <reg@uni.edu>' })
  const gmail = entry({ account: 'Gmail', from: 'Revolut <no-reply@revolut.com>' })
  assert.deepEqual(queueOf([uni, gmail], NO_MARKS, NOW, { account: 'University', sender: '' }), [uni])
  assert.deepEqual(queueOf([uni, gmail], NO_MARKS, NOW, { account: '', sender: '  REVOLUT ' }), [gmail])
  assert.equal(isFiltering(NO_FILTER), false)
  assert.equal(isFiltering({ account: '', sender: ' ' }), false)
  assert.equal(isFiltering({ account: 'Gmail', sender: '' }), true)
  assert.deepEqual(accountLabels([uni, gmail, entry({ account: 'University' })]), ['University', 'Gmail'])
})

test('urgent: high priority, or due today or before', () => {
  assert.equal(isUrgent(entry({ priority: 'high' }), '2026-11-24'), true)
  assert.equal(isUrgent(entry({ due: '2026-11-24' }), '2026-11-24'), true)
  assert.equal(isUrgent(entry({ due: '2026-11-20' }), '2026-11-24'), true)
  assert.equal(isUrgent(entry({ due: '2026-11-30' }), '2026-11-24'), false)
  assert.equal(isUrgent(entry({}), '2026-11-24'), false)
})

test('changes since the previous check: new, gone, and now urgent, by Message-ID', () => {
  const kept = entry({ messageId: '<kept@x>' })
  const sharpened = entry({ messageId: '<sharp@x>', priority: 'medium' })
  const gone = entry({ messageId: '<gone@x>' })
  const previous = digest([kept, sharpened, gone, entry({ category: 'spam', messageId: '<spam@x>' })], '2026-11-23T08:00:00.000Z')
  const current = digest([kept, { ...sharpened, priority: 'high' }, entry({ messageId: '<new@x>' }), entry({ messageId: '<new2@x>' })])
  assert.deepEqual(changesSince(current, previous), { fresh: 2, gone: 1, nowUrgent: 1 })
})

test('with no previous check, new is what the digest did not see last time', () => {
  const current = digest([entry({ seenLastTime: true }), entry({}), entry({ category: 'info' })])
  assert.deepEqual(changesSince(current, undefined), { fresh: 1, gone: 0, nowUrgent: 0 })
})

test('later: tomorrow 9:00 by default; this evening before 15:00, three hours after; next Monday', () => {
  const morning = new Date(2026, 10, 24, 10, 0) // a Tuesday
  assert.deepEqual(laterDefault(morning).until, new Date(2026, 10, 25, 9, 0))
  const choices = laterChoices(morning)
  assert.deepEqual(choices.map((c) => c.label), ['This evening', 'Tomorrow 9:00', 'Next week'])
  assert.deepEqual(choices[0]?.until, new Date(2026, 10, 24, 18, 0))
  assert.deepEqual(choices[2]?.until, new Date(2026, 10, 30, 9, 0))
  const late = laterChoices(new Date(2026, 10, 24, 16, 30))
  assert.equal(late[0]?.label, 'In 3 hours')
  assert.deepEqual(late[0]?.until, new Date(2026, 10, 24, 19, 30))
  const sunday = laterChoices(new Date(2026, 10, 29, 10, 0))
  assert.deepEqual(sunday[2]?.until, new Date(2026, 10, 30, 9, 0))
  const monday = laterChoices(new Date(2026, 10, 30, 10, 0))
  assert.deepEqual(monday[2]?.until, new Date(2026, 11, 7, 9, 0))
})

test('figures: amounts, dates and times are inked, the words are not', () => {
  const parts = figures('Pay $1,240.50 by 30/11 at 9:30 am, ref 4')
  assert.deepEqual(
    parts.filter((p) => p.figure).map((p) => p.text),
    ['$1,240.50', '30/11', '9:30 am', '4'],
  )
  assert.equal(parts.map((p) => p.text).join(''), 'Pay $1,240.50 by 30/11 at 9:30 am, ref 4')
  assert.deepEqual(figures('no figures here'), [{ text: 'no figures here', figure: false }])
  assert.deepEqual(
    figures('Confirm the A$640 charge for the 21st, or the 3rd').filter((p) => p.figure).map((p) => p.text),
    ['A$640', '21st', '3rd'],
  )
})

test('a to-do becomes a backlog card: its ask, the context in the notes, the due date and the priority', () => {
  const todo = entry({
    ask: 'Send the signed form',
    subject: 'Form',
    why: 'They need it this week',
    link: 'https://mail.google.com/mail/u/0/#all/1',
    due: '2026-11-27',
    priority: 'high',
    from: '"Bea Ruiz" <bea@x.com>',
  })
  const card = taskFor(todo, 'Hi Bea')
  assert.equal(card.title, 'Send the signed form')
  assert.equal(card.status, 'backlog')
  assert.equal(card.priority, 2)
  assert.equal(card.due, '2026-11-27')
  assert.match(card.notes, /^From Bea Ruiz <bea@x\.com> · Gmail\nSubject: Form\nWhy: They need it this week\nGmail: https:/)
  assert.match(card.notes, /Draft:\nHi Bea$/)
  const bare = taskFor(entry({ ask: 'x'.repeat(300), due: 'next week', from: 'b@x.com' }), undefined)
  assert.equal(bare.title.length, 200)
  assert.equal(bare.due, undefined)
  assert.equal(bare.priority, 3)
  assert.match(bare.notes, /^From b@x\.com · Gmail/)
})
