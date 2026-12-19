/**
 * The ONE runner of a call with no conversation (design D6): the titler, the inbox, tasks and jobs.
 *
 * It was four copies of the same subprocess handling, and each copy carried the same lessons:
 * - ITS OWN PROCESS GROUP, and killing is always the group (`killQuietly`, `killGroup`).
 * - A TIMEOUT ON THE KERNEL'S CLOCK (`timers`), never the global one, so a test can drive it.
 * - ONE DECISION PER PROCESS: a binary that is not there emits `error` AND `close`.
 * - THE LISTENER ON `child.stdin` BEFORE THE FIRST BYTE: a CLI that exits without reading would
 *   otherwise end the daemon with an EPIPE.
 * - stdout decoded by the stream, not per chunk, so a character split across chunks survives.
 * - stderr always read: a full pipe would block the child.
 *
 * What differed between the copies is an option here, so each caller keeps exactly its semantics:
 * the stdout cap, how much stderr and which end of it, whether SIGKILL follows a grace (not the
 * titler's), and whether the run settles without `close` after that (jobs: a descendant that left
 * the group can hold stdout open for ever).
 *
 * IT DOES NOT READ THE ANSWER. It returns the raw outcome; each caller still decides what it means,
 * with its own reasons, which is what keeps every caller's behaviour as it was.
 *
 * NOTHING THROWS OUT OF `runOneShot`. `startOneShot` throws when `spawn` does, synchronously, for the
 * one caller that must know at once (the titler logs it inside its own `start`).
 */

import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Timers } from '@factotum/core'
import { killGroup, killQuietly } from '../run.ts'
import type { OneShotFile, OneShotSpec } from './types.ts'

export type StderrKeep = { readonly keep: 'head' | 'tail'; readonly max: number } | 'drop'

export interface OneShotRunOptions {
  readonly bin: string
  /** `<stateDir>/run` or `<stateDir>/titler`: empty, and nobody's project. */
  readonly cwd: string
  readonly timers: Timers
  readonly timeoutMs: number
  /** Past this, chunks are dropped and `truncated` is set. */
  readonly stdoutMax: number
  readonly stderr: StderrKeep
  /** After SIGTERM, how long the group gets before SIGKILL. Absent: SIGTERM only (the titler). */
  readonly killGraceMs?: number
  /** After SIGKILL, how long `close` gets before the run settles without it. Absent: wait for `close`. */
  readonly settleGraceMs?: number
  /** A SIGKILL that failed for a reason other than ESRCH (the group may be alive): the code. */
  readonly onKillError?: (code: string) => void
}

export interface RawOutcome {
  /** False when nothing was spawned: the signal was already aborted, or setting up or `spawn` failed. */
  readonly started: boolean
  readonly code: number | null
  readonly stdout: string
  readonly truncated: boolean
  readonly stderr: string
  readonly spawnError: Error | undefined
  readonly stdinError: Error | undefined
  readonly timedOut: boolean
  /** The caller stopped it (`kill()` or its signal). */
  readonly aborted: boolean
}

export interface OneShotRun {
  readonly pid: number | undefined
  readonly done: Promise<RawOutcome>
  /** The caller's stop: kills the group (with the grace, when there is one) and marks `aborted`. */
  readonly kill: () => void
}

const NOT_STARTED: RawOutcome = {
  started: false,
  code: null,
  stdout: '',
  truncated: false,
  stderr: '',
  spawnError: undefined,
  stdinError: undefined,
  timedOut: false,
  aborted: false,
}

/** A name the runner may write into its folder: no separator, not `.` or `..`, not empty. */
const PLAIN_NAME = /^(?!\.{1,2}$)[^/\\\u0000]{1,128}$/

function errorOf(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error))
}

function codeOf(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' ? code : errorOf(error).message
}

/**
 * Spawns in `opts.cwd`, which must already hold whatever the call needs: a spec with `files` is
 * `runOneShot`'s. THROWS when `spawn` throws (a NUL in an argument does).
 */
