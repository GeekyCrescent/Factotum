/**
 * `driverFor`: the ONLY switch on the driver's name (design D1). Everything else asks the driver.
 */

import type { DriverChoice } from '@factotum/core'
import { claudeDriver } from './claude/index.ts'
import { codexDriver } from './codex/index.ts'
import type { Driver } from './types.ts'

export function driverFor(choice: DriverChoice): Driver {
  switch (choice.name) {
    case 'claude':
      return claudeDriver
    case 'codex':
      return codexDriver
  }
}
