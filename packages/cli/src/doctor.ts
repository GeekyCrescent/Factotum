/**
 * `factotum doctor` — the first thing to ask for when someone reports a problem.
 *
 * It never starts a daemon. But if one is already running for this environment it
 * asks it which modules ended up disabled, because that state exists only in the
 * live process: persisting it to a file so doctor could read it would create a
 * second source of truth that goes stale the moment the daemon restarts.
 *
 * DOCTOR NEVER THROWS. Every external thing it touches — the config file, the
 * `tailscale` binary, the network interfaces, the daemon itself — is reported on
 * rather than relied upon. A diagnostic tool that crashes on the broken machine is
 * the one place a crash is least affordable.
 */

import { readFile } from 'node:fs/promises'
import { version as nodeVersion } from 'node:process'
import {
  BootError,
  describePolicy,
  inspectPush,
  localUrl,
  machineName,
  MAX_SUBSCRIPTIONS,
  PEER_PROBE_TIMEOUT_MS,
  moduleStateDir,
  policyFor,
  resolveListen,
  statePaths,
  type Interfaces,
  type StatePaths,
} from '@factotum/kernel'
import { driverFor } from '@factotum/sessions'
import { ENVIRONMENTS, rootConfigSchema, type Environment, type DriverName } from '@factotum/core'
import { readRegistry, registryFile } from '@factotum/modules'
import { reportHandoff } from './doctor-handoff.ts'
import {
  execRunner,
  httpsPort,
  readServeStatus,
  sameBackend,
  serveCommand,
  type Runner,
} from './tailscale.ts'

export interface DoctorDeps {
  readonly home?: string
  readonly out?: (line: string) => void
  readonly fetch?: typeof globalThis.fetch
  /** Injected so tests do not require `tailscale` or `claude` to be installed. */
  readonly run?: Runner
  /** Injected so the `listen.interface` case does not depend on the test machine. */
  readonly interfaces?: Interfaces
  /** The environment git runs with: tests give an empty global config. */
  readonly gitEnv?: NodeJS.ProcessEnv
}

export async function doctor(deps: DoctorDeps = {}): Promise<number> {
  const out = deps.out ?? ((line: string) => console.log(line))
  const doFetch = deps.fetch ?? globalThis.fetch
  const run = deps.run ?? execRunner

  out(`node          ${nodeVersion}`)

  for (const env of ENVIRONMENTS) {
    await reportEnvironment(env, statePaths(env, deps.home), out, doFetch, run, deps.interfaces, deps.gitEnv)
  }

  return 0
}

/**
 * Uses the injected runner like everything else here. It used to hold its own
 * module-level `promisify(execFile)`, which returns `{ stdout, stderr }` and is not
 * the same shape — so leaving it would have meant `doctor.test.ts` still required
 * `claude` on the PATH, and the coverage criterion would not have been reachable
 * deterministically on any machine.
 */
async function claudeStatus(run: Runner): Promise<string> {
  const result = await run(driverFor({ name: 'claude' }).bin, ['--version'])
  if (result.code === 0) return `${result.stdout.trim()}  (on PATH)`
  return 'NOT FOUND on PATH — factotum can configure itself without it, but it is the engine'
}

/**
 * The CLI THIS ENVIRONMENT runs (spec 2026-12-15-codex-como-motor, D9): dev and prod may differ, so it is
 * read per config, not once. Codex: its version and whether it is logged in (A1: `codex login status` exits
 * 0 when it is, 1 when not).
 */
async function engineStatus(driver: DriverName, run: Runner): Promise<string> {
  if (driver === 'claude') return `claude — ${await claudeStatus(run)}`
  const bin = driverFor({ name: 'codex' }).bin
  const version = await run(bin, ['--version'])
  if (version.code !== 0) return 'codex — NOT FOUND on PATH: every session and AI call of this environment fails'
  const login = await run(bin, ['login', 'status'])
  const said = login.code === 0 ? 'logged in' : 'NOT LOGGED IN — run `codex login`'
  return `codex — ${version.stdout.trim()}, ${said}`
}

/** The owner's deny rules switched off with Codex: said, because then nothing stops a `git push -f` (D5b). */
function denyWarning(driver: DriverName, modules: Readonly<Record<string, unknown>>): string | undefined {
  if (driver !== 'codex') return undefined
  const sessions = modules['sessions'] as { denyCommands?: unknown } | undefined
  return Array.isArray(sessions?.denyCommands) && sessions.denyCommands.length === 0
    ? 'OFF — sessions.denyCommands is []: with Codex nothing stops git push -f or npm publish'
    : undefined
}

