# Tasks: a kanban board for everything you have to do

The `tasks` module is a board at `/m/tasks`: six columns (Backlog, Todo, In progress, Blocked, Done,
Canceled), weekly cycles that close on Monday when you open the app, a **Triage** for everything the AI
creates, capture by text or voice, **What's next?**, reminders by push, and agents — the ones you run in
factotum — that create tasks and are launched from a card.

Why it is built this way is [ADR-0021](adr/0021-tasks-board-and-module-edges.md).

## 1. Where the board lives

**On one host: the one that is always on.** A board is one list; two hosts with a board each would split
it. With two hosts (see [hosts.md](hosts.md)), put `tasks` in **board** mode on the host that does not
sleep, and in **relay** mode on the other:

```jsonc
// on the host that keeps the board (e.g. a Linux box)
"tasks": { "enabled": true, "mode": "board", "timeZone": "Australia/Sydney" }

// on the other host (e.g. a Mac that sleeps)
"tasks": { "enabled": true, "mode": "relay", "relayTo": "omarchy" }
```

- `timeZone` is the zone the weekly cycles and the reminders follow. Optional: the zone of the process
  by default. Check it on the board host — a wrong zone moves Monday.
- `model` is the Claude model that reads captures and answers «What's next?»; `sonnet` by default, the
  cheapest that met the schema and the dates in the measurement. `effort` is optional.
- `relayTo` is the **machine name** of the board host, as `/hosts` lists it.

On the relay host, **Tasks** in the drawer opens the board of the other host through the proxy. If that
host is down, the screen says so. Agents running on the relay host still create tasks: they are
forwarded to the board host.

## 2. Triage, and what the AI does

Everything the AI creates lands in **Triage**, never on the board. You accept it to Todo or Backlog,
edit it first, or discard it.

- **Capture.** Type a task in the field at the bottom (or the top, on a wide screen) and press **Enter**
  (or ✦): the card is saved in Triage at once and Claude fills in a clean title, the due date («el
  viernes», «next Monday»), the priority, and the area and project — **only from the areas already on
  the board and the projects factotum knows**; it never invents one. The **+** button adds the text as a
  card straight to the column, without AI. The microphone dictates into the field, with the dictation of
  the sessions module (if it is configured).
- **What's next?** proposes up to seven cards for today, each with why, and only cards that are on the
  board. It runs when you press it, never on its own.
- **Agents.** A session you run in factotum can call the tool `create_task`: the card lands in Triage
  with the session and its project, and with the steps it named as subtasks, not done. **At most thirty
  per session.**
- **Run agent.** A card with a project can launch a session on it, with the card as the prompt (editable).
  The card moves to In progress and remembers the session. When the session ends, the card stays where it
  is.

The AI never moves, edits, closes or deletes a card you accepted.

## 3. What goes to Claude, and what goes to the push

- **A capture:** its text, today's date and time in the board's zone, the names of the areas, and the
  names of the projects. Claude runs with no tools and no session.
- **What's next?:** up to 100 cards — the open cycle, what is overdue or due within a week, and twenty of
  the backlog — with their title, area, status, priority, due date and estimate. **Never their notes or
  subtasks.**
- **A reminder:** «Reminder» and the card's title, cut to 120 characters, through your browser's push
  service. Nothing else of the card.

The daemon's log carries ids, times, tokens and cost — never a title, a note or the text of a capture.

## 4. Reminders

A reminder is an explicit hour: a due date alone never reminds. The card offers two shortcuts — the due
date at 9:00 and the day before at 18:00. The board host checks every minute and sends the push with
the app closed; tapping it opens the card. A reminder is sent once. If the daemon was down at the hour,
it is sent when it comes back **within 24 hours**; later than that the card shows it as missed. While no
device is subscribed to notifications, reminders wait.

### Alarms

A reminder can be marked **Alarm** on its card: it then rings on your Android phone like the Clock app —
it wakes the phone, takes the screen and rings until you press **Dismiss**, **Complete**, **5 min** or
**10 min**. Snoozing stays on the phone; Dismiss and Complete reach the board (sent later if the phone had
no network). Once synced, an alarm **rings with no network**. The app is in `apps/android/` (its README
says how to build and install it) and talks to the board host's address. See
[ADR-0023](adr/0023-alarms-phone-app.md).

