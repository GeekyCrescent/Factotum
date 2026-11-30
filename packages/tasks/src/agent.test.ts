import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAgentTools, CREATE_TASK, MAX_TASKS_PER_SESSION } from './agent.ts'
import { acceptTask } from './board/ops.ts'
import { openBoardStore, type BoardStore } from './board/store.ts'
import { alarmsAhead } from './phone/alarms.ts'
import { due } from './reminders.ts'
import { captureLog, counter, NOW, ZONE } from './test-support.ts'
import type { AgentCall, AgentToolImpl, AgentToolResult } from './types.ts'

const SESSION = '01920000-0000-7000-8000-00000000000a'

async function rig(t: { after: (fn: () => Promise<void>) => void }, dir?: string) {
  const folder = dir ?? (await mkdtemp(join(tmpdir(), 'tasks-agent-')))
  if (dir === undefined) t.after(() => rm(folder, { recursive: true, force: true }))
  const log = captureLog()
  const opened = await openBoardStore({ dir: folder, timeZone: ZONE, now: NOW, log })
  if (!opened.ok) throw new Error(opened.reason)
  const store: BoardStore = opened.store
  const newId = counter('a')
  const agent: AgentToolImpl = createAgentTools({ store, opContext: () => ({ now: NOW, timeZone: ZONE, newId }), log })
  return { store, agent, log, dir: folder }
}

const call = (raw: unknown, over: Partial<AgentCall> = {}): AgentCall => ({ sessionId: SESSION, siteId: 'web', toolUseId: 'tu1', name: CREATE_TASK, raw, ...over })

const textOf = (result: AgentToolResult): string => result.content.map((c) => c.text).join('')

test('the tool: create_task, its limits in the schema, and the cap in the description', async (t) => {
  const { agent } = await rig(t)
  const [tool] = agent.tools()
  assert.equal(tool?.name, 'create_task')
  assert.match(tool?.description ?? '', /Triage/)
  assert.match(tool?.description ?? '', /At most 30 per session/)
  // When, not only how: an agent calls a tool whose description names its moment (the description is
  // all it reads before calling).
  assert.match(tool?.description ?? '', /Use it when/)
  assert.match(tool?.description ?? '', /remind me/)
  assert.match(tool?.description ?? '', /no need to ask/i)
  const schema = tool?.inputSchema as { properties: Record<string, { maxLength?: number; maximum?: number }>; required: string[]; additionalProperties: boolean }
  assert.deepEqual(schema.required, ['title'])
  assert.equal(schema.properties.title?.maxLength, 200)
  assert.equal(schema.properties.notes?.maxLength, 4000)
  assert.equal(schema.properties.area?.maxLength, 40)
  assert.equal(schema.properties.priority?.maximum, 4)
  assert.equal(schema.additionalProperties, false)
})

test('crit. 26: a card in triage with origin agent, the session, the project and the board host (null)', async (t) => {
  const { agent, store } = await rig(t)
  const result = await agent.call(call({ title: 'Review the release notes', notes: 'Before Friday', area: 'BWR', due: '2026-10-16', priority: 2 }))
  assert.equal(result.isError, undefined)
  assert.equal(textOf(result), 'Added to the owner\'s Triage as "Review the release notes" (1 of 30).')
  const card = store.current().tasks[0]
  assert.equal(card?.status, 'triage')
  assert.equal(card?.cycle, null)
  assert.deepEqual(card?.source, { kind: 'agent', host: null, sessionId: SESSION, siteId: 'web' })
  assert.deepEqual(card?.project, { host: null, siteId: 'web' })
  assert.equal(card?.area, 'BWR')
  assert.equal(card?.due, '2026-10-16')
  assert.equal(card?.priority, 2)
  assert.equal(card?.notes, 'Before Friday')
  assert.equal(store.current().agentCounts[SESSION], 1)
})

test(`crit. 27: the ${MAX_TASKS_PER_SESSION + 1}th call is an isError that says to stop, and nothing is written`, async (t) => {
  const { agent, store } = await rig(t)
  for (let i = 1; i <= MAX_TASKS_PER_SESSION; i++) assert.equal((await agent.call(call({ title: `task ${i}` }))).isError, undefined)
  const oneTooMany = await agent.call(call({ title: 'one too many' }))
  assert.equal(oneTooMany.isError, true)
  assert.match(textOf(oneTooMany), /30 tasks/)
  assert.match(textOf(oneTooMany), /stop/i)
  assert.match(textOf(oneTooMany), /reply/)
  assert.equal(store.current().tasks.length, MAX_TASKS_PER_SESSION)
  // Another session has its own quota.
  assert.equal((await agent.call(call({ title: 'other' }, { sessionId: '01920000-0000-7000-8000-00000000000b' }))).isError, undefined)
})

