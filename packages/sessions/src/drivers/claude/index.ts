/**
 * The Claude driver: today's behaviour behind the interface of design D1, and nothing more.
 */

import { ASK_ANSWER_MARGIN_SECONDS, HOOK_TIMEOUT_SECONDS } from '../../permissions/settings.ts'
import type { Driver } from '../types.ts'
import { CLAUDE_BIN } from './bin.ts'
import { claudeGateFiles } from './gate.ts'
import { claudeOneShot } from './oneshot.ts'
import { claudeSession, claudeTranslator } from './session.ts'

export const claudeDriver: Driver = Object.freeze({
  name: 'claude',
  bin: CLAUDE_BIN,
  asks: 'hold',
  // Today's numbers, unchanged: the hook's 3600 s and the 30 s margin (`permissions/settings.ts`).
  hookWindowSeconds: HOOK_TIMEOUT_SECONDS,
  askMarginSeconds: ASK_ANSWER_MARGIN_SECONDS,
  session: claudeSession,
  translator: claudeTranslator,
  gateFiles: claudeGateFiles,
  oneShot: claudeOneShot,
  // Nothing to check: its gate is the `--settings` file, in argv.
  preflight: async () => ({ ok: true }) as const,
  // Its failures already say what they are (stateOf reads the stream's own verdict and stderr).
  describeExit: () => undefined,
})