- **The phone confirms** each alarm it scheduled. A confirmation counts if it reached the board **two
  minutes before** the hour.
- **Not confirmed in time** — no phone, a phone without network, the exact-alarm permission off, or an
  alarm set less than two minutes ahead —, the usual push goes at the hour instead, once.
- **Confirmed**, no push goes. If nobody dismisses or completes it in 24 hours, the card says «Not
  answered». The board cannot tell whether the phone really rang: an app uninstalled or a phone that is
  dead looks the same until then.
- **A change on the board** (moving the hour, unmarking, completing, deleting) reaches the phone within
  seconds through FCM, or at the next sync (every 15 minutes) without it; and the phone asks the board
  once more when an alarm is about to ring, so a stale one stays silent if it can reach the board. With
  neither, the old alarm rings.
- The card's sheet says where each alarm stands; **Alarms phone**, in the board's bar, shows the paired
  phone, the permissions it is missing, and **Unpair**.
- **An alarm in Triage does not ring until you accept the card.** Only an accepted card is sent to the
  phone, so an agent's alarm (§6) stays silent while it waits for you. If it is still in Triage at its
  hour, you get the ordinary push instead, once. Its card in Triage says **Alarm**, so you
  know it will ring before you accept it.
- **A repeating card's alarm** is on the phone days before its occurrence exists as a card, so it rings
  in airplane mode too; how, in §10.

## 5. The file, and that there is no backup

The board is one file: `~/.factotum/<env>/modules/tasks/board.json` on the board host, readable only by
you. **There is no backup and no export** — a disk that dies takes the board with it. Copying it by hand
is a `scp`.

A file that does not pass its schema is **never overwritten**: it is copied to `board.json.bad-<date>`
next to it, and only `tasks` switches off, with the reason in `GET /modules`. Fix the file or move it
away, and restart.

Done and canceled cards are kept, forever, in the history of their cycle.

**Going back to an older build.** A snoozed card carries one key more in the file, `snoozedUntil`, and
only while it is snoozed: a card that is not snoozed has no such key, and completing or canceling a card
removes it, so the cycles in the history never carry it. A build from before snooze (`cb5c47b` and
older) does not know that key, and its schema is strict:

