# 23. Alarms on a phone app: no token, FCM from the module, the app in the repo

**Status:** accepted

## Context

A reminder by push (ADR-0021) arrives in silence, stacks up and does not wake the phone. For what must
not be missed — a pill, an appointment — the owner wanted an **alarm**: a card's reminder that rings on
the phone like the Clock app, takes the screen, rings until it is answered, and rings **with no network**
once it is on the phone. A web page cannot do that: no exact alarm, no full screen over the lock, no
sound with the app closed. So it needs a small native app, and three questions came with it:

1. how the app is trusted, in a project with no credential (ADR-0002);
2. how the board tells the app that something changed, when the only way factotum reaches a device is
   `ctx.notify` (ADR-0008), which is a notice to the owner;
3. where the app's code lives.

## Decision

### The phone has no token: the tailnet is the authorisation, as for every route

The phone's routes (`/modules/tasks/phone/…`: `pair`, `alarms`, `ack`, `check`, `action`, `unpair`)
carry no credential. What they have is shape:

- **one phone** — pairing another replaces it;
- **its `deviceId`** (a UUID the app makes once) must match on every call but `pair`, or `409
  not-paired`. It is not a secret: it keeps two phones from mixing their confirmations;
- **detected, not prevented**, as push subscriptions are (`docs/networking.md`): every new pairing is
  announced through `ctx.notify`, and the board shows which phone is paired, with **Unpair**.

A native app sends no `Origin`, and the kernel lets through what arrives without one: no kernel change.

**Why not a token.** What a token would stop is someone on the tailnet pairing a phone of theirs and
confirming alarms that will not ring, so the fallback push does not go. That same someone can today
delete the card, move its hour or complete it, through routes with no credential. A token would lock
the phone's door with the house open, and cost a secret to keep on the phone, a way to rotate it and one
failure mode more («the token expired, nothing rings»). **Revisit** the day factotum gains a credential:
the phone's routes go in with the others.

### The confirmation and the fallback: never silent, at worst twice

The phone **schedules, then confirms** (`ack`) what it scheduled. A confirmation counts if it reached the
board **two minutes before the hour** and is for the reminder's current hour. At the hour, the board's
one-minute tick sends today's push for any alarm that is not confirmed, once, marked before it is sent;
a confirmed alarm is left to the phone, and after 24 h with no answer it is «not answered». If the
`ack`'s answer is lost, the phone rings **and** the push goes: two notices, never none. With no device
subscribed to push, the board never answers «late», so a phone that has the alarm keeps it.

What is final is read from the board (`remindedAt`, `reminderMissed`), not from the phone's file: the
tick writes one file, as it always did.

### FCM is sent by the module, not the kernel (answers ADR-0008)

When the board changes what the phone must hold, the module sends one **data message** through Firebase
Cloud Messaging, `{ "kind": "sync" }`, high priority, nothing of the card; the app then pulls through the
tailnet. It is sent from `packages/tasks`, signed with `node:crypto` (a JWT RS256 for a service account,
traded for an access token) and a `fetch`: **no npm dependency**.

ADR-0008 says a module does not know the transport, and that the day there is another, the kernel
changes and no module does. **That sentence is about notices to the owner.** This is not one: it is
never shown, carries no text, and only means something to an app that belongs to this module. `ctx.notify`
stays the only way to tell the owner something, and a module still cannot speak as another.

ADR-0008 also keeps a module inside its `stateDir`. The service account's key lives outside, in
`~/.factotum/secrets/`, `0600`, named by an **absolute path in the config** and read in `start()`. The
precedent is `inbox.passwordFile`. A bad `tasks.phone` block, an unreadable key or Google being down
switch **FCM** off with one line in the log — never the board; the app still syncs every 15 minutes and
asks the board once more when an alarm is about to ring.

If a second module ever needs FCM, it moves then.

### The app lives in the repo, in `apps/android/`

Kotlin, Views, one module, no `package.json` (pnpm does not see it), with its Gradle wrapper pinned.
Its README says it is **personal and unsupported**. Its Firebase config (`google-services.json`) is not
in the repository; without it the build stops and says where it goes.

## Consequences

- A second thing leaves the tailnet: an FCM message with no content (`docs/networking.md`).
- `board.json` gains one optional key, `alarm`, present only while true; an older build refuses a board
  that has one (`docs/tasks.md` §5).
- The phone's state is a file of its own, `phone.json`; deleting it is unpairing.
- An agent can mark an alarm through `create_task`, but its card lands in Triage and `alarmsAhead` leaves
  Triage out: no agent makes the phone ring before the owner accepts the card (`docs/tasks.md` §4, §6).
- Someone on the tailnet can pair a phone and silence the fallback, or unpair yours (the board's own
  Unpair has no `deviceId` to give). A new pairing is announced and the paired phone is visible; an
  unpair makes every alarm go as a push again. Neither is more than what the board's own routes
  already allow. Accepted, and revisited with ADR-0002.
- The calendar's recurring cards will need alarms on occurrences that are not cards yet. The key of an
  alarm is opaque outside `phone/alarms.ts` (`alarmsAhead`, `keyOf`, `resolveAlarm`): that is where they
  will plug in.