export function startOneShot(spec: OneShotSpec, opts: OneShotRunOptions): OneShotRun {
  if (spec.files.length > 0) throw new Error('a one-shot call with files goes through runOneShot, which makes their folder')
  const child = spawn(opts.bin, [...spec.args(opts.cwd)], {
    cwd: opts.cwd,
    stdio: [spec.stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    // The spec's variables on top of the daemon's; none (Claude), the daemon's as they are.
    ...(spec.env === undefined ? {} : { env: { ...process.env, ...spec.env } }),
    // Its own group, so the timeout and a stop kill the whole of it.
    detached: true,
  })
  return { pid: child.pid, ...watch(child, spec.stdin, opts) }
}

function watch(child: ChildProcess, stdin: string | undefined, opts: OneShotRunOptions): Omit<OneShotRun, 'pid'> {
  let resolveDone: (outcome: RawOutcome) => void = () => {}
  const done = new Promise<RawOutcome>((resolve) => {
    resolveDone = resolve
  })

  let stdout = ''
  let truncated = false
  let stderr = ''
  let spawnError: Error | undefined
  let stdinError: Error | undefined
  let timedOut = false
  let aborted = false
  let settled = false

  let grace: Disposable | undefined
  let last: Disposable | undefined
  const killNow = (): void => {
    killQuietly(child.pid)
    if (opts.killGraceMs === undefined) return
    grace ??= opts.timers.setTimeout(() => {
      try {
        if (child.pid !== undefined) killGroup(child.pid, 'SIGKILL')
      } catch (error) {
        // ESRCH: already gone, what was wanted. Anything else (EPERM) may have left the group alive.
        const code = codeOf(error)
        if (code !== 'ESRCH') opts.onKillError?.(code)
      }
      if (opts.settleGraceMs === undefined) return
      // `close` waits for every holder of stdout; one outside the group may never let go.
      last = opts.timers.setTimeout(() => {
        child.stdout?.destroy()
        child.stderr?.destroy()
        settle(null)
      }, opts.settleGraceMs)
    }, opts.killGraceMs)
  }
  const timer = opts.timers.setTimeout(() => {
    timedOut = true
    killNow()
  }, opts.timeoutMs)

  // ONE DECISION PER PROCESS: a binary that is not there emits `error` AND `close`.
  const settle = (code: number | null): void => {
    if (settled) return
    settled = true
    timer[Symbol.dispose]()
    grace?.[Symbol.dispose]()
    last?.[Symbol.dispose]()
    resolveDone({ started: true, code, stdout, truncated, stderr, spawnError, stdinError, timedOut, aborted })
  }

  // Decoded by the stream, not per chunk: a character split across two chunks would become U+FFFD.
  child.stdout?.setEncoding('utf8')
  child.stdout?.on('data', (chunk: string) => {
    if (stdout.length < opts.stdoutMax) stdout += chunk
    else truncated = true
  })
  // Read always: a full stderr pipe would block the child.
  const keep = opts.stderr
  if (keep === 'drop') {
    child.stderr?.resume()
  } else {
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      if (keep.keep === 'tail') stderr = `${stderr}${chunk}`.slice(-keep.max)
      else if (stderr.length < keep.max) stderr += chunk
    })
  }
  // Registered before any event can fire: an `error` with no listener on a ChildProcess ends the process.
  child.on('error', (error: Error) => {
    spawnError = error
    if (child.pid === undefined) settle(null)
  })
  child.on('close', (code: number | null) => settle(code))

  // BEFORE THE FIRST BYTE: an EPIPE here must be a failed call, not a dead daemon.
  child.stdin?.on('error', (error: Error) => {
    stdinError = error
  })
  if (stdin !== undefined) child.stdin?.end(stdin)

  return {
    done,
    kill: () => {
      // After the decision there is nothing to stop, and the pid may already be someone else's group.
      if (settled) return
      aborted = true
      // With no grace (the titler), a stop is final: its timeout has nothing left to do, as before.
      if (opts.killGraceMs === undefined) timer[Symbol.dispose]()
      killNow()
    },
  }
}

/** A function, not an inline read: TypeScript would keep the first check's narrowing across the await. */
const isAborted = (signal: AbortSignal | undefined): boolean => signal?.aborted === true

async function writeFiles(dir: string, files: readonly OneShotFile[]): Promise<void> {
  for (const file of files) await writeFile(join(dir, file.name), file.content, 'utf8')
}

/**
 * The whole call: the temporary folder when the spec has files (under `opts.cwd`, removed whatever
 * happens), the spawn, the signal, the outcome. Never throws, never rejects.
 */
export async function runOneShot(spec: OneShotSpec, opts: OneShotRunOptions & { readonly signal?: AbortSignal }): Promise<RawOutcome> {
  if (isAborted(opts.signal)) return { ...NOT_STARTED, aborted: true }
  const badName = spec.files.find((file) => !PLAIN_NAME.test(file.name))
  if (badName !== undefined) return { ...NOT_STARTED, spawnError: new Error(`"${badName.name}" is not a plain file name`) }

  let folder: string | undefined
  try {
    if (spec.files.length > 0) {
      folder = await mkdtemp(join(opts.cwd, 'oneshot-'))
      await writeFiles(folder, spec.files)
      // Checked again: the signal may have fired while the files were being written.
      if (isAborted(opts.signal)) return { ...NOT_STARTED, aborted: true }
    }
    let run: OneShotRun
    try {
      run = startOneShot({ ...spec, files: [] }, { ...opts, cwd: folder ?? opts.cwd })
    } catch (error) {
      return { ...NOT_STARTED, spawnError: errorOf(error) }
    }
    const onAbort = (): void => run.kill()
    opts.signal?.addEventListener('abort', onAbort, { once: true })
    try {
      return await run.done
    } finally {
      opts.signal?.removeEventListener('abort', onAbort)
    }
  } catch (error) {
    // Making the folder or writing a file failed: nothing was spawned.
    return { ...NOT_STARTED, spawnError: errorOf(error) }
  } finally {
    // A folder that could not be removed is left under the module's own `run/`, empty of anything but
    // this call's instructions: not worth failing an answer that already arrived.
    if (folder !== undefined) await rm(folder, { recursive: true, force: true }).catch(() => undefined)
  }
}
