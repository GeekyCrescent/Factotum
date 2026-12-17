/**
 * A Claude turn, behind the driver interface: `buildArgs` and `StreamTranslator`, UNCHANGED (design D1).
 * No extra environment and no stdin, so `runAgent` spawns exactly what it spawned before.
 */

import { StreamTranslator } from '../../parse.ts'
import { buildArgs } from '../../run.ts'
import type { SessionArgsInput, SessionLaunch, Translator } from '../types.ts'

const NO_ENV: Readonly<Record<string, string>> = Object.freeze({})

export function claudeSession(input: SessionArgsInput): SessionLaunch {
  return { args: buildArgs(input), env: NO_ENV }
}

export function claudeTranslator(): Translator {
  const translator = new StreamTranslator()
  return {
    push: (line) => translator.translate(line),
    threadId: () => undefined,
  }
}
