# factotum

A modular remote client for Claude Code — or Codex. Your agents run on **your** machines;
you reach them from your phone.

A *factotum* is a servant who does everything. The kernel here knows how to do
nothing at all — what it can do arrives as **modules**, and you switch on the ones
you want.

> **Status: it launches agents.** You can clone this, run it, declare a directory you
> are willing to let an agent write in, and launch Claude Code in it from your phone —
> watching its messages arrive, replying, cancelling, and approving a write outside
> the site from a notification or, once it is gone, from the drawer.

---

## What you need

- **Node ≥ 22** and **pnpm**
- **[Tailscale](https://tailscale.com/download)** on this machine and on your phone,
  in the same tailnet
- **[Claude Code](https://claude.com/claude-code)** on your `PATH`, signed in — this
  is the engine; factotum is the door. **Or [Codex CLI](https://github.com/openai/codex)**,
  signed in (`codex login`), with `"driver": { "name": "codex", … }` in the config: one engine
  per host, chosen in its config ([ADR-0025](docs/adr/0025-two-drivers.md),
  [Running on Codex](docs/running-agents.md#running-on-codex))

## Five minutes

```sh
git clone https://github.com/GeekyCrescent/Factotum
cd Factotum
pnpm install
pnpm build

factotum init      # or: node packages/cli/dist/main.js init
factotum start
```

`init` reads your machine's MagicDNS name, writes `~/.factotum/prod/config.json` with
a loopback bind, and prints a **QR code**. One more command puts HTTPS in front —
`init` prints it for you, usually:

```sh
tailscale serve --bg --https=443 http://127.0.0.1:7777
```

If 443 already serves something else on this machine, `init` picks 8443 and prints
that instead: `serve` on a taken port replaces the other service rather than failing.

Scan the QR with your phone. You never type an address, and the client arrives over
**HTTPS** — which is what lets it install as an app.

**factotum requires Tailscale**, with MagicDNS and HTTPS enabled for your tailnet.

If something is not right, `factotum doctor` reports what it can see without starting
anything.

## There is no password, and that is a decision

factotum listens **only on loopback**, with `tailscale serve` terminating HTTPS in
front of it on a name only your tailnet can resolve. It has no login and no token:
being on the tailnet is the authorisation.

That is defensible for one person on their own machines, and it is why:

- **It refuses to listen on `0.0.0.0`.** There is no flag for it.
- **Nothing on your tailnet can reach the daemon directly.** The bind is loopback, so
  the only way in is through the proxy you put there on purpose. Publishing it to the
  internet with `tailscale funnel` is possible and is entirely your decision;
  `factotum doctor` warns you when it is on.
- **It refuses to start** if it cannot confirm where it is listening, rather than
  falling back to something that works but is wrong.
- **It checks `Origin`** against two exact origins: the one it is served on, and the
  loopback bind. Nothing is matched by shape or suffix. The bind decides where you can
  reach it *from*; it says nothing about who is talking once inside, and any page you
  open in a browser could otherwise POST to it. See
  [docs/networking.md](docs/networking.md).

**What this does not protect against:** anyone else on your tailnet. If you share it,
they can do everything you can. Read [docs/networking.md](docs/networking.md) before
you run this anywhere unusual.

> **And since it launches agents, that sentence got sharper.** Before, the worst
> somebody else on your tailnet could do was read a `ping`. Now they can **launch
> agents in your sites**, which is running code as you, on your machine. There is no
> password in front of that. If your tailnet has anyone else on it, read
> [docs/running-agents.md](docs/running-agents.md) first.

## Modules

The kernel has no idea what a shopping list or a calendar is. Modules do, and each
one is five things: a config fragment, some HTTP routes, a nav entry, a screen, and
optional background work.

Switch one on or off in `~/.factotum/<env>/config.json` — **no rebuild**:

```json
{
  "modules": {
    "example": { "enabled": true, "greeting": "hello", "tickSeconds": 30 }
  }
}
```

Write your own by copying `modules/example/` and adding a line to `modules/local.ts`.
[docs/writing-a-module.md](docs/writing-a-module.md) is the guide.

> **A module is not sandboxed.** It runs in the same process with full Node
> privileges: it can read your files and open sockets. Installing someone else's
> module is exactly as risky as installing any npm dependency. The contract buys
> design discipline, not containment.

## Sessions

The module that launches agents. You add **projects** (sites, in the code), folders you
are willing to let an agent write in, and a **catalog** of things to launch.
Typing `/` at the start of the box lists the skills and agents the CLI announces, optionally
arranged by a note of yours.

**Projects are added from the app**, at once, with no approval on the phone (a shared
folder still asks for one). They live in
`~/.factotum/<env>/modules/sessions/projects.json`, which **only the daemon writes**; the
first start seeds it from the config's `sites`. Without a phone, stop the daemon, add an
entry to that file, and start it again: `factotum site add <path>` prints exactly how, and
`factotum site list` shows what the daemon has. A project whose folder goes missing fails
alone: it launches nothing, its conversations are not read, and the others carry on.

A write whose destination lands inside the project is allowed. A write outside it **asks
you**, a notification on your phone with allow and deny, if a device is subscribed;
otherwise, or if nobody answers within the hour, it is refused with the reason in the log
and on the screen. Reading is never asked about. Sessions persist to an append-only log,
so you can close the tab and come back; conversations can be renamed, archived, deleted
and searched, message text included.

**One project, one lock, one session at a time** — unless you turn on *Several sessions at
once* for that project, which a notes vault full of short questions wants and a code
repository does not (ADR-0016). That is what lets you run an agent per project at once. A
session belongs to exactly one project, so if several of them need to write the same place
(a notes vault is the usual case), share it once, from the app.

Every session may write there, on top of its own project. **Nothing launches into a
shared folder and nothing locks it**: two agents can touch the same file at the same time.
That is the trade for having them run in parallel; the alternative is one project big
enough to contain everything, which is one lock and therefore one agent — or several, with
the switch on, and the same trade inside it.

**`Bash` is not checked against that boundary, and this is not containment.**
[docs/running-agents.md](docs/running-agents.md) lists all ten limits, and it is worth
reading before you add your first project.

## Inbox

A digest of your mail, when you press **Check mail**: the last 48 hours of one or more Gmail
inboxes, sorted by Claude into *to do*, *unsubscribe*, *spam* and *info*, with the to-dos ranked
and replies drafted for you to copy. Accounts that cannot be read directly (institutional Outlook)
come in forwarded to a Gmail one. It reads over IMAP with an app password and **changes nothing in
the mailbox** — no moving, no deleting, nothing marked as read.

**An app password can do everything with the account, and any agent session can read the file it
is in.** [docs/inbox.md](docs/inbox.md) says how to create one, what it exposes, what goes to
Claude, what is kept, and how to revoke it. ADR-0018 is the why.

## Tasks

A kanban board for everything you have to do: six columns, weekly cycles that close on Monday,
capture by text or voice that Claude turns into a card in **Triage**, **What's next?**, reminders by
push, agents that create tasks and are launched from a card. It lives on **one** host — the one that
is always on — and the other host opens it there. **There is no backup.** [docs/tasks.md](docs/tasks.md)
says where to put it, what goes to Claude and to the push, and who can create cards. ADR-0021 is the why.

## Mockups

A client's request — an RFP, a meeting, a few bullets — taken to a deployed URL by stages: brief,
concepts, plan with visual directions, build, delivery, and changes after. Each stage is an agent
session launched from the screen that leaves its document in your vault; you approve, choose or redo
from the phone at each gate. Directions, previews and production are **public Vercel URLs**, and real
client data is kept out of them by a check that only catches literal copies.
[docs/mockups.md](docs/mockups.md) says what it needs (a vault, a logged-in `vercel`, writes outside
the project) and what it does not protect. ADR-0022 is the why.

## Two environments

`dev` and `prod` are separate configs, separate state and separate ports, and they
run side by side on one machine — which is the point, because comparing two sets of
modules is easier than remembering what you changed.

```sh
factotum init --env dev
factotum start --env dev     # 7778 by default, while prod keeps 7777
```

State lives in `~/.factotum/<env>/`. Nothing about one environment touches the other.

## Two hosts

One app can drive two machines — a Mac that sleeps and a Linux box that does not, each with its
own projects. [docs/hosts.md](docs/hosts.md) is how to set it up. «Me voy» moves your idle conversations and their uncommitted
work from one to the other, daemon to daemon, without pushing anything.

## Keeping it up

`factotum start` runs in the foreground and dies with your terminal. To have it come
back by itself — **macOS only; it registers a LaunchAgent**:

```sh
factotum install --env prod     # starts now, and at every login
factotum uninstall --env prod
```

It starts at login and relaunches if it crashes, but **a config it refuses to start on
leaves it down, on purpose** — the error is in `~/.factotum/<env>/daemon.err.log`, and
`launchctl list | grep factotum` tells you whether it is loaded.

**It does not start `tailscale serve`**, and that is deliberate: who can reach your
machine is a decision, and it is yours. `factotum doctor` prints the exact command for
your config — with the right port, and a refusal to hand you one that would replace
another service's handler.

### Linux and Windows

The daemon, the origin policy and the client are plain Node and work anywhere Node and
Tailscale do. **The supervisor does not**: `factotum install` writes a macOS LaunchAgent,
and on any other platform it refuses and writes nothing.

Everything up to and including `factotum start` is the same — `pnpm build`, `factotum
init`, the `tailscale serve` command it prints. Only step 7, keeping it up, changes.

**Linux.** `tailscale serve` needs to run without `sudo`, so after `tailscale up`:

```sh
sudo tailscale set --operator=$USER
```

Then a systemd **user** unit, `~/.config/systemd/user/factotum.service`:

```ini
[Unit]
Description=factotum (prod)

[Service]
ExecStart=/usr/bin/node /path/to/Factotum/packages/cli/dist/main.js start --env prod
Restart=on-failure
Environment=PATH=/home/you/.local/bin:/usr/local/bin:/usr/bin:/bin

[Install]
WantedBy=default.target
```

```sh
systemctl --user enable --now factotum
loginctl enable-linger $USER    # or it stops when you log out
```

**That `PATH` line is the whole trick.** A service does not inherit your shell's
environment, and the session engine launches `claude` by name: get it wrong and the
daemon is perfectly healthy, `/health` answers, and every session dies with ENOENT.
`factotum install` captures the PATH for exactly this reason.

**Windows.** Untested. Tailscale, Node and the daemon should all work; there is no
supervisor integration, so `factotum start` under whatever you already use.

> **Verified:** macOS end to end — bind, TLS, the installed PWA on a phone, and sessions
> under launchd. **Linux** up to and including a real session under the systemd unit
> above, following these instructions as written. **Windows:** nobody has tried.

## Layout

```
packages/core     types and schemas — the module contract. No I/O
packages/kernel   config, bind, origin policy, registry, HTTP. Knows no module
packages/sessions the session engine: subprocess, event log, locks, permissions.
                  Knows nothing about HTTP, and no module depends on it
packages/inbox    the mail digest: IMAP read-only, classification, digests on disk.
                  Knows nothing about HTTP either
packages/tasks    the task board: cards, cycles, Triage, reminders, in one JSON file.
                  Knows nothing about HTTP either
packages/mockups  mockups by stages: runs, gates, prompts, the real-data guard, the
                  vault. Knows nothing about HTTP either
packages/cli      the `factotum` binary — and the composition root
modules/          the bundled modules, plus local.ts where yours go
apps/web          the client shell: navigation and module mounting
docs/adr/         why things are the way they are
```

The kernel never depends on `modules/`; the CLI passes the list in. That is what keeps
the kernel free of special cases, and it is checked by a test.

## How this repo is meant to be worked on

[`CLAUDE.md`](CLAUDE.md) is the rules that get broken by accident — the traps that have
already bitten, why the boot order is what it is, and the four things holding up the
no-credential decision. Read it before changing anything in `packages/kernel`.

## Working on it

```sh
pnpm build        # types, then the client bundle
pnpm typecheck
pnpm test         # unit + integration, with an 80% coverage gate on the kernel
```

`pnpm install` will ask you to approve one build script (`esbuild`, which unpacks a
platform binary for the bundler). That approval is already recorded in
`pnpm-workspace.yaml`.

## Licence

MIT. See [LICENSE](LICENSE).