async function reportEnvironment(
  env: Environment,
  paths: StatePaths,
  out: (line: string) => void,
  doFetch: typeof globalThis.fetch,
  run: Runner,
  interfaces: Interfaces | undefined,
  gitEnv?: NodeJS.ProcessEnv,
): Promise<void> {
  out(`[${env}]`)

  let raw: string
  try {
    raw = await readFile(paths.config, 'utf8')
  } catch {
    out(`  no config at ${paths.config} — run \`factotum init --env ${env}\``)
    out('')
    return
  }

  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch (error) {
    out(`  config at ${paths.config} is not valid JSON: ${(error as Error).message}`)
    out('')
    return
  }

  const parsed = rootConfigSchema.safeParse(json)
  if (!parsed.success) {
    // THE PATH, not just the message. This spec invalidates every config written
    // before it, so the common failure is a missing `publicOrigin` — and zod's
    // message for that is "Invalid input", which names nothing. Measured: the issue
    // arrives as { path: ['publicOrigin'], … }.
    const issue = parsed.error.issues[0]
    const where = issue?.path.join('.') ?? ''
    const at = where === '' ? '' : ` at \`${where}\``
    out(`  config at ${paths.config} does not validate${at}: ${issue?.message ?? ''}`)
    out('')
    return
  }

  const { listen, modules, peers, publicOrigin } = parsed.data
  const driver = parsed.data.driver?.name ?? 'claude'
  out(`  config      ${paths.config}`)
  out(`  public      ${publicOrigin}`)
  out(`  engine      ${await engineStatus(driver, run)}`)
  const deny = denyWarning(driver, modules)
  if (deny !== undefined) out(`  deny rules  ${deny}`)

  const enabled = Object.entries(modules).filter(([, entry]) => entry.enabled).map(([id]) => id)
  out(`  enabled     ${enabled.length === 0 ? '(none)' : enabled.join(', ')}`)
  out(`  projects    ${await describeRegistry(registryFile(moduleStateDir(paths, 'sessions')))}`)

  // Resolve the bind the same way `boot` does, including the `listen.interface`
  // case, which doctor used to skip entirely. `resolveListen` THROWS a BootError —
  // for an address no interface has, as well as for an unknown interface — and that
  // is exactly the situation where a diagnosis is most wanted, so it is caught.
  let resolved: { address: string; port: number } | undefined
  try {
    const r = resolveListen(listen, interfaces)
    resolved = { address: r.address, port: r.port }
    out(`  listen      ${r.address}:${r.port}${r.from.kind === 'interface' ? ` (via ${r.from.name})` : ''}`)
  } catch (error) {
    const declared = listen.address ?? `interface ${listen.interface ?? '?'}`
    out(`  listen      ${declared}:${listen.port} — CANNOT RESOLVE`)
    out(`              ${error instanceof BootError ? error.message : String(error)}`)
  }

  if (resolved === undefined) {
    // Without a resolved bind there is no honest rescue route to print, and nothing
    // can be listening on an address no interface holds, so probing would only buy
    // a timeout. The public origin is still worth showing.
    out(`  origins     ${publicOrigin} (publicOrigin)`)
    await reportPeers(peers, out, doFetch)
    out('')
    return
  }

  const policy = policyFor({
    publicOrigin,
    address: resolved.address,
    port: resolved.port,
    extraOrigins: listen.extraOrigins,
  })
  out('  origins     ' + describePolicy(policy).join('\n              '))

  await reportServe(env, publicOrigin, localUrl(resolved.address, resolved.port), out, run)
  await reportLive(localUrl(resolved.address, resolved.port), out, doFetch)
  await reportPush(publicOrigin, paths, out)
  await reportPeers(peers, out, doFetch)
  // The handoff (spec 2026-10-07-dos-hosts, criterion 35): remotes, ignore rules, abort-failed.
  const sessionsDir = moduleStateDir(paths, 'sessions')
  await reportHandoff({ stateDir: sessionsDir, registry: registryFile(sessionsDir), peers, out, fetch: doFetch, ...(gitEnv !== undefined ? { gitEnv } : {}) })

  out('')
}

/**
 * Whether `tailscale serve` is putting TLS in front of THIS daemon.
 *
 * NOT CHECKED IN `dev`, and that is a decision rather than an omission. A machine has
 * one MagicDNS name and `serve` puts 443 in front of one backend, so the secure
 * context belongs to prod — dev's `publicOrigin` is its own loopback origin. Since
 * this function walks both environments, checking dev would report "serve is not
 * serving what the config says" on every run, for ever. A warning that is always
 * wrong is a warning that gets ignored, which is the failure this is avoiding.
 */
