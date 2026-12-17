/**
 * The Claude driver: today's behaviour behind the interface of design D1, and nothing more.
 */

import type { Driver } from '../types.ts'
import { CLAUDE_BIN } from './bin.ts'
import { claudeGateFiles } from './gate.ts'
import { claudeOneShot } from './oneshot.ts'
import { claudeSession, claudeTranslator } from './session.ts'

export const claudeDriver: Driver = Object.freeze({
  name: 'claude',
  bin: CLAUDE_BIN,
  asks: 'hold',
  session: claudeSession,
  translator: claudeTranslator,
  gateFiles: claudeGateFiles,
  oneShot: claudeOneShot,
  // Nothing to check: its gate is the `--settings` file, in argv.
  preflight: async () => ({ ok: true }) as const,
  // Its failures already say what they are (stateOf reads the stream's own verdict and stderr).
  describeExit: () => undefined,
})