| Going back with… | What happens | Remedy |
|---|---|---|
| no snoozed card | it starts as usual; nothing is lost | — |
| a snoozed card | `tasks` switches off with the reason `tasks.N: Unrecognized key: "snoozedUntil"` (`N` is the card's place in the list); `board.json.bad-<date>` is written next to it; the original is left untouched | go forward again, or unsnooze every card before going back |
| a card canceled from the Monday pile | it starts as usual: in the file it is one more `canceled` card | — |
| a card marked **Alarm** (`alarm: true`; build `30bcec7` and older) | `tasks` switches off with `tasks.N: Unrecognized key: "alarm"`; `board.json.bad-<date>` is written; the original is left untouched | go forward again, or unmark every alarm before going back. Completing, canceling or removing the reminder also removes the key |
| **a repeating card** — any series, or any occurrence, also only in the history (build `a641899` and older) | `tasks` switches off with an `Unrecognized key` naming `series` or `occurrence` (at the root, `tasks.N` or `cycles.N.done.M`, whichever the schema meets first); `board.json.bad-<date>` is written; the original is left untouched | go forward again: the newer build reads it whole. **Stopping the series does not undo this**: a stopped series stays in the file, and a done occurrence keeps its `occurrence` in its cycle for good |
| a series with an alarm | the same as any series | go forward again |
| a card moved with **Move to day…**, or a capture made on a day | it starts as usual: only `due` and `remindAt` changed | — |
| `phone.json` with confirmations of a **future** occurrence (keys `<series>/<date>@<at>`) | the older build cannot resolve them and drops them at the next confirmation; those alarms fall back to the push | go forward again; the phone confirms again at its next sync |

The phone's state is a file of its own, `phone.json`, next to the board: the paired phone, its
confirmations and what it did with each alarm. An older build ignores it. Deleting it is unpairing.

So before a rollback, open **N snoozed** and unsnooze them all; or, if it already happened, start the
newer build again: it reads the untouched `board.json` as it was, with nothing lost. With repeating
cards there is no way back but forward: copy `board.json` before you try (§10).

## 6. Who can create tasks

Like every route of factotum ([ADR-0002](adr/0002-no-credential-private-bind.md)), the board has no credential:
anyone on your tailnet can reach it. In particular **`POST /modules/tasks/agent-tasks`** — the route the
relay host forwards to — takes the session id from its body: **anyone on the tailnet can create cards in
your Triage, and go past the cap of ten by inventing session ids.** The worst it does is a Triage to
clear, and nothing reaches the board without you accepting it.

**A Claude session can leave a reminder or an alarm** through `create_task` (`remindAt`, and `alarm`
only with it), and its card lands **in Triage like any other**. The tool tells the agent to set an alarm
only when you explicitly ask for one («wake me up», «I cannot miss this»), never on its own; and the
alarm does not ring until you accept the card (§4). A plain reminder is a push at its hour, Triage or not.
It can also give the card **subtasks** — the steps, in order, up to 30 of 200 characters, as you could —
and they start not done: only you tick them off.

**The alarms phone** (`/modules/tasks/phone/…`) has no credential either. Anyone on the tailnet could
pair a phone of theirs — replacing yours — and confirm alarms it will never ring, so that the fallback
push does not go. It is **announced** to your devices when it happens, and **Alarms phone** shows which
phone is paired. It is no more than the board's own routes already allow: the same person can delete the
card or move its hour ([ADR-0023](adr/0023-alarms-phone-app.md)).

## 7. For development: moving the clock

To see a Monday close without waiting for Monday, start the dev daemon with the board's clock moved:

```sh
FACTOTUM_TASKS_NOW_OFFSET_DAYS=7 factotum start --env dev
```

It moves only the `tasks` module's clock — cycles, reminders and the date the AI resolves against —
by whole days, from −366 to 366. It is read **only with `--env dev`**; in prod it is ignored, with a
warning in the log.

## 8. The board, and how it moves

**The bar.** One bar for both widths: the cycle, a pill with **N overdue** (it opens the oldest overdue
card, switching the phone to its tab first), **What's next?**, the **calendar** button, which opens the
month (§10), **N snoozed** while a card is (§9) — on the phone a moon and the number —, the Triage chip
on the phone, and the filter.

**A card is a page.** Tapping a card opens `/m/tasks/<id>` *in place of* the columns, not over them:
the title, its properties in a list (column, priority, due date, reminder, estimate, area, labels,
project), subtasks, notes, sessions, and **Complete** and **Run agent** at the foot. A Triage card
opens the same view with its three decisions instead (Accept to Todo, Accept to Backlog, Discard); it
is never moved, because the daemon refuses a move out of Triage. From `/m/tasks/triage` the view says
«‹ Triage»; from the board, «‹ Board». A push still opens the card by that link.

**Animate, then confirm.** The board shows what the daemon has, and does not guess (see the header
of `client/use-board.ts`). There is exactly one exception: **a card in flight is hidden**. Completing
a card, capturing one or accepting one from Triage starts the animation and the request *together*;
the card's copy flies, the original is hidden from every list, and it shows again only when the daemon
has answered **and** the copy has landed — so there are never two cards, and a read that arrives
mid-flight cannot show the old state. If the request fails, the card comes back to its place with the
error. After ten seconds it shows again whatever happens.

- **Complete** flies the card in an arc to Done — the Done tab on the phone, the Done rail on a wide
  screen — in 240 ms on the phone and 400 ms on a wide screen; the cards below close the gap with a
  spring, and Done pulses and counts one more. If the card is not on screen (another tab, a filter),
  the phone switches tab first; if it is still not there three frames later, it is sent without
  animation. Complete is never lost.
- **Capture** with **+** drops the card into its column; with **Enter** it drops into Triage (on the
  phone, it flies to the Triage chip).
- **Accept** flips the card from its Triage face to its Todo or Backlog face and lowers it to where it
  goes. The accepted card does not come back to the Triage list even for an instant: its flight lets go
  only once `GET /triage` no longer has it.
- **What's next?** deals its cards into the sheet like a hand, 50 ms apart, once per new answer.

The durations and curves are in one place, `client/motion.ts`, and the visual exception that allows a
spring, two shadows and 400 ms on this board alone is written in the design direction. **With reduced
motion** nothing moves: every one of these is a fade of 150 ms or less, with the same outcome.

**Swipe to complete.** On the phone, a card swiped to the right shows green under it and a check that
draws itself as it goes. Past 35 % of the card's width the check pulses (and the phone buzzes, where it
can); let go there and the card flies to Done, as Complete does. Let go before and it springs back. A
swipe is decided after 8 px: mostly vertical is the page's scroll, never a swipe, and a swipe that
starts within 16 px of the left edge is the system's back gesture, not the board's. With reduced
motion the card stays put and only the green and the check fade in, with the same threshold.

