# Inbox: a digest of your mail, when you ask for it

The `inbox` module reads the last 48 hours of one or more Gmail inboxes, has Claude sort them into
**to do**, **unsubscribe**, **spam** and **info**, ranks the to-dos, drafts replies, and shows the result
at `/m/inbox`. It runs when you press **Check mail**, and never on its own.

**It only informs.** It does not unsubscribe, move, archive, delete, label or mark anything as read,
and it never sends mail. Drafts stay in factotum until you copy one.

Why it is built this way is [ADR-0018](adr/0018-mail-digest-on-demand.md).

## 1. An app password, and what it can do

The module signs in over IMAP with a Google **app password**:

1. Turn on 2-Step Verification in your Google account.
2. Create an app password (Google Account → Security → App passwords), named e.g. `factotum`.
3. Save it in a file only you can read, without it passing through your shell history:

   ```sh
   mkdir -p ~/.factotum/secrets && chmod 700 ~/.factotum/secrets
   read -rs PW && printf '%s\n' "$PW" > ~/.factotum/secrets/gmail-personal && unset PW
   chmod 600 ~/.factotum/secrets/gmail-personal
   ```

   Google shows it in four groups of four letters; the spaces are fine, they are removed.

The file is read **at every check**, so changing the password needs no restart. A file that is a
symbolic link, readable by the group or others, empty, or over 1 KiB fails that account in that check,
with the reason on screen. The other accounts still run.

> **What this password can do: everything.** An app password is not a read-only token. With it
> anyone can read, move and delete your mail over IMAP and **send mail as you** over SMTP. factotum only
> reads — it opens the inbox with `EXAMINE` and fetches with `BODY.PEEK`, and a test checks the commands
> it sends — but that is factotum's discipline, not a limit of the password.
>
> **Who can read the file:** you, and **any agent session factotum launches**, because sessions run
> as your user. Reading files is never asked about, and `Bash` is not checked
> ([running-agents.md](running-agents.md)). The macOS Keychain would not change that: an agent with
> `Bash` can call `security` too.
>
> **To revoke it**, delete it in Google Account → Security → App passwords. That cuts factotum off at
> once and leaves your account password untouched. Do it if you ever suspect the file was read.

## 2. The config

In `~/.factotum/<env>/config.json`, then restart the daemon (the config is read at startup):

```json
"inbox": {
  "enabled": true,
  "model": "haiku",
  "accounts": [
    {
      "id": "personal",
      "label": "Gmail",
      "host": "imap.gmail.com",
      "user": "you@gmail.com",
      "passwordFile": "/Users/you/.factotum/secrets/gmail-personal",
      "read": "unread",
      "sources": [
        { "id": "uni", "label": "University", "address": "you@students.example.edu", "read": "all" }
      ]
    }
  ]
}
```

| Field | Default | What it is |
|---|---|---|
| `model` | `haiku` | Passed to `claude --model`. Lower case letters, digits, `.` and `-`; never starts with `-` |
| `effort` | none | `low`, `medium` or `high`, passed as `--effort` |
| `windowHours` | `48` | How far back a check looks, from the moment you press |
| `keepDays` | `30` | Checks older than this are deleted |
| `accounts[].read` | `unread` | `unread`: only mail without `\Seen`; `all`: everything in the window |
| `sources[].read` | `all` | The same, for mail forwarded from that source |

The port is always 993 with verified TLS; there is nothing to configure. Every object refuses keys it
does not know. A mistake switches off **only** `inbox`, with the reason in the daemon's log and in
`factotum doctor`, and the reason never quotes a value.

## 3. Other accounts, by forwarding

Accounts that do not allow an app password — institutional Outlook, typically — come in **forwarded
to a Gmail account you already read**, and are recognised as **sources** of that account:

- **Outlook** redirecting puts the forwarding mailbox in `Resent-From`.
- **Gmail** forwarding puts it as the first address of `X-Forwarded-For`, and in a second `Delivered-To`.
- Failing those, the source's address in `To` or `Cc`.
- `From` never counts: a colleague writing straight to your Gmail is mail of that Gmail.

A mail that matches a source shows that source's label; anything else shows the account's.

**Use `read: "all"` for a forwarded source.** A forwarded copy arrives unread in Gmail whether or not
you read the original, so "unread" says nothing about it.

