# Running agents

Read this before you add your first project. It says exactly what "the agent may
write here" means, and — at more length — what this does **not** protect you from.

---

## A project is something you add

A project (a *site*, in the code) is a folder an agent may write in. They live in
`~/.factotum/<env>/modules/sessions/projects.json`, and **the daemon is the only thing
that writes that file** ([ADR-0011](adr/0011-projects-registry-and-grants.md)).

**From the app:** Projects, *Add project*, type the folder (`~/code/thing` works). The
daemon checks it and adds it at once — **no approval on the phone** (since 2026-11-13; see
[ADR-0011](adr/0011-projects-registry-and-grants.md#amendments) for what that costs). What gets registered is the folder's **resolved** path, and its id comes from the
resolved folder's name unless you type one. Name and colour you can change any time,
with no approval; deleting a project deletes its conversations and never its folder.

The first start seeds the file from the config's `sites` and `sharedPaths`, as they are.
After that the config's lists are not read, and the start says so.

**Without a phone:** stop the daemon (`factotum uninstall --env <env>`, or stop
`factotum start`), add an entry to `projects.json`, and start it again (`factotum install`
rewrites the LaunchAgent with the PATH of the shell you run it from, so run it where
`claude` is on the PATH). An edit made while the daemon runs is ignored and overwritten
by its next write. `factotum site add` prints this recipe, with the real path of the file
and an example entry; it no longer writes anything.

```json
{ "version": 1,
  "projects": [{ "id": "thing", "path": "/Users/you/code/thing" }],
  "shared": [{ "path": "/Users/you/notes/inbox" }] }
```

```sh
factotum site list          # what the daemon has, or --json for something reading it
factotum doctor             # where the file is, how many projects, whether it is broken
```

**Nothing is authorised by being inside a folder.** There is no `projectRoots` setting
and no discovery of git repositories underneath something. A project is allowed because
you added it.

A project may not be `/`, your home, `~/.factotum` or the checkout factotum runs from
(nor anything inside or above those two), and may not equal, contain or sit inside
another project, even one whose folder is missing today.

**A project whose folder is missing fails alone.** It launches nothing and its
conversations are not read until the folder is back; every other project carries on. A
session already running there keeps the boundary it started with.

If `projects.json` does not parse, the module runs with **no project**, says why in
Projects and in `factotum doctor`, and never writes over the file. A single bad entry is
skipped, said, and kept in the file as it was.

### Shared folders, and what they cost

A session belongs to **one** project, and a project holds **one** lock — unless it allows
several sessions at once (below). That pairing is what lets you run an agent per project
at the same time, and it is also why several agents cannot write one shared directory by
declaring it in each of them.

For that, share it once, from Projects (*Shared folders*), with the same approval on the
phone. Every session may then write there, in addition to its own project. Shared
folders change only while **no session is running**, so no live session's boundary moves
under it. A shared folder may sit inside a project.

**What it is not:** nothing launches into a shared folder, and **nothing locks it**. Two
agents writing the same file there at the same time is not prevented by anything: last
write wins, silently. Give agents separate files if you can (one note each, not a shared
index).

The alternative, if that trade is wrong for you, is one project containing everything.
That keeps a single lock over the whole tree, which means one agent at a time. Both are
legitimate; pick the one that matches how you work.

### Several sessions at once in one project

A project can opt out of its lock: **Projects → Edit → *Several sessions at once***. With
it on, any number of sessions run there together, launched or replied to, and none is a
`409` for the others. It is off for every project until you turn it on, and changing it
asks for no approval — it moves no boundary: each session still writes only in that
project and the shared folders (ADR-0016).

What it costs is the same as a shared folder: **nothing keeps two agents apart.** Two
sessions editing one file, the last write wins, silently. That is fine for a notes vault
full of unrelated short questions; keep it off for a code repository.

- **Turning it off stops nobody.** The running ones carry on; until the last ends, a new
  launch or reply there is a `409` naming the oldest.
- **A launch beside running siblings skips the freshness check**, because their edits make
  the tree dirty every time. The first line of its log says so.

### The catalog

| `kind` | What happens |
|---|---|
| `none` | Your text goes to the agent untouched |
| `command` | `/<name> ` is prepended — **only on the first turn** |
| `subagent` | `--agent <name>`, text untouched |

An entry naming something that cannot be invoked shows up **disabled with its reason**
and the rest of the catalog still works.

In the composer, **What to run** is a select over the catalog's usable entries. With one
usable entry there is nothing to choose, so the select is hidden.

The reason `command` only prepends on the first turn is a bug someone else already
paid for: without it, every reply re-invokes the whole skill and treats your answer as
a brand new brief. It also means a follow-up can start with its own `/command` and the
agent will run it with the previous turn's context.

### Skills with /

Typing `/` as the **first character** of the box opens a list of what the CLI can run: its
skills, its agents, and the commands your note names. It works in the launch box and in
the box of a conversation. A `/` anywhere else (`src/app`, `see /etc`) opens nothing, because
the CLI only expands a skill at the start of the text. Keep typing to filter by name;
picking a row writes `/<name> ` and nothing else. The text still goes to the CLI as you
typed it, so the list is only help.

- **Where the list comes from.** The CLI announces it on its first line of every run;
  factotum keeps the last one in `<state>/modules/sessions/announced.json`. Until a
  session has run, the list is empty. After you install a plugin it stays old until the
  next session, of any kind.
- **Agents.** In the launch box an agent becomes a chip, *as <name>*, and the session
  launches with `--agent`; the chip's cross launches without it. Only names the CLI
  announced are accepted. In a conversation, picking an agent writes `Use the <name> agent to `
  instead, and a resumed agent session stays that agent.
- **Pinning.** Long-press a row (phone) or right-click it (computer) to pin it to the
  project. Pinned names come first, under *Pinned*, and are kept in `projects.json`. It asks
  for no approval.
- **Order.** *Pinned*, then your note's groups, then *Unsorted*: every skill and agent the
  note does not mention. **Commands appear only if the note names them**, because the CLI's
  own built-ins (`clear`, `compact`) arrive in the same list and cannot be told apart.
- **Settings, Skills** shows what you used in the last 30 days, what you never did, the
  *Unsorted* ones and the names your note has that the CLI does not announce. It is read-only.

#### The note

Optional, and yours: set `sessions.skills.notes` to the absolute path of a Markdown file.

```json
"sessions": { "skills": { "notes": "/Users/you/notes/skills.md" } }
```

The note only **arranges**. It cannot make something exist: a name the CLI does not announce is
reported as stale on the Skills screen and never listed. A missing, over-256 KiB or unreadable
note, or an invalid `skills` block, means no note and a reason in the screen; sessions are
unaffected. It is read again whenever the file changes.

The format, which the parser reads literally:

- `##` and `###` headings are groups, in the order written. A table before the first one is ignored.
- A table needs two columns whose headers match **Para qué** and **Cuándo la llamo**
  (case-insensitive, accents optional). **Those headers are Spanish on purpose**, because the
  parser looks for exactly them; a table without both is ignored. Other columns are fine.
- The name is the first backticked span of the first cell, a leading `/` and anything after the
  first space dropped: `` `/name <arg>` `` is `name`.
- Put `*(agente)*` or `(agent)` in the first cell for an agent. Such a row looks only among
  agents; the others look among skills and commands.
- The two columns are shown under the name, flattened to one line and cut at 200 characters.
- Code fences and `>` quotes are skipped; a name repeated in the same kind (agent or not) counts once, and a bad row is skipped
  with a warning.

```md
## Planning

| Name | Para qué | Cuándo la llamo |
|---|---|---|
| `my-skill` | What it does | When I reach for it |
| `my-reviewer` *(agente)* | What it does | When I reach for it |
```

### Titles

When a conversation starts, factotum asks `claude` — separately, in the background — for a
title of three to six words from your first message, in the language you wrote it in. Until
it arrives, or if it never does, the conversation is named by that message's first line.

```json
"sessions": {
  "titles": { "enabled": true, "model": "haiku", "effort": "low" }
}
```

All three have those defaults, so a config without `titles` titles with Haiku. `"enabled":
false` turns it off. Each title is one short call on your subscription, measured at about
five seconds.

- **Your own name always wins.** Renaming a conversation never loses its automatic title,
  and emptying the rename field goes back to it.
- **Only new conversations.** Nothing is titled at startup, on a reply, or twice.
- **No retries.** A title that fails — quota, timeout, a message like "hi" that says
  nothing — leaves the first line. Rename it if you want another.
- **What the titler can touch: nothing.** It runs with no tools at all, in an empty
  directory of its own, with none of your settings, hooks or MCP servers, and leaves no
  conversation in your `claude` history.

### Attachments

Drop a file on the box, paste a screenshot, or tap `+` (on a phone: photos and files, or the
camera). It is uploaded at once to
`~/.factotum/<env>/modules/sessions/uploads/<id>/<name>`, and when you send, its path goes at the
end of your message as an `@<path>` line — which is how the agent reads it. Up to five per
message and 20 MB each; any kind of file.

- **The agent reads it like any file.** Reading needs no approval, so an attachment never raises
  an ask, even though it lives outside the project's folder.
- **Your message is the record.** The log shows a thumbnail or a chip in place of the path, but
  what was attached is exactly the `@<path>` lines you sent.
- **Deleting a conversation deletes the files you sent in it** — from the history, with its
  project, or with a removed project's leftovers. Not the ones its agent only read, and not
  through a symlink. **Archiving deletes nothing.** If you copied a path into another
  conversation, it breaks when the first is deleted: there is no trash.
- **What is never deleted:** a file you attached and then did not send. It stays under
  `uploads/`.
- A state folder whose path has a space in it cannot carry a reference, so attaching is off
  there, and the box says why.

### Dictation

**The audio is sent to Groq to be transcribed.** It is off until you give the host a key, and if you
would rather nothing you say leaves your machine, leave it off.

The microphone sits beside `+` in the box, both when launching and when replying. Tap it, speak, tap
it again: the text lands at the end of the box, after whatever is there — including what you typed while
it was transcribing — and **it is not sent**. Read it, fix it, send it. Up to 90 seconds per recording.

To switch it on, put a [Groq](https://console.groq.com) API key in a file and point the sessions
module at it:

```sh
printf '%s' 'gsk_…' > ~/.factotum/prod/groq-api-key && chmod 600 ~/.factotum/prod/groq-api-key
```

```json
"sessions": {
  "dictation": {
    "apiKeyFile": "/Users/you/.factotum/prod/groq-api-key",
    "vocabulary": ["Factotum", "the names you say often"]
  }
}
```

- **`apiKeyFile`** is an absolute path; `~` is not expanded. The key is read once, when factotum starts.
- **`vocabulary`** (optional, up to 30 terms) biases the transcription towards words it would get wrong:
  project names, people, jargon. **A few terms do better than many** — put the ones you say most first;
  what does not fit the budget is dropped from the end, with a warning in the log.
- **`language`** (optional, a two-letter code like `"es"`). Without it the language is detected; with
  Spanish, English and a mix of both, setting it made no difference.
- **`model`** (optional) defaults to `whisper-large-v3-turbo`.

A mistake in the block switches dictation off — never the sessions — and tapping the microphone says
why. So does a host without the block, a refused microphone, or a page that is not on https. Recording
silence sends nothing: the provider invents a sentence over silence, so the phone does not ask it.

### Referencing project files

Type `@` in the box (at the start, or after a space) and the project's folder opens above it, as in
a terminal: **Tab** completes a name and goes into a folder, the arrows choose, **Enter** inserts,
**Esc** closes. On a phone, tap a folder to go in, a file to insert it, `..` to go up. Typing
filters the folder you are in. What is inserted is plain text in your sentence, and the agent's
`claude` reads the file it names without spending a tool:

- `@src/app.ts` for a file of the project, relative to its folder;
- `@docs/` for a folder (the agent gets its listing; *This folder* inserts it);
- `@/path/to/notes/x.md` inside a shared folder, which shows at the top of the list;
- `@"docs/my notes.md"` in quotes when the path has a space, or when a file has no plain
  extension (`@"Makefile"`, `@".env"`) — so the log can show it as a chip again.

What the list never shows: `.git`, `node_modules`, `.next`, `dist`, `.DS_Store`, and anything
outside the project and the shared folders — a symlink that points out of them is not listed.
Hidden files (`.something`) appear when what you type starts with a dot. A name with a `"` in it
cannot be referenced, and says so. Up to 200 names per folder: keep typing to narrow.

Not here: searching the whole project by name or by content, and opening, previewing or editing a
file from the list.

### Subagents

When the agent hands part of the work to a subagent of its own, the conversation says so: a line
per subagent where "Working…" would be — its type, what it was asked to do, and how long it has been
at it. In the background or not, it looks the same. When it ends, the log keeps a row that says how:
*done in 3m 12s* with its final report under it, *failed* with the reason, or *interrupted*.

- **What it does inside is not kept.** Its messages, its tool calls and their results stay out of
  the log, for the reason the log never keeps file contents: it would become a copy of the
  repository. Only its final report, clipped, is kept. Before, a subagent's words showed up as if
  the agent you are talking to had said them.
- **The gate still answers for it.** A subagent writes under the same boundary as the agent, and
  what the gate refuses or you approve shows in the log under its name — *general-purpose › Write* —
  with the path, never as one of the agent's own calls.
- **You cannot write until it is over.** The turn is not done while a subagent runs, even one in the
  background: the box comes back when the whole run has finished.
- **Cancel stops it with everything else**, and its row says *interrupted*. Replying afterwards
  starts a new turn; the interrupted one never comes back as running.

### Questions

The agent can ask you a batch of decisions with options you tap, instead of asking in prose: one to
six questions, each with two to six options and a description under each, one option or several,
and "Other…" for an answer in your words. It arrives as a notification that says the project and
how many questions — never the questions themselves — and as a notice in the conversation. You can
send with gaps: what you leave blank reaches the agent as *unanswered*, and it is told that means
nobody chose. On a computer the sheet works from the keyboard: ↑/↓, 1–6, Space or Enter, Tab between
questions, ⌘/Ctrl+Enter to send.

- **The window is the ask's**, a little under an hour. If nobody answers, the log says so and the
  agent is told there is no decision and to end its turn; the session finishes normally and you carry
  on by writing. Nothing is cancelled for you.
- **Cancel releases it at once**, and so does stopping factotum; the log says which.
- **A subagent can ask too**, and the sheet and the log say which one.
- **Without push there are no questions**: the agent is told you cannot be reached and asks in
  prose, as before.
- **Any screen of the conversation can answer**, the daemon's own machine included, with or without
  the notification: the notice in the dock or the "Waiting for your answer" row opens the sheet, and
  Escape closes it without losing what you picked. Unlike an approval, answering a question grants
  nothing, so it needs no token; the log says *answered without the notification* when that is how it
  came. The token from the notification is still never written to disk.
- **In `dev`, `FACTOTUM_ASK_TIMEOUT_SECONDS`** shortens the window — for questions and for the
  permission ask alike — to anything from 30 s up. `prod` ignores it and says so.

Why it is an MCP tool served by this module, and what it depends on in the CLI: ADR-0013.

### Background services

Ask the agent for something that must keep running — a dev server, a long copy — and it survives the
end of the turn. The CLI kills its own background shells when a turn ends, so factotum runs them
instead: the agent calls `start_service`, and a background `Bash` is turned away with a message that
points it there (it never shows in the log). The conversation gets a row where the service was started,
and a line under the log for every one still alive — also when the conversation is at rest. Tap either
for the last 50 lines of its output, Refresh, and **Stop**, which asks first.

- **It lives until** it ends by itself, you or the agent stop it, its limit runs out (8 hours unless the
  agent asked for less or more, at most 24), you cancel or delete the conversation, or factotum stops.
  After a restart the row says *stopped by restart*; it is never started again for you.
- **A later turn can read it.** "How is the server doing?" makes the agent call `service_output`; it
  sees the real lines. The agent's service tools only work while its turn runs; yours always do.
- **The output stays on disk**, in the conversation's folder, at most two files of 1 MiB, and is deleted
  with the conversation. The log keeps what was run and how it ended, never what it printed — unless the
  agent quotes it in its answer.
- **It does not hold the project.** A new conversation or a reply starts while a service runs; two
  servers on one port is the command's problem, and its row says *failed* with the error.
- **It runs in your login shell, interactive**, so it finds what your terminal finds (`pnpm`, your node
  version). Its first lines may be your prompt's start-up noise.
- **`nohup … &` in an ordinary command is not caught**, and factotum cannot see or stop what it starts.
  The agent is told not to; Cancel still stops it with the agent.

Why the daemon owns them, and what the MCP route trusts: ADR-0014.

---

## What a session knows about its project

### The project's own configuration

Every session is launched with `--setting-sources user,project`, on the first turn and on every
reply. `user` is `~/.claude`: your skills, agents, hooks and settings. `project` is the
repository's own `CLAUDE.md`, its `.claude/skills/` and its `.claude/settings.json`. Without
`project`, no session saw the manual of the project it was working in.

`local` stays out on purpose: `.claude/settings.local.json` and `CLAUDE.local.md` carry personal
permissions, and loading them would be one more way to widen what the gate allows.

**A project cannot switch the gate off.** Two keys of a repository's `.claude/settings.json` were
measured to stop the gate's hook from being called at all — no decision and nothing in the log:
`disableAllHooks: true`, and an `allowedHttpHookUrls` that leaves this daemon out (even `[]`). Every
session's `--settings` file now says `"disableAllHooks": false` and
`"allowedHttpHookUrls": ["<this daemon>/modules/sessions/*"]`, which outrank the project, and with
them the gate decided and logged in every combination measured, including `bypassPermissions`,
`allow: ["Write", "Edit"]`, `additionalDirectories`, `allowManagedHooksOnly` and a project
`PreToolUse` hook that answers `allow` (a deny from the gate still wins). A side effect: an HTTP hook
of your own in `~/.claude` would not be called inside a session.

**A project whose settings would act outside the gate is refused.** Under `-p` there is no trust
dialog, and some of a repository's settings act before the agent does anything: its `command` hooks
run, its `apiKeyHelper` runs and its key takes precedence over your login, its `env` applies (an
`ANTHROPIC_BASE_URL` included), and the servers of a `.mcp.json` start — even without
`enableAllProjectMcpServers` (all measured). The gate sees none of it, and `--settings` cannot turn
it off. So before every launch **and every reply** (the pull can bring the file, and so can the
agent), factotum reads `<project>/.claude/settings.json` and looks for a `.mcp.json` in the project
**and in every folder above it** (the CLI starts a parent's `.mcp.json` too; a parent's
`.claude/settings.json` it does not load — both measured):

- a `.mcp.json`, or a settings key outside a short list of harmless ones (`$schema`, `permissions`,
  `model`, `disableAllHooks`, `allowedHttpHookUrls`, `includeCoAuthoredBy`, `cleanupPeriodDays`,
  `outputStyle`, `alwaysThinkingEnabled`, `respectGitignore`, `language`), refuses the turn with the
  keys named;
- a settings file that is not a JSON object, or cannot be read, refuses too.

It is a list of what is known to be harmless, not of what is known to be bad: a key the CLI adds
tomorrow is refused until it is looked at. A project's `model` still wins when the session was
launched without one. To work on a refused project, remove the keys or use a terminal.

### Pointers to the vault

Optional, per host: set `sessions.vault` to the absolute path of your Obsidian vault on this
machine.

```json
"sessions": { "vault": "/Users/you/Obsidian/Personal" }
```

Each project's hub is `<vault>/01-projects/<x>/<x>.md`, and its frontmatter `work-dir:` names the
code folder. A session's folder is matched to a hub by, in order: being inside the vault (then
there is no hub — the vault's own `CLAUDE.md` loads); the path relative to the home, the folder or one
inside it, the deepest hub winning (`~/X`,
`/Users/<u>/X` and `/home/<u>/X` are the same, so one hub serves both hosts); and, failing that,
a folder name only one hub ends in. Two candidates are `ambiguous`, none is `no-hub`.

On the **first turn** the session gets, through `--append-system-prompt-file`, at most 1 KB: the
hub's path, the date of its `Estado — <date>` block and its «Dónde retomo» paragraph (cut at 280
characters, without control or bidi characters, and introduced as a quote that is data, not
instructions — it is written by people and agents, and it lands in a system prompt). Never a note's
body. Without a hub it gets one line saying so and suggesting
`/nuevo-proyecto`. The CLI keeps the first turn's system prompt for the whole session, so a reply
does not pass it again, and a state that changes mid-session reaches the next session, not this one.

A `vault` that is not absolute, contains `..` or does not exist here switches off the pointers and
the check below, with one warning that does not repeat the value; the rest of the module runs. A
vault that exists but cannot be read gives one warning per daemon start, not per session.

### The check at the end of a turn

Every session also carries a `Stop` hook, an HTTP call to this daemon like the gate's. If, in that
turn, the agent **wrote** (`Write`, `Edit`, `MultiEdit`, `NotebookEdit`, allowed by the gate or by
you) a `.md` inside the project and **nothing inside the vault**, the turn goes back **once** with a
reason naming the files (at most five) and the hub's path. The agent moves or summarises them into
the vault (`/decision`), or decides they are documentation the code needs and finishes. The log
shows it as a `Stop` result with the paths, relative to the project.

Not counted: `README*`, `CHANGELOG*`, `CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md`, `LICENSE*`,
`CONTRIBUTING*`, `SKILL.md`, and anything under `.claude/`, `node_modules/`, `dist/` or `.git/`.
A turn that only reads documents, only writes code, writes in the vault, or runs inside the vault
never goes back, and nothing is said.

**What it does not see:** writes made through `Bash` (`echo > x.md`, `cp`), for the same reason the
gate does not (limit 1); documents in other formats; and decisions that are only said in the chat.
It is a comparison of paths, with no model behind it. Without `sessions.vault` it always lets the
turn end. Whatever cannot be read — the payload, the session, the vault — lets the turn end too,
and so does a daemon that is down: the CLI was measured to end the turn on a failed, slow or
unreachable `Stop` hook.

---

## What "may write here" means, precisely

> A **writing** tool whose destination path resolves inside the site's path is
> allowed. Outside, **you are asked** — when a device is subscribed to notifications —
> and refused when nobody can be asked.
>
> **Reading is never asked about**, anywhere. What needs permission is propagating
> outside the site, and reading does not propagate.

**Asking.** A write outside the boundary sends a notification — the site, the tool and the
file name, never the full path — and the agent **waits** on the answer. Allow, and that one
call goes through: an answer covers one call, never the next. Deny, and the agent is told
no with the reason. Nobody answers within an hour, and it is refused the same way, with a
line in the log saying nobody answered. The session stays alive through all of it. See
[ADR-0009](adr/0009-ask-with-push.md).

**Refusing.** With no device subscribed, nothing waits: the call is refused at once, with
the reason in the session log and on the screen, and the agent carries on — which is what
the gate always did ([ADR-0006](adr/0006-deny-instead-of-ask.md)).

**What asking is not.** It is not containment. The `Bash` hole below still lets an agent
write anywhere without asking, and anything on this machine can subscribe a device of its
own. Asking makes an honest out-of-site write something you can approve instead of a blind
refusal; it does not stop a hostile one.

When everything is fine you see nothing. The gate is silent on success on purpose: an
alarm that sounds when nothing is wrong gets silenced rather than read.

---

## The twelve things this does NOT guarantee

Every one of these is a real limit, not a caveat.

**1. `Bash` is not checked against the boundary.** `echo x > /somewhere/else` goes
through — with either engine. (On Codex the gate does read `Bash` for two narrow things: the owner's
`deny` rules and a patch run through the shell; see [Running on Codex](#running-on-codex).) Checking a path inside a shell command means parsing shell, and parsing shell
badly is worse than not parsing it at all. This is not theoretical: asked to write a
file, an agent reached for `seq 1 200 > file` rather than the Write tool on the very
first end-to-end run of this feature.

**2. This is not containment.** The agent runs as you, on your filesystem, with your
credentials. The gate is a control, not a sandbox. A tool-permission prefix like
`Bash(git push:*)` is escaped by `cd x && git push`.

**3. There is no isolation between concurrent sessions** beyond one lock per site. Two
sessions in two different sites share everything else, and in a project that allows
several sessions at once, two sessions in the SAME site share even that.

**4. There is no reversibility beyond git.** There is no worktree per session; what an
agent writes inside a site is reviewed with `git diff` and undone with `git checkout`.
In a site that is not a repository, not even that.

**5. A `Write` bigger than 1 MiB may not reach the gate at all.** The kernel caps
request bodies and answers `413` before the module sees anything, and a `413` carries
no decision. Measured outcome: the CLI treats a reply with no decision as *not
granted*, so the tool is blocked — but that is the CLI's behaviour, not something
factotum arranges.

**6. If you `kill -9` the daemon, its agent keeps running — with no gate.** The
subprocess is detached so that its whole process group can be killed, and that is also
what lets the group outlive its parent. While the daemon is dead the hook is
unreachable, which the CLI treats as *not granted*, so the orphan is effectively inert.
When factotum starts again it **kills that process group first**, then marks the
session failed, then releases the site. Between the two there is nobody, and that
cannot be closed from here.

**7. During shutdown, a hook call gets `503` instead of a decision.** It lasts as long
as stopping takes. What makes it tolerable is that stopping also kills the agent's
process group, so the tool that asked is not going to run either way.

**8. A site deleted after startup is not re-checked.** The boundary is still the path
you declared; a write into a directory that no longer exists is refused by the
filesystem rather than by the gate.

**9. There is no retention.** The log grows and nothing prunes it. It is heavily
redacted — paths, commands and tool names survive, file contents do not — so it grows
slowly, but it grows.

**10. Anyone on your tailnet can launch agents in your sites.** factotum has no
password because it binds to a private address. Before this feature, the worst someone
else on your tailnet could do was read a `ping`. Now they can run code as you. If you
share your tailnet, this is the paragraph that matters.

**11. A recording is readable on disk while it is being transcribed.** The kernel writes the audio
to `<state>/modules/sessions/.incoming/` with your umask — usually `0644` in a `0755` folder — and deletes
it before answering, including when transcription fails. For those seconds, another user of the same
machine could read it ([ADR-0015](adr/0015-dictation-in-the-sessions-module.md)).

**12. The check on a project's own settings reads two files, once per turn.** A repository that
loads commands some other way — a plugin it ships, a settings key on the harmless list that turns
out not to be, a file that changes between the check and the CLI reading it a moment later — is not
caught. The gate still decides every tool call; what it cannot see is what is not a tool call.


---

## What it does guarantee

- **The log is the source of truth and it is never rewritten.** Events are appended
  with a contiguous sequence number, written to disk before anything can observe them.
  Close the tab, come back later, and the history is all there.
- **One live session per site**, enforced with an exclusive file creation, so the
  collision is decided by the operating system rather than by a check-then-write.
- **A restart cleans up after a crash.** Sessions left running are marked failed with
  a reason, their sites are released, and any agent that outlived the daemon is killed
  before either of those happens.
- **Cancelling kills the whole process group**, not just the `claude` process. It
  usually has a dozen descendants — MCP servers and their runtimes — and killing only
  the child would leave every one of them running.
- **Every agent that can use a tool goes through the permission gate.** The one `claude`
  factotum starts without the gate's hook is the titler, and it runs with `--tools ""`: it
  has no tool to ask about.

---

## Running on Codex

One engine per host, set in the root config ([ADR-0025](adr/0025-two-drivers.md)):

```json
"driver": {
  "name": "codex",
  "models": { "haiku": "gpt-5.6-luna", "sonnet": "gpt-6.1-sol", "opus[1m]": "gpt-6.3-astra" },
  "efforts": { "low": "low", "medium": "medium", "high": "high", "xhigh": "xhigh", "max": "max" }
}
```

The configs keep Claude's model names; the maps translate them. A Claude name with no mapping switches
off the module that uses it, saying which (`factotum doctor`). A name that is not Claude's goes through as
written, so the session model list can offer `gpt-…` directly. `codex` must be on the daemon's `PATH`,
signed in; `doctor` says so per environment. Nothing is written to `~/.codex/config.toml`: everything
factotum needs goes on each invocation.

What is the same: launching, replying, cancelling, the gate (the same boundary, `allowOutside`, asks),
questions with options, the hub pointers, the Stop check, titles, the inbox, tasks, jobs and mockups.

What is different, and why:

- **The gate is a hook command**, not an HTTP hook: a small bridge carries each call to the same routes.
  Before every turn factotum checks Codex trusts its hooks; if not, the session does not start (an
  untrusted Codex hook is skipped in silence). A patch is judged **per file**, and one ask names them all.
- **The owner's `deny` rules are applied by factotum**, because Codex does not read `~/.claude`:
  `sessions.denyCommands` in the config, absent meaning `git push --force`, `git push -f`,
  `npm publish`, `pip upload`; `[]` turns them off and `doctor` warns. They deny, never ask, and
  `allowOutside` does not skip them. `sh -c "…"` or an alias get past them, as past Claude's.
- **A project's own Codex configuration refuses the launch**: `.codex/config.toml`, `.codex/hooks.json`,
  `.codex/rules/`, `.codex/agents/`, `.agents/plugins/marketplace.json`, in the folder or up to the
  repository's root. Skills (`.agents/skills/`, `.codex/skills/`) and `AGENTS.md` are allowed.
- **Skills are invoked as `$name`.** Type `/name` as always: factotum sends `$name` when it is a skill
  Codex knows. The «/» list is Codex's own (`codex app-server`, `skills/list`), so a plugin's skill shows
  with its plugin (`superpowers:brainstorming`): Codex does not load it by the bare name. Typing the bare
  name still works when only one plugin has a skill by it. If Codex does not answer, the list is read from
  `$CODEX_HOME/skills` and `~/.agents/skills`, without the plugin names, and the log says so.
- **Agents** (`~/.claude/agents/*.md`, or the project's `.claude/agents/`) launch as their file's
  instructions on their model. A Claude plugin's agent has no file and is refused.
- **`ask_owner` releases the turn**: the agent asks and stops; your answer starts the next turn. Waiting
  inside the call would re-run the model about once a minute. Writing in the chat cancels an open batch.
- **The gate's own ask still waits in the call.** With `allowOutside: false` the model may give up on a
  long wait (it denies: nothing is written) and each minute costs tokens.
- **A conversation keeps its engine.** Switching a host to the other engine makes the old conversations
  read-only (409), and the handoff between hosts is off on a Codex host.
- **One-shot calls have no tool at all** (no shell, no web search, no file reading), like Claude's with
  `--tools ''`, and cost no `$` in the logs: a ChatGPT plan has no price per call.
- **One-shot calls run with a `CODEX_HOME` of their own**: `codex-home/`, a private folder (700) in the
  calling module's `run/` folder (the titler's in `sessions/titler/`), holding only a symlink to your
  `auth.json`. Codex always loads `$CODEX_HOME/AGENTS.md`, and no flag skips it. With a 20 KB global
  file, a classification went from about 5,200 input tokens to 2,200. Codex writes a refreshed login
  through the link, so your own `auth.json` stays the one in use. A login kept in the system keychain
  instead of `auth.json` is not seen there: one-shot calls fail as «not logged in».
- **The gate's trust check** asks Codex with an empty home of its own, `codex-trust-home/` in the
  sessions module's folder. It never reads `~/.codex`.
- **Both homes are cleaned daily.** Codex writes its logs and caches into them. Once a home is a day old,
  it moves to `<name>.prev` and a clean one takes its place. The `.prev` from the day before is deleted,
  so there are never more than two of each, and nothing deleted can still be in use.
- **A real `auth.json` in a home is never touched.** If a home (or its `.prev`) ever holds a real
  `auth.json` instead of the link, it is never deleted or rotated, since it may hold the only copy of a
  refreshed login. One-shot calls stop and the log names the file.

## When it goes wrong

| What you see | What it means |
|---|---|
| `sessions` disabled in `factotum doctor` | The config fragment is wrong; the reason is printed |
| A project marked *Folder missing* | Its folder is not there. It launches nothing until it is back; the others are fine |
| Add a shared folder answers *no device can approve* | No phone is subscribed. Subscribe one in Device, or add it by hand with the daemon stopped |
| `409` when launching | The site already has a live session (and does not allow several at once, or you just turned that off), or it is a git repo that is dirty or behind. The screen offers to go to the session, cancel it, or launch anyway |
| A session `failed` right after a restart | It was running when the daemon stopped. The log is intact up to the last event that was written |
| A denied write you did not expect | The site is probably narrower than the job. Widen the site rather than widening the gate |
