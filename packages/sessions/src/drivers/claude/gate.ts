/**
 * Claude's gate file: the `--settings` of today (`permissions/settings.ts`), unchanged, behind the
 * driver interface.
 */

import { hookSettings, serializeSettings } from '../../permissions/settings.ts'
import type { GateFiles, GateFilesInput } from '../types.ts'

export function claudeGateFiles(input: GateFilesInput): GateFiles {
  return { settings: serializeSettings(hookSettings(input.hookUrl)) }
}
