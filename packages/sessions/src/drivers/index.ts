/**
 * `driverFor`: the ONLY switch on the driver's name (design D1). Everything else asks the driver.
 */

import type { DriverChoice } from '@factotum/core'
import { claudeDriver } from './claude/index.ts'
import type { Driver } from './types.ts'

export function driverFor(choice: DriverChoice): Driver {
  switch (choice.name) {
    case 'claude':
      return claudeDriver
    case 'codex':
      // Block D of the spec. Until then no config can carry it (`driver` reaches the root in block C),
      // so this is a programming error, not a config one.
      throw new Error('the codex driver is not built yet')
  }
}
