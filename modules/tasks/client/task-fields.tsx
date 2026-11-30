/**
 * The editable fields of the task view (design D4, crit. 1.11): it draws `FIELDS`
 * (`task-fields-model.ts`) and nothing else — no field here is written by hand, so a field of `Draft`
 * is drawn as soon as it has its entry, and cannot have none (`satisfies`).
 *
 * Every field edits the DRAFT (`edit`); the view saves them together. What a control needs beyond the
 * draft — the board's areas, the hosts' projects, today for a late date — comes in `FieldContext`.
 */

import type { BoardView, Task } from '../types.ts'
import type { CaptureProject } from './agent-model.ts'
import { PriorityGlyph } from './glyphs.tsx'
import { ALARM_ON, alarmLineOf, canMarkAlarm } from './alarm-model.ts'
import { isOverdue, lateBy, type Draft } from './model.ts'
import { ProjectField } from './project-field.tsx'
import { Prop } from './prop.tsx'
import { reminderShortcuts } from './reminder-model.ts'
import { FIELDS, fieldsAt, type FieldKey, type Place } from './task-fields-model.ts'

/** One card is open at a time, so one id names its alarm's state line. */
const ALARM_STATE_ID = 't-alarm-state'

export interface FieldContext {
  readonly task: Task
  readonly draft: Draft
  readonly readOnly: boolean
  readonly view: BoardView
  /** `YYYY-MM-DD` in the board's zone: what a due date is late against. */
  readonly today: string
  readonly edit: (key: keyof Draft, value: string) => void
  /** `loading` while the hosts are read. */
  readonly hostProjects: readonly CaptureProject[] | 'loading'
  /** Enter in the title saves, as in any other form. */
  readonly onEnter: () => void
}

/** The fields of one place of the view, in their order. */
export function Fields({ place, ctx }: { readonly place: Place; readonly ctx: FieldContext }) {
  const fields = fieldsAt(place).map((name) => <Field key={name} name={name} ctx={ctx} />)
  return <>{fields}</>
}

const valueOf = (event: Event): string => (event.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value

function Field({ name, ctx }: { readonly name: FieldKey; readonly ctx: FieldContext }) {
  const { draft, readOnly, edit } = ctx
  const spec: (typeof FIELDS)[FieldKey] = FIELDS[name]
  const value = draft[name]
  const set = (event: Event): void => edit(name, valueOf(event))
  const control = spec.control
  switch (control.kind) {
    case 'title':
      return <TitleField value={value} readOnly={readOnly} onChange={(next) => edit(name, next)} onEnter={ctx.onEnter} />
    case 'notes':
      return (
        <label class="t-notes">
          <span>{spec.label}</span>
          <textarea rows={3} value={value} maxLength={4000} placeholder="Add notes" disabled={readOnly} onInput={set} />
        </label>
      )
    case 'text':
      return (
        <Prop label={spec.label}>
          <input
            type="text"
            value={value}
            placeholder={control.placeholder}
            disabled={readOnly}
            onInput={set}
            {...('maxLength' in control ? { maxLength: control.maxLength } : {})}
            {...('suggest' in control ? { list: 't-areas' } : {})}
          />
          {'suggest' in control ? (
            <datalist id="t-areas">
              {ctx.view.areas.map((area) => (
                <option key={area} value={area} />
              ))}
            </datalist>
          ) : null}
        </Prop>
      )
    case 'select':
      return (
        <Prop label={spec.label}>
          {'glyph' in control ? <PriorityGlyph priority={Number(value) as Task['priority']} /> : null}
          <select value={value} disabled={readOnly} onChange={set}>
            {control.options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </Prop>
      )
    case 'date': {
      const late = isOverdue(ctx.task, ctx.today) && ctx.task.due !== null ? lateBy(ctx.task.due, ctx.today) : undefined
      return (
        <Prop label={spec.label} late={late !== undefined}>
          <input type="date" value={value} disabled={readOnly} onInput={set} />
          {late === undefined ? null : <span class="t-late-by">{late}</span>}
        </Prop>
      )
    }
    case 'datetime':
      return <RemindField label={spec.label} value={value} due={draft.due} readOnly={readOnly} onChange={(next) => edit(name, next)} />
    case 'project':
      return <ProjectField label={spec.label} value={value} readOnly={readOnly} view={ctx.view} hostProjects={ctx.hostProjects} onChange={(next) => edit(name, next)} />
    case 'toggle': {
      // Without a reminder, or on a finished card, there is nothing for an alarm to ring at.
      if (!canMarkAlarm(draft.remind, ctx.task.status)) return null
      // The state of the SAVED alarm (crit. 28): none while the switch was just turned on and not yet sent.
      const state = ctx.task.alarm === true && value === ALARM_ON ? ctx.view.alarmStates?.[ctx.task.id] : undefined
      const line = state === undefined ? undefined : alarmLineOf(state)
      return (
        <Prop label={spec.label}>
          <span class="t-alarm">
            <label class="t-toggle">
              <input
                type="checkbox"
                role="switch"
                {...(line === undefined ? {} : { 'aria-describedby': ALARM_STATE_ID })}
                checked={value === ALARM_ON}
                disabled={readOnly}
                onChange={(event) => edit(name, (event.target as HTMLInputElement).checked ? ALARM_ON : '')}
              />
              <span>{control.hint}</span>
            </label>
            {line === undefined ? null : (
              <span id={ALARM_STATE_ID} class="t-alarm-state" data-tone={line.tone}>
                {line.text}
              </span>
            )}
          </span>
        </Prop>
      )
    }
  }
}

function TitleField({
  value,
  readOnly,
  onChange,
  onEnter,
}: {
  readonly value: string
  readonly readOnly: boolean
  readonly onChange: (value: string) => void
  readonly onEnter: () => void
}) {
  return (
    <textarea
      class="t-title-field"
      rows={1}
      value={value}
      maxLength={200}
      aria-label="Title"
      disabled={readOnly}
      // A title is one line: a pasted line break becomes a space, as an <input> would drop it.
      onInput={(event) => onChange(valueOf(event).replace(/\s*\n\s*/g, ' '))}
      onKeyDown={(event) => {
        // Enter saves, as in any other field — but not the Enter that confirms an IME candidate.
        if (event.key === 'Enter' && !event.isComposing) {
          event.preventDefault()
          onEnter()
        }
      }}
    />
  )
}

/** The reminder, and — while it is empty — two hours from the due date, one tap away (S6). */
function RemindField({
  label,
  value,
  due,
  readOnly,
  onChange,
}: {
  readonly label: string
  readonly value: string
  readonly due: string
  readonly readOnly: boolean
  readonly onChange: (value: string) => void
}) {
  const shortcuts = readOnly || value !== '' ? [] : reminderShortcuts(due)
  return (
    <>
      <Prop label={label}>
        <input type="datetime-local" value={value} disabled={readOnly} onInput={(event) => onChange(valueOf(event))} />
      </Prop>
      {shortcuts.length === 0 ? null : (
        // A due date alone never reminds.
        <div class="t-remind-shortcuts">
          {shortcuts.map((shortcut) => (
            <button key={shortcut.value} type="button" class="btn sm quiet" onClick={() => onChange(shortcut.value)}>
              {shortcut.label}
            </button>
          ))}
        </div>
      )}
    </>
  )
}
