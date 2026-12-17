/**
 * The CLI that does the agent's work, as DATA (spec 2026-12-15-codex-como-motor, design D2).
 *
 * The data lives here and the code in `@factotum/sessions` (`drivers/`): a module depends on core
 * only, so it can carry a `DriverChoice` to its package's factory but never call `driverFor` itself.
 *
 * `models` and `efforts` translate the names the configs already use (`haiku`, `opus[1m]`, `high`…)
 * into the driver's own. They matter only with `name: 'codex'`; with `claude` they are ignored.
 */

import { z } from 'zod'

export const DRIVER_NAMES = ['claude', 'codex'] as const

export const driverNameSchema = z.enum(DRIVER_NAMES)

/** A name on either side of a map: non-empty, short, no whitespace. Checked further by the driver. */
const mappedName = z.string().regex(/^\S{1,64}$/)

export const driverChoiceSchema = z
  .object({
    name: driverNameSchema,
    models: z.record(mappedName, mappedName).optional(),
    efforts: z.record(mappedName, mappedName).optional(),
  })
  .strict()

export type DriverName = z.infer<typeof driverNameSchema>
export type DriverChoice = z.infer<typeof driverChoiceSchema>

/** What an absent `driver` means everywhere: today's behaviour. */
export const DEFAULT_DRIVER: DriverChoice = { name: 'claude' }