test('crit. 27: the count survives a restart — it lives on the board', async (t) => {
  const first = await rig(t)
  for (let i = 1; i <= MAX_TASKS_PER_SESSION; i++) await first.agent.call(call({ title: `task ${i}` }))
  await first.store.idle()
  const again = await rig(t, first.dir)
  const refused = await again.agent.call(call({ title: 'after the restart' }))
  assert.equal(refused.isError, true)
})

test('crit. 28: a bad input is an isError naming the field, and nothing is written', async (t) => {
  const { agent, store } = await rig(t)
  const cases: [unknown, RegExp][] = [
    [{}, /title/],
    [{ title: '' }, /title/],
    [{ title: 'x'.repeat(201) }, /title/],
    [{ title: 'x', due: 'friday' }, /due/],
    [{ title: 'x', priority: 9 }, /priority/],
    [{ title: 'x', area: 'a'.repeat(41) }, /area/],
    [{ title: 'x', status: 'done' }, /status/],
    ['not an object', /object/],
  ]
  for (const [raw, field] of cases) {
    const result = await agent.call(call(raw))
    assert.equal(result.isError, true, JSON.stringify(raw))
    assert.match(textOf(result), field)
  }
  assert.equal(store.current().tasks.length, 0)
  assert.equal(store.current().agentCounts[SESSION], undefined)
})

test('another name is an isError, and a call never throws', async (t) => {
  const { agent } = await rig(t)
  const other = await agent.call(call({ title: 'x' }, { name: 'delete_task' }))
  assert.equal(other.isError, true)
})

test('crit. 41: the log says a card was created, by id and session, never with its title', async (t) => {
  const { agent, log } = await rig(t)
  await agent.call(call({ title: 'SECRET TITLE', notes: 'SECRET NOTES' }))
  assert.equal(log.lines.some((line) => line.includes('SECRET')), false)
  assert.ok(log.lines.some((line) => line.includes('create_task') && line.includes(SESSION)))
})

test('a project id the board could not store is refused before writing: the next start must still open it', async (t) => {
  const { agent, store } = await rig(t)
  const result = await agent.call(call({ title: 'x' }, { siteId: 'a'.repeat(65) }))
  assert.equal(result.isError, true)
  assert.equal(store.current().tasks.length, 0)
})

// --- a reminder and an alarm from an agent: in Triage, and silent until the owner accepts ------------

const AT = '2026-10-14T18:00:00+11:00'

test('the tool offers remindAt and alarm, and the description keeps the alarm for when the owner asks', async (t) => {
  const { agent } = await rig(t)
  const [tool] = agent.tools()
  const schema = tool?.inputSchema as { properties: Record<string, { type?: string; format?: string }> }
  assert.equal(schema.properties.remindAt?.format, 'date-time')
  assert.equal(schema.properties.alarm?.type, 'boolean')
  assert.match(tool?.description ?? '', /remindAt/)
  assert.match(tool?.description ?? '', /explicitly/)
  assert.match(tool?.description ?? '', /accept/)
})

test('with remindAt and alarm, the card lands in Triage with both, and Triage does not ring', async (t) => {
  const { agent, store } = await rig(t)
  const result = await agent.call(call({ title: 'Call the bank', remindAt: AT, alarm: true }))
  assert.equal(result.isError, undefined)
  const card = store.current().tasks[0]
  assert.equal(card?.status, 'triage')
  assert.equal(card?.remindAt, AT)
  assert.equal(card?.alarm, true)
  assert.deepEqual(alarmsAhead(store.current(), NOW), [])
})

test('a reminder without an alarm carries no alarm key at all', async (t) => {
  const { agent, store } = await rig(t)
  assert.equal((await agent.call(call({ title: 'Pay rent', remindAt: AT }))).isError, undefined)
  const card = store.current().tasks[0]
  assert.equal(card?.remindAt, AT)
  assert.equal(card !== undefined && 'alarm' in card, false)
})

