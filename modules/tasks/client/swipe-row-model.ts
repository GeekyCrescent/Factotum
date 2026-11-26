/**
 * Which way a phone row swipes (design D5, `swipe-row.tsx`; crit. 2.1, 2.4). Right completes, and only
 * a card still open can be completed: in Done and Canceled the row does not move at all. Left opens
 * the snooze from phase 4 on; until then it is off (2.4).
 */

import type { Direction } from '../../shared/swipe/swipe-model.ts'
import type { Status } from '../types.ts'
import { isOpen } from './status-model.ts'

const TO_DONE: ReadonlySet<Direction> = new Set(['right'])
const NOTHING: ReadonlySet<Direction> = new Set()

export function swipeOf(status: Status): ReadonlySet<Direction> {
  return isOpen(status) ? TO_DONE : NOTHING
}