async function reportServe(
  env: Environment,
  publicOrigin: string,
  bindOrigin: string,
  out: (line: string) => void,
  run: Runner,
): Promise<void> {
  if (env === 'dev') {
    out('  serve       not checked in dev — the secure context is prod\'s')
    return
  }

  const status = await readServeStatus(run, publicOrigin)
  // The command must point at the BIND, not at the public origin. Composing it by
  // rewriting publicOrigin's scheme produced `http://127.0.0.1:<hostname>`, which
  // compiled, passed the test that only looked for "NOT SERVING", and would have
  // failed the moment anyone pasted it. Found by running doctor, not by reading it.
  const command = serveCommand(publicOrigin, bindOrigin)

  if (status.kind === 'unknown') {
    out('  serve       UNKNOWN — the `tailscale` command did not answer')
    out('              factotum still runs; the client is reachable at the bind above')
    return
  }
  if (status.kind === 'not-serving') {
    out('  serve       NOT SERVING — nothing is terminating TLS in front of factotum')
    out(`              ${command}`)
    return
  }

  if (status.servedOrigin !== publicOrigin) {
    // The mismatch worth naming: both strings are printed, because this is the
    // family of failure where they look the same and are not. publicOrigin's port
    // holds no handler (it would have been chosen), so the command replaces nothing.
    out(`  serve       MISMATCH — serving ${status.servedOrigin ?? '(nothing)'}`)
    out(`              but publicOrigin is ${publicOrigin}`)
    out(`              ${command}`)
  } else if (!sameBackend(status.target, bindOrigin)) {
    // publicOrigin IS served — by something that is not this daemon. Printing the
    // command here is how another service on this machine lost its 443: pasting it
    // replaces that handler. So no command, and the way out instead.
    out(`  serve       TAKEN — ${publicOrigin} -> ${status.target ?? '?'}, not this daemon (${bindOrigin})`)
    out(`              running serve on port ${httpsPort(publicOrigin)} would REPLACE that handler.`)
    out(`              give factotum a free port instead, e.g. publicOrigin https://${new URL(publicOrigin).hostname}:8443`)
  } else {
    out(`  serve       serving ${status.servedOrigin} -> ${status.target ?? '?'}`)
  }

  out(`  funnel      ${status.funnel ? 'ON — THIS DAEMON IS EXPOSED TO THE INTERNET' : 'off'}`)
  if (status.funnel) {
    out('              the origin policy stops another browser, not `curl`.')
    out(`              turn it off with: tailscale funnel --https=${httpsPort(publicOrigin)} off`)
    // Measured: `funnel … off` leaves `{}` — not just factotum's handler, all of them.
    out('              NOTE: that also removes the whole serve config —')
    out('              every serve handler on this machine, other services included.')
    out('              Save `tailscale serve status --json` first, and re-add each one after.')
  }
}

async function reportLive(
  url: string,
  out: (line: string) => void,
  doFetch: typeof globalThis.fetch,
): Promise<void> {
  try {
    const response = await doFetch(`${url}/modules`, { signal: AbortSignal.timeout(2_000) })
    const body = (await response.json()) as {
      modules: { id: string; status: { kind: string; reason?: string } }[]
    }
    const broken = body.modules.filter((m) => m.status.kind === 'disabled')
    out(`  daemon      running at ${url}`)
    if (broken.length === 0) {
      out('  disabled    none')
      return
    }
    for (const module of broken) out(`  DISABLED    ${module.id}: ${module.status.reason ?? ''}`)
  } catch {
    out(`  daemon      not running (so which modules are disabled cannot be known)`)
  }
}

/** The same sentence as the client's Device page: a pending keeps its token on the device (ADR-0010). */
const SAME_MACHINE_WARNING =
  'A browser on this machine should not subscribe: pending approvals are kept on the device, and an agent here can read them.'

/**
 * Three states, and the middle one is NOT a problem: keys and no devices is how every machine
 * looks before the app is opened on a phone. Saying it as a warning would teach the owner to
 * ignore this line.
 *
 * READ-ONLY. `inspectPush` creates nothing — a diagnostic that generated a key pair would change
 * the thing it reports on. And it prints a count, never a key or an endpoint (criterion 3).
 */
