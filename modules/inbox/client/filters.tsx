/** Filter the pile by account or source, and by a piece of the sender. Each chip counts what it would leave. */

import type { Filter } from './pile-model.ts'

export interface FiltersProps {
  readonly labels: readonly string[]
  readonly filter: Filter
  readonly countFor: (filter: Filter) => number
  readonly onChange: (filter: Filter) => void
}

export function Filters({ labels, filter, countFor, onChange }: FiltersProps) {
  const set = (patch: Partial<Filter>): void => onChange({ ...filter, ...patch })
  const chips = [{ id: '', label: 'All' }, ...labels.map((label) => ({ id: label, label }))]
  return (
    <div class="i-filters">
      {labels.length > 1 ? (
        <div class="i-chips" role="group" aria-label="Filter by account">
          {chips.map((chip) => (
            <button key={chip.id} type="button" class="i-chip" aria-pressed={filter.account === chip.id} onClick={() => set({ account: chip.id })}>
              {chip.label} <span class="num">{countFor({ ...filter, account: chip.id })}</span>
            </button>
          ))}
        </div>
      ) : null}
      <input
        class="i-sender"
        type="search"
        placeholder="Filter by sender"
        aria-label="Filter by sender"
        value={filter.sender}
        onInput={(event) => set({ sender: event.currentTarget.value })}
      />
    </div>
  )
}
