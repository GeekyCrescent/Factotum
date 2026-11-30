/**
 * The fields of the task view (design D4, crit. 1.11), PURE so `node --test` reaches them.
 *
 * `FIELDS` is `satisfies Record<keyof Draft, FieldSpec>`: a field of `Draft` with no entry here does not
 * compile, and `task-fields.tsx` draws only this list — no field of the sheet can be lost on the way to
 * the view. Each entry says its label, its control, where it goes (`place`) and its order there.
 */

import { ESTIMATES, PRIORITIES, type Draft } from './model.ts'

/** The big title on top; the rows of properties; the notes, after the subtasks. */
export const PLACES = ['head', 'props', 'body'] as const
export type Place = (typeof PLACES)[number]

export interface Option {
  readonly value: string
  readonly label: string
}

export type Control =
  | { readonly kind: 'title' }
  | { readonly kind: 'notes' }
  | { readonly kind: 'text'; readonly placeholder: string; readonly maxLength?: number; readonly suggest?: 'areas' }
  | { readonly kind: 'select'; readonly options: readonly Option[]; readonly glyph?: 'priority' }
  /** A date, with how late it is when the card is overdue. */
  | { readonly kind: 'date' }
  /** The reminder: from the due date, two hours one tap away (S6). */
  | { readonly kind: 'datetime' }
  /** A select of the hosts' projects, or a name and a host by hand when none answered. */
  | { readonly kind: 'project' }
  /** On or off, with what it means beside it. The alarm (spec 2026-11-28-alarmas, D9). */
  | { readonly kind: 'toggle'; readonly hint: string }

export interface FieldSpec {
  readonly label: string
  readonly control: Control
  readonly place: Place
  /** Its position within its place. */
  readonly order: number
}

const estimateLabel = (e: (typeof ESTIMATES)[number]): string => (e === null ? 'None' : e === 1 ? '1 point' : `${e} points`)

export const FIELDS = {
  title: { label: 'Title', control: { kind: 'title' }, place: 'head', order: 0 },
  notes: { label: 'Notes', control: { kind: 'notes' }, place: 'body', order: 0 },
  area: { label: 'Area', control: { kind: 'text', placeholder: 'None', maxLength: 40, suggest: 'areas' }, place: 'props', order: 4 },
  project: { label: 'Project', control: { kind: 'project' }, place: 'props', order: 6 },
  priority: {
    label: 'Priority',
    control: { kind: 'select', glyph: 'priority', options: PRIORITIES.map((p) => ({ value: String(p.value), label: p.label })) },
    place: 'props',
    order: 0,
  },
  labels: { label: 'Labels', control: { kind: 'text', placeholder: 'uni, writing' }, place: 'props', order: 5 },
  estimate: {
    label: 'Estimate',
    control: { kind: 'select', options: ESTIMATES.map((e) => ({ value: e === null ? '' : String(e), label: estimateLabel(e) })) },
    place: 'props',
    order: 3,
  },
  due: { label: 'Due', control: { kind: 'date' }, place: 'props', order: 1 },
  remind: { label: 'Reminder', control: { kind: 'datetime' }, place: 'props', order: 2 },
  // Under the reminder it depends on; hidden while it cannot be set (`canMarkAlarm`).
  alarm: { label: 'Alarm', control: { kind: 'toggle', hint: 'Rings on the phone' }, place: 'props', order: 2.5 },
} as const satisfies Record<keyof Draft, FieldSpec>

export type FieldKey = keyof typeof FIELDS

/** The fields drawn in `place`, in their order there. */
export function fieldsAt(place: Place): readonly FieldKey[] {
  const keys = Object.keys(FIELDS) as FieldKey[]
  return keys.filter((key) => FIELDS[key].place === place).sort((a, b) => FIELDS[a].order - FIELDS[b].order)
}
