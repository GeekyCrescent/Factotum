# 24. Repeating cards: a series is a card one day at a time

**Status:** accepted

## Context

The board knew dates but did not show them in time, and had nothing for what comes back: a pill every
day, the gym on Mondays, Wednesdays and Fridays, the rent on the 1st. The owner asked for a month view
and for **repeating cards** — daily, every N days, weekly on chosen days, every N weeks, monthly on a
day — whose reminder, and alarm, comes with each occurrence (spec `2026-11-28-calendario`).

Everything else on the board reads cards: the columns, Today, the «N overdue» pill, What's next, the
Monday review, the reminders' tick, the alarms on the phone. A repeating card had to fit into all of them
without teaching each one about series, and without filling the board with days nobody did.

## Decision

### A series is a template; only today's occurrence and the latest overdue one are cards

`board.json` gains `series` — the template (the card's fields), the pattern, the reminder's time, the
alarm, the end — and each occurrence is an **ordinary card** that carries `occurrence: { series, date }`.

**Only two occurrences of a series are ever cards:** the one of the latest pattern day that has come, and,
if it was left undone, the latest overdue one. A tick of its own (`occurrences.ts`, every minute) makes
today's when the board's day turns, with or without a phone; the older undone ones **leave the board** and
the month marks their days **missed**. Three days without doing a daily leave today's and one overdue.

So every reader of the board works unchanged: an occurrence is a card in a column. What's next keeps one
per series, and the Monday review leaves open ones off its stack (they go on to the new cycle by
themselves); that is all they learned.

**What is never lost:** an occurrence In progress or Blocked, or snoozed — the owner's way to keep one —
and anything that is not an occurrence.

### Future days are virtual, and «dealt with» is written, not searched

The month and the phone need the days ahead before they exist. They are **virtual**: the pattern's days
after `through` — the latest day the generation has dealt with — up to the end, with no card for that
(series, pattern date) **anywhere in the file** (any column, and the history's done and canceled), and not
in `ahead`, the days made into a card early («Open», «Complete» or «Move to day…» on a future day).

`through` and `ahead` are what make a day **dealt with for good**: a card made ahead and deleted, or one
lost after it was moved to a past day, never comes back as a future one, never rings, and is never made
again on its day. One definition (`occurrence-index.ts`) answers «is it virtual?» for the month, the
generation, `materialize` and the phone. A new pattern, or a series made from an overdue card, starts
from today: no day behind is ever made, so none can push the owner's real card off the board.

### A card keeps its alarm's key; only a virtual day has a series key

ADR-0023 left the alarm's key opaque outside `phone/alarms.ts` for this. A card — also an occurrence,
moved or not — keeps `<taskId>@<at>`. Only a virtual occurrence has `<seriesId>/<pattern date>@<at>`, with
the **pattern** date, never the local day of `at`: resolving by the day of `at` broke the day an
occurrence was moved (a Complete on the phone made a second card). The phone holds the next 14 days of
both, so tomorrow's 8:00 rings in airplane mode.

When the virtual day becomes a card at midnight its key changes. The confirmation the phone gave under the
virtual key **counts for the card** (`keysOf`): no fallback push goes, and, if the phone comes back just
before the hour, its confirmation of the card's key is accepted, not late, and the virtual one keeps quiet
so the two never both ring. Acting on a virtual alarm (Complete, Dismiss) makes its card first.

### Alternatives

- **Every occurrence a card, ahead of time** (a month, a year): the board fills with days nobody did,
  Today and What's next flood, and the extra cards have to be pruned — a second, worse version of the
  rule above.
- **Occurrences only virtual, never cards**: every reader of the board — the columns, Today, overdue,
  What's next, the review, the reminders, the alarms — would have to learn to merge series with cards.
  One card a day keeps them all as they are.
- **Recurrence rules (RRULE) and an `.ics` feed**: out of scope. The five patterns cover what the owner
  asked for; «the last Friday», working days and exceptions are not offered (skipping a day is canceling
  its occurrence). A feed for other calendars was left out by the brief.

## Consequences

- `board.json` gains `series` and `Task.occurrence`, both absent until used. A build from before repeating
  cards (`a641899` and older) refuses a board that has either, and **stopping a series does not undo it**: a done
  occurrence keeps `occurrence` in its cycle for good. The remedy is going forward; copy the file before
  updating (`docs/tasks.md` §5).
- A missed occurrence is gone from the board; only the month says it was missed. Keeping one means moving
  it to In progress or snoozing it.
- A series cannot be deleted, only stopped, and there are at most 100; a stopped one keeps its place.
- `phone.json` holds confirmations under virtual keys; an older build cannot resolve them and lets them go,
  and those alarms fall back to the push.
- The month (`GET /calendar`) is a read of its own, one pass over the board and the history, carrying
  nothing of a card's notes, subtasks or sessions.
