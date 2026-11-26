/**
 * The board's send with Triage behind it (out of `board.tsx`, which stays under 300 lines): a change,
 * then — while the desk shows the Triage column — Triage read again, so a card accepted from it leaves it.
 */

import { useCallback } from 'preact/hooks'
import type { BoardState, SendResult } from './use-board.ts'

export interface SendAll {
  readonly sendAll: <T>(path: string, body?: unknown) => Promise<SendResult<T>>
  readonly actAll: (path: string, body?: unknown) => Promise<boolean>
}

export function useSendAll(boardSend: BoardState['send'], triageReload: () => Promise<boolean>, triageOn: boolean): SendAll {
  const sendAll = useCallback(
    async <T,>(path: string, body?: unknown): Promise<SendResult<T>> => {
      const sent = await boardSend<T>(path, body)
      if (triageOn) await triageReload()
      return sent
    },
    [boardSend, triageReload, triageOn],
  )
  const actAll = useCallback(async (path: string, body?: unknown): Promise<boolean> => (await sendAll(path, body)).ok, [sendAll])
  return { sendAll, actAll }
}