test('alarm without remindAt, or a remindAt without its offset, is an isError and writes nothing', async (t) => {
  const { agent, store } = await rig(t)
  const noReminder = await agent.call(call({ title: 'x', alarm: true }))
  assert.equal(noReminder.isError, true)
  assert.match(textOf(noReminder), /alarm.*needs a reminder/)
  const noOffset = await agent.call(call({ title: 'x', remindAt: '2026-10-14T18:00:00' }))
  assert.equal(noOffset.isError, true)
  assert.match(textOf(noOffset), /remindAt/)
  assert.equal(store.current().tasks.length, 0)
  assert.equal(store.current().agentCounts[SESSION], undefined)
})

test('once the owner accepts the card, its alarm is ahead', async (t) => {
  const { agent, store } = await rig(t)
  await agent.call(call({ title: 'Call the bank', remindAt: AT, alarm: true }))
  const id = store.current().tasks[0]?.id ?? ''
  const accepted = await store.change((board) => acceptTask(board, id, 'todo', { now: NOW, timeZone: ZONE, newId: counter('b') }))
  assert.equal(accepted.ok, true)
  const ahead = alarmsAhead(store.current(), NOW)
  assert.deepEqual(ahead.map((alarm) => [alarm.taskId, alarm.at]), [[id, AT]])
})

test('an alarm still in Triage at its hour goes as the ordinary push: it was never on the phone', async (t) => {
  const { agent, store } = await rig(t)
  await agent.call(call({ title: 'Call the bank', remindAt: AT, alarm: true }))
  const after = new Date(Date.parse(AT) + 60_000)
  assert.deepEqual(alarmsAhead(store.current(), new Date(Date.parse(AT) - 60_000)), [])
  assert.deepEqual(due(store.current(), after).send.map((card) => card.title), ['Call the bank'])
})

// --- subtasks from an agent: a checklist on the card, none of it done ----------------------------------

test('the tool offers subtasks as a list of strings, capped like the owner\'s', async (t) => {
  const { agent } = await rig(t)
  const [tool] = agent.tools()
  const schema = tool?.inputSchema as { properties: Record<string, { type?: string; maxItems?: number; items?: { type?: string; maxLength?: number } }> }
  assert.equal(schema.properties.subtasks?.type, 'array')
  assert.equal(schema.properties.subtasks?.maxItems, 30)
  assert.equal(schema.properties.subtasks?.items?.type, 'string')
  assert.equal(schema.properties.subtasks?.items?.maxLength, 200)
  assert.match(tool?.description ?? '', /subtasks/)
})

test('with subtasks, the card lands in Triage with each one, in order, trimmed and not done', async (t) => {
  const { agent, store } = await rig(t)
  const result = await agent.call(call({ title: 'Ship the release', subtasks: ['Tag the commit', '  Write the notes  '] }))
  assert.equal(result.isError, undefined)
  const card = store.current().tasks[0]
  assert.deepEqual(card?.subtasks.map((s) => [s.text, s.done]), [['Tag the commit', false], ['Write the notes', false]])
  const ids = card?.subtasks.map((s) => s.id) ?? []
  assert.equal(new Set(ids).size, 2)
  assert.ok(ids.every((id) => id.length > 0))
})

test('without subtasks, the card has an empty checklist', async (t) => {
  const { agent, store } = await rig(t)
  await agent.call(call({ title: 'x' }))
  assert.deepEqual(store.current().tasks[0]?.subtasks, [])
})

test('bad subtasks are an isError naming the field, and nothing is written', async (t) => {
  const { agent, store } = await rig(t)
  const cases: unknown[] = [
    { title: 'x', subtasks: Array.from({ length: 31 }, (_, i) => `step ${i}`) },
    { title: 'x', subtasks: [''] },
    { title: 'x', subtasks: ['   '] },
    { title: 'x', subtasks: ['x'.repeat(201)] },
    { title: 'x', subtasks: [{ text: 'an object', done: true }] },
    { title: 'x', subtasks: 'one string' },
  ]
  for (const raw of cases) {
    const result = await agent.call(call(raw))
    assert.equal(result.isError, true, JSON.stringify(raw).slice(0, 80))
    assert.match(textOf(result), /subtasks/)
  }
  assert.equal(store.current().tasks.length, 0)
  assert.equal(store.current().agentCounts[SESSION], undefined)
})

test('crit. 41: the log never carries the text of a subtask', async (t) => {
  const { agent, log } = await rig(t)
  await agent.call(call({ title: 'x', subtasks: ['SECRET STEP'] }))
  assert.equal(log.lines.some((line) => line.includes('SECRET')), false)
})