**Undo.** Every Complete by swipe or by `x` shows **Done · Undo** for 4 seconds; on a wide screen `z`
does the same. Undo puts the card back in its column, in its place, with the reminder it had pending
(moving to Done had cleared it). The last ten Completes can be undone, newest first, and two quick `z`
never undo the same one twice.

**Drag with physics.** On a wide screen a card is dragged by its grip: it lifts, follows the pointer and
tilts up to 2° with its speed; the cards of the column it is over open a gap for it with a spring, and
the drop line stays. Dropped, it lands on the line as a flight, and reappears in its new place as the
copy goes. The drop is decided on the boxes measured when the drag began, not on the moving ones, so
the gap never shakes under a still pointer. With reduced motion it is the plain drag: the line only.

**Keyboard, on a wide screen.** `N` focuses the capture. `j` and `k` move a selection through the
cards on screen, column by column and top to bottom, with a focus ring; they stop at the first and the
last card rather than wrapping. On the selected card, `x` completes it (with the flight and Undo
above), `0`–`4` set its priority (`0` clears it), `Enter` opens it and `e` edits its title; `z` undoes
the last Complete. None of them fires with Cmd, Ctrl or Alt held, inside a field, or while a sheet or
the card's view is open.

**Editing a title in place.** `e`, or a double click on a card's title, turns the title into a field
of up to 200 characters. `Enter` saves it, `Escape` or leaving the field cancels. A title left empty,
or only spaces, or unchanged, sends nothing. Because a click on the title waits a quarter of a second
for a possible second click, it opens the card that much later; a click elsewhere on the card opens it
at once.

## 9. Today, snooze and the Monday review

**Today** is the lane under the bar: one row that scrolls sideways, with its count. It holds two things,
in this order, each card once: the cards of today's answer to **What's next?**, in the order Claude gave
them, and then the cards due today. Only open cards that are on the board show: a card you completed,
canceled or left in Triage drops out. «Today» is the board's day, in its `timeZone`, on the daemon's
clock — an answer from yesterday does not count. Empty, it says «Nothing for today» and offers What's
next. The lane comes in the same `GET /board` as the columns and asks for nothing of its own.

When a new answer arrives, its cards are dealt into Today like a hand, **once per answer**. Today keeps
that count apart from the sheet's, so dealing in one never turns the other off. If you close the sheet
while Claude is still answering, Today fills in by itself when the run ends: the board is read once more.

**Focus.** Tapping a card of Today opens `/m/tasks/focus/<id>`; an open card's view offers **Focus**
too. The card fills the screen, with its subtasks to tick and a **25-minute countdown** that starts by
itself, with **Pause** and **Resume**; at 00:00 it says «Time is up» and offers **Restart**. **Complete**
completes it and goes back to the board, where the card flies to Done as from the view; **‹ Board** goes
back without changing anything, to the card of Today you came from. **The focus timer is not saved**: it
lives only on that screen, and reloading the page restarts it from 25 minutes. A card finished elsewhere
shows without the timer and with its subtasks read-only. A card deleted or closed on another device (or
a `focus/` link with no card) says «This card is no longer on the board», with the way back.

