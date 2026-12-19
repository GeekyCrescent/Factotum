# 25. Two engines: Claude Code or Codex, one per host

**Status:** accepted (2026-12-18). Amends [ADR-0003](0003-claude-cli-not-agent-sdk.md).

## Context

ADR-0003 chose the Claude Code CLI, driven headless, over the Agent SDK: it runs on the subscription
you already have. That reasoning holds for any agent CLI that runs on a subscription, and the owner
wanted to move to OpenAI's Codex CLI on a ChatGPT plan without losing what factotum does: sessions from
the phone, the permission gate, questions with options, titles, the inbox, tasks, jobs and mockups.

Every behaviour of Codex this depends on was measured on `codex-cli 0.177.4` before it was built on;
the measurements live with the spec (`2026-12-15-codex-como-motor`, tasks §M).

## Decision

**A driver per host**, chosen by the root config's `driver` (`claude` when absent), and **one adapter per
CLI** behind one interface (`packages/sessions/src/drivers/`). `driverFor` is the only switch on the
name. Everything that knows a CLI's flags, its stream, its gate or its one-shot calls is in its driver.

The choice is DATA in core (`DriverChoice`), carried to the five modules that call a CLI as a new
optional field of `ModuleContext` (`driver`) and of `RegistryDeps` — the registry is handed this one
piece of the root config, already validated, and decides nothing with it. A module passes it to its
package's factory; it never resolves it (modules still depend on core only). In every `*Setup`/`*Deps`
it is REQUIRED, so forgetting it fails to compile instead of running Claude on a Codex host.

Model and effort names stay Claude's in every config; `driver.models` and `driver.efforts` translate
them for Codex. An alias with no mapping switches off the module that uses it (ADR-0004), naming it.

## How Codex is driven

- **Sessions:** `codex exec --json` and `codex exec resume <thread>`, prompt on stdin, the model and
  effort on every turn (the thread does not keep them), the hub text as `developer_instructions` on the
  first turn only. The thread id is read from the stream and kept in `meta.json`.
- **Everything per invocation, by `-c`:** the gate's hooks, their trust (`hooks.state`, with the hash
  `codex app-server` reports), the MCP server, the sandbox and the approval policy. Nothing is ever
  written to `~/.codex/config.toml`. `-c` is marked «Deprecated» in 0.177.4: `doctor` and this ADR are
  where a change is noticed first.
- **No sandbox, as with Claude (P4: parity).** `-s danger-full-access`, approvals `never`. The gate is the
  control, exactly as it is for Claude today.
- **One-shot calls** (titles, inbox, tasks, jobs) are read-only, ephemeral, without the owner's config,
  with a minimal prompt (−60 % tokens) and NO tool that reaches anything: no shell, no web search, no
  file reading. That last one came from a security review: the minimal prompt first left web search on,
  and a mail giving orders could have opened a URL carrying the rest of a batch. They also run with a
  `CODEX_HOME` of their own holding only a symlink to the owner's `auth.json`: `--ignore-user-config`
  does not keep out the global `AGENTS.md`, which more than doubled every call's input.
- **Structured output is strict on Codex:** every property must be required, so optional ones are sent
  nullable and their `null` dropped on the way back; each package validates with its own schema.

## The gate on Codex

Codex runs only `command` hooks, so a fixed bridge (`gate-bridge.ts`, run with this daemon's `node`)
carries each `PreToolUse` and `Stop` to the same routes Claude's HTTP hooks use. Three measured facts
shape it:

- Codex **fails open** by default (timeout, exit 1, a killed hook). The handler carries
  `onFailure="block"`, which closes all of those but one: exit 0 with stdout that is not JSON. So the
  bridge writes stdout once, at the end, a whole JSON deny or nothing; every failure exits 2 with a
  reason on stderr.
- Codex **refuses `permissionDecision: "allow"`** as invalid: allowing is exit 0 with no output.
- An **untrusted hook is skipped in silence.** `preflight` checks the hooks come back `trusted` before
  every launch and reply, and a Codex turn with no gate flags is refused, whatever said it was ready.

`apply_patch` is split into one `Write`/`Edit` per file, so the gate judges each file with the rules it
already had; one ask names them all. The patch parser is strict — any line it might read differently
from Codex refuses the patch — after a review found an indented header and a fake `*** End Patch` could
hide a write. Codex's own subagents go through the same hooks (measured).

## What this reverses, in part

`decide.ts` and ADR-0014 declined to parse shell: «parsing shell badly is worse than not parsing it».
With Codex, the gate now reads `Bash` in two narrow places, because Codex does not read `~/.claude`:

- **The owner's `deny` rules** (`git push --force`, `git push -f`, `npm publish`, `pip upload`, from the
  sessions config's `denyCommands`; `[]` turns them off and `doctor` says so). Whole words as Claude
  measures them, compound commands split, a few cheap wrappers stripped. Not stronger than containment:
  `sh -c "…"` or an alias still get past, as they get past Claude's.
- **A patch run through the shell** (`apply_patch <<'EOF'`) is judged by its paths, and one that cannot
  be read is refused.

Paths written by `Bash` are still not checked, for either engine (`docs/running-agents.md`, limit 1).

## What Codex does not do here (yet)

- The handoff between hosts is off on a Codex host: its conversations live in `~/.codex`. A host never
  installs a conversation of the other CLI, and a conversation of the other CLI is read-only (409).
- `ask_owner` RELEASES the turn with Codex (waiting re-runs the model about once a minute): the answer
  resumes the thread. The gate's own ask still holds, and the model may give up on a long one.
- A Claude plugin's agents (`plugin:name`) have no file to give Codex. Porting the owner's skills,
  rules, MCP servers and hooks to Codex is its own spec.

## Consequence

factotum requires `claude` **or** `codex` on the `PATH`, signed in, as its config says. `doctor` checks the
engine of each environment. With `driver` absent nothing changes.