async function reportPush(publicOrigin: string, paths: StatePaths, out: (line: string) => void): Promise<void> {
  if (!publicOrigin.startsWith('https:')) {
    out('  push        unavailable: no secure context here, so no browser can subscribe')
    return
  }

  const inspection = await inspectPush(paths.push)
  switch (inspection.kind) {
    case 'no-keys':
      out('  push        not set up yet — the daemon creates a key pair on its next start')
      break
    case 'unusable':
      out(`  push        OFF — ${inspection.reason}`)
      break
    case 'ready': {
      const n = inspection.subscriptions
      out(
        n === 0
          ? '  push        ready, no devices subscribed — open the app on a phone and turn notifications on'
          : `  push        ready, ${n} device${n === 1 ? '' : 's'} subscribed (at most ${MAX_SUBSCRIPTIONS})`,
      )
      if (n > 0 && inspection.sameMachine > 0) {
        out(`              ${inspection.sameMachine === 1 ? 'one of them is this machine' : `${inspection.sameMachine} of them are this machine`}`)
      }
      // ALWAYS with devices (spec 2026-09-18, design D12): the detection cannot see every case.
      if (n > 0) out(`              ${SAME_MACHINE_WARNING}`)
      if (inspection.warning !== undefined) out(`              ${inspection.warning}`)
      break
    }
  }
}

/**
 * Where the projects live and how many there are (spec 2026-09-29, criterion 7). Read, never
 * written: the daemon is the only writer. Never throws, like everything here.
 */
async function describeRegistry(file: string): Promise<string> {
  const read = await readRegistry(file)
  switch (read.kind) {
    case 'missing':
      return `${file} not created yet — seeded from the config at the next start`
    case 'broken':
      return `${file} is BROKEN, so no project loads: ${read.reason}`
    case 'ok': {
      const skipped = read.skipped.length === 0 ? '' : `, ${read.skipped.length} entr${read.skipped.length === 1 ? 'y' : 'ies'} skipped`
      return `${file}: ${read.registry.projects.length} project(s), ${read.registry.shared.length} shared${skipped}`
    }
  }
}

/** Codes `getaddrinfo` gives a name that does not resolve. EAI_AGAIN is what some Linux resolvers say. */
const UNRESOLVED = new Set(['ENOTFOUND', 'EAI_AGAIN'])

/**
 * Each declared peer (spec 2026-10-07, criterion 35, first bullet): its name as the daemon keys it,
 * and what its `/health` says — asked on its PUBLIC origin, the way the probe and the proxy reach it.
 *
 * THE NAME NOT RESOLVING GETS ITS OWN LINE. Measured on the Mac: with Tailscale DNS off, `*.ts.net`
 * does not resolve, and the probe and the proxy fail without saying why. That has one remedy, so
 * doctor prints it. Any other failure prints its code, never the error's message.
 */
async function reportPeers(
  peers: readonly { readonly origin: string }[],
  out: (line: string) => void,
  doFetch: typeof globalThis.fetch,
): Promise<void> {
  if (peers.length === 0) {
    out('  peers       none — this host runs alone')
    return
  }
  for (const { origin } of peers) {
    out(`  peer        ${machineName(origin)}  ${origin}`)
    out(`              ${await describePeer(origin, doFetch)}`)
  }
}

async function describePeer(origin: string, doFetch: typeof globalThis.fetch): Promise<string> {
  let response: Response
  try {
    response = await doFetch(new URL('/health', origin).href, {
      redirect: 'manual',
      signal: AbortSignal.timeout(PEER_PROBE_TIMEOUT_MS),
      headers: { accept: 'application/json' },
    })
  } catch (error) {
    return describeUnreachable(origin, error)
  }
  if (response.status !== 200) {
    await response.body?.cancel()
    return `NOT ANSWERING — its /health answered ${response.status}`
  }
  const body = (await response.json().catch(() => undefined)) as
    | { version?: unknown; ready?: unknown; devices?: unknown }
    | undefined
  if (typeof body?.version !== 'string' || typeof body.ready !== 'boolean') {
    return 'answers, but not as a factotum /health'
  }
  const state = body.ready ? describeDevices(body.devices) : 'STILL STARTING'
  return `answers /health: version ${body.version}, ${state}`
}

function describeDevices(devices: unknown): string {
  if (typeof devices !== 'number') return 'devices unknown (a factotum from before peers)'
  if (devices === 0) return 'no devices subscribed'
  return `${devices} device${devices === 1 ? '' : 's'} subscribed`
}

function describeUnreachable(origin: string, error: unknown): string {
  if (error instanceof Error && error.name === 'TimeoutError') {
    return `NOT ANSWERING within ${PEER_PROBE_TIMEOUT_MS}ms — asleep, off, or its daemon is down`
  }
  const code = error instanceof Error ? (error.cause as { code?: unknown } | undefined)?.code : undefined
  if (typeof code === 'string' && UNRESOLVED.has(code)) {
    return [
      `CANNOT RESOLVE ${new URL(origin).hostname} — so the daemon cannot reach it either.`,
      '              If Tailscale DNS is off on this machine, turn it on:',
      '              tailscale set --accept-dns=true',
    ].join('\n')
  }
  return `NOT ANSWERING${typeof code === 'string' ? ` (${code})` : ''}`
}