If an institution blocks forwarding to outside addresses, that account cannot be included. There is
no workaround in this module.

## 4. What goes to Claude

For every mail in the window, in batches of 40, by **stdin** to `claude -p`:

- the sender, the subject, the date, the source's label;
- whether it has a `List-Unsubscribe` header, and how many attachments it has (attachments are never
  downloaded);
- **up to 4,000 characters of its text**: the first `text/plain` part, or the `text/html` one with the
  tags removed. Quoted lines (`>`) are dropped.

`claude` runs with no tools, no MCP servers, no settings and no session persistence, so a mail that
gives orders has nothing to carry them out with. At worst it is classified wrong, and you see the
result before acting on it. Every check spends from your Claude plan at the moment you press. The
screen's foot shows the tokens, the equivalent API cost and the time.

At most 400 mails per check, the newest. The screen says how many were left out.

## 5. What is kept, and how to delete it

- `~/.factotum/<env>/modules/inbox/digests/<id>.json`, one per check, `0600` in a `0700` folder.
  Each one holds every mail's sender, subject, date, source, category, the to-do and its draft, and a
  link to open the mail in Gmail. **Never the body.**
- Deleted after `keepDays` (30), at startup and after every check.
- The daemon's log gets one line per check — counts, tokens, cost, time — and never a sender, a
  subject or a body.

To delete everything: `rm -r ~/.factotum/<env>/modules/inbox`. To stop: `"enabled": false`, or remove
the block, and revoke the app password.

## 6. Choosing the model

The rule is **the cheapest model that works**: three days on the same real mail per candidate; one
missed to-do, or more than two spam/unsubscribe mistakes in one check, rules a candidate out. Haiku
costs about $0.10 per batch of 40 and Sonnet about $0.23 (measured with synthetic mail; Haiku with
`--effort low` saved nothing). The default is `haiku` while that comparison runs on real mail.

## 7. The screen

`/m/inbox` is the latest check as a **pile of to-do cards**. On top, one line says how many are left,
how many are urgent (high priority, or due today or before), how many are new, and — against the
previous check that did not fail — how many to-dos are gone and how many became urgent.

Each card says when it is due, the account or source, «New», what it asks (figures inked), who sent it
and why it is a to-do. A tap opens it in place: the subject, the draft to **edit** and copy, and Open in
Gmail. The top card is decided three ways, each with its own motion:

| Decision | Phone | Laptop | What it does |
|---|---|---|---|
| Done | swipe right, or **Done →** | `→` | a DONE stamp, and out |
| Later | swipe left, or **← Later** (hold it for other times) | `←` | the corner folds into the Later tray; back on the pile tomorrow at 9:00 |
| Tasks | swipe up, or **↑ To Tasks** | `↑` | a card in the board's **Backlog** with the ask, the sender, the subject, the reason, the Gmail link and the draft |

Every action has **Undo** in its toast (`Z` on a laptop); undoing a Tasks card removes it from the board.
The chips and the sender search filter the pile and every count. **Unsubscribe**, **Spam** and **Info**
are folded under the pile; the first two take a batch («Mark unsubscribed», «Mark spam»). Each sender
in Unsubscribe opens its newest mail in Gmail, where the real unsubscribe link is. On a laptop the
whole to-do list sits beside the pile. With «reduce motion», every motion is the change itself.

A past check from the history is shown read-only, as sections, with nothing to decide.

## 8. What the screen keeps

Decisions and edited drafts live in `~/.factotum/<env>/modules/inbox/marks/marks.json` (`0600` in a
`0700` folder), **by Message-ID**, so a to-do marked done does not come back with the next check. They
are pruned with the digests (`keepDays`). A file that does not pass its schema is kept aside as
`marks.json.bad-<date>` and the screen starts with no marks: the mails just show again.

**Nothing reaches Gmail.** Done, later, unsubscribed and spam only hide a mail here; ADR-0018 holds. A
card goes to Backlog, not Triage, because Triage is where the AI's cards wait. When `tasks` runs as a
relay, the screen asks it where the board is and writes there through the proxy.

Routes: `GET marks`, `POST marks` (`{ keys, state, until?, taskId? }`), `POST marks/clear` (`{ keys }`,
the undo), `POST drafts` (`{ key, text }`, an empty text forgets the edit). Bodies are strict and refused,
never clipped.