**Snooze.** A card you cannot do yet can leave the board until a day you choose. Swipe it to the left
on the phone, press `s` on a wide screen with the card selected, or press **Snooze** in its view: a sheet
offers **Tomorrow**, **Monday** (the next one; on a Monday, the one after) and **Pick a date**, any day
from tomorrow to a year and a day from today — the same limits the daemon checks. Only an open card
snoozes: not one in Triage, Done or Canceled. The card shrinks and fades where it is and leaves its
column and its count. While it is snoozed it **does not count as overdue**, does not show in **Today**,
and **What's next?** never proposes it. It stays in its cycle: a cycle that closes takes it to the next
one with its day of return. **A reminder you set still rings**: snoozing a card never silences an
explicit reminder that falls before it comes back.

**N snoozed**, in the bar, shows only while some card is snoozed. It opens their list, the soonest back
first, each with its column and its day of return, and **Unsnooze**, which puts the card back in its
column at once. Opening a card from that list, or editing it there, does not wake it.

On its day of return (the board's day, as everything here) the card is back **at the top of its column**,
with **Back** in its line of signals, and the first time you see it in a visit it falls into its place.
**Back** goes as soon as you open the card, or with any change to it — an edit, a move, Complete.

The day the board is on is the daemon's (`today` in `GET /board`). A board left open past midnight is
read again a little after the board's midnight, so Today and what is overdue move on by themselves.

**The Monday review.** Once the week's cycle is over, opening the board takes you to `/m/tasks/review`
instead. It **replaces** the board in the browser's history, so **Back** from the review never lands on
a page that sends you there again. A Complete still flying to Done goes out first. **Later** (or
**‹ Board**) goes back to the board, with a notice «W48 is still open» and its **Close W48**; the review
does not come back for that cycle for the rest of the browser session, even after Cycles or Triage. A new
browser session, or another open cycle, brings it back.

On top, the summary of the week that closes: the cards **done** and **canceled** in it, the cards
**carried** (the unfinished ones that are not snoozed), and the **streak** — consecutive days with at
least one card completed, ending today or, if none yet today, yesterday — over a heatmap of the last four
weeks, one square per day. The numbers count up and the days are painted in. They come from
`GET /activity`, which returns counts only, never a title.

Under it, the carried cards are **a pile**, In progress first, then Todo, then Blocked. Decide the top
card one of three ways — a swipe, the buttons under the pile, or the arrow keys on a keyboard:

| Swipe | Key | Button | Where the card goes |
|---|---|---|---|
| right | `→` | **W49 →** | on to the new cycle, as it is |
| up | `↑` | **↑ Backlog** | to the end of Backlog, out of any cycle |
| left | `←` | **← Cancel** | to Canceled, kept in the history of the cycle that closes |

The card flies off that way and the next one comes up. **`z`** (or **Undo**) takes back the last
decision. **All to W49** and **All to Backlog** decide every card that is left at once, and `z` takes the
batch back whole. A canceled card gets no completion date, and a reminder it had not sent yet goes.
Nothing is sent while you decide: the decisions live on that screen until the close.

**The close is sent once.** Deciding the last card, or pressing **Close W48** at any point, sends every
decision in **one** request; cards you did not decide go on to the new cycle. Then the board opens on the
new cycle. If the cycle was already closed on another device, the board is simply read again and
opens, with nothing more said. Any other failure shows the notice and keeps the pile with your
decisions, so **Close W48** tries again.

## 10. The month, and repeating cards

**The month.** The calendar button in the board's bar opens `/m/tasks/month`: six weeks, Monday to
Sunday, the days outside the month dimmed and today's number in the accent — today by the board's clock,
never your device's. Each day shows the open cards **due** that day, a Triage card with a due date (marked
**Triage**; it opens in Triage), the cards **done** that day (by when they were completed, with a check
and a line through), and a pending reminder at its hour — on its own line, «Reminder», when it falls on
another day than the card's due date or the card has none. Cards with no due date are not in the month,
and canceled ones never are. **‹ ›** go month by month and **Today** comes back. On a wide screen a day
shows up to four titles and «+N», and its list sits beside the grid; on the phone a day shows dots and
its list opens as a sheet. The list goes: what has an hour, by hour; open cards by priority; Triage;
done. A card opened from the month says **‹ Month** and goes back to that month. The month is one read
(`GET /calendar?month=YYYY-MM`), carrying nothing of a card's notes, subtasks or sessions.

**Making a card on a day.** **Add to <day>**, under a day's list, makes a capture with that due date: it
lands in Triage like any capture and shows on the day at once, marked Triage. When Claude reads it, it
may change the title, priority, area and project, **never the day** — «tomorrow» in the text does not
move it.

**Moving a card to another day.** **Move to day…** — on each open row of a day's list, and in a card's
view — offers **Tomorrow**, **Next week** (the same weekday a week after the card's day) and **Pick a
date**, up to a year and a day either side of today. On a wide screen you can also **drag** a card from
one day to another; with reduced motion there is no lift and no tilt, only the outline of the day it
would land on. A pending reminder **moves with the card**, the same number of days at the same local
hour, across a change of summer time too; one already sent or missed stays where it was, and so does
one on a card that had no due date. Done and canceled cards keep their day. **Moving a capture while
Claude is still reading it** is allowed, and you win: the reading is dropped, the card keeps your text as
its title and its new day — the rule for any change you make to a card while it is being read.

**Repeating cards.** **Repeat**, in a card's view, makes it the first occurrence of a series: daily,
every N days, weekly on chosen days, every N weeks, or monthly on a day (the 31st falls on the last day
of a shorter month). It can carry a **reminder time**, an **Alarm** (only with a time) and an **end**. A
series takes the card's title, notes, area, project, priority, labels, estimate and subtasks as the
template of the next ones. A card in Triage, Done or Canceled cannot start one.

- **One card a day, not a pile.** Only today's occurrence and, if one was left undone, **the latest
  overdue one** are cards. When the board's day turns (within a minute, with or without a phone
  subscribed), today's appears in Todo of the open cycle, with its reminder at its hour. Three days
  without doing a daily leave today's and **one** overdue: the older ones **leave the board** and the month
  marks their days **missed**. A daemon that was down for days makes only today's.
- **What is never lost:** an occurrence In progress or Blocked, or snoozed. Move it there (or snooze it)
  if you want to keep one, notes and all. A card that is not an occurrence is never touched.
- **An occurrence is a card.** Completing, canceling, snoozing, editing or moving one acts on that card
  alone; the series goes on. To skip a day, cancel its occurrence.
- **In the month**, future days show the occurrence with the repeat glyph; tapping one offers
  **Complete**, **Move to day…**, **Open** and **Edit series**. The first three make it a card first. A
  card made ahead and later deleted does not come back, ever: the day stays dealt with. Past days with
  no card are **missed**, counted from the last time the pattern changed.
- **Editing the series** (Repeat on any occurrence, or Edit series in the month) changes what is to
  come — pattern, hour, alarm, end — and **makes and touches no card**. «Use this card for the next
  ones» takes an occurrence's fields as the template. A new pattern starts from today: no day behind
  is ever made. **Stop repeating** ends it today; the cards that exist stay. A series cannot be deleted,
  only stopped, and there can be at most 100.
- **Today and What's next** see one occurrence of a series at a time; the **Monday review** does not stack
  open occurrences — they go on to the new cycle by themselves, and the summary's «carried» does not
  count them (the cycle in the history does: it records everything that went on).
- **Alarms.** An occurrence that is a card has its alarm like any card. A **future** one is on the phone
  before it exists: the alarms ahead (14 days) include it, so with the phone in airplane mode from the
  night before, tomorrow's 8:00 still rings. When it becomes a card at midnight, the confirmation the
  phone gave the night before **counts for the card**, so no fallback push goes, and the two never both
  ring. Moving an occurrence or changing its hour makes it a new alarm, as for any card. **Open** on a
  future occurrence's alarm opens the month.
- **Going back to an older build** with any series in the file switches `tasks` off (§5): copy
  `board.json` before you update, and go forward again if it happens.

