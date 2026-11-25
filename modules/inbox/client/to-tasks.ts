/**
 * The inbox screen's edge to the board (ADR-0021): a to-do becomes a card, and Undo removes it.
 *
 * THE BOARD LIVES ON ONE HOST. On the other, `tasks` is a relay that keeps no board and answers 501 to
 * every board route, so the screen first asks the serving host's `tasks` WHERE the board is, and then
 * writes there through the proxy (`peerModule(id, host)`).
 */

import type { Api, ViewProps } from './contract.ts'
import type { NewTaskBody } from './pile-model.ts'

type WhereView = { readonly mode: 'board' } | { readonly mode: 'relay'; readonly host: string }

export interface SentCard {
  readonly id: string
  /** The board's api, kept so Undo removes the card on the same host. */
  readonly board: Api
}

export class TasksUnavailable extends Error {}

async function boardApi(peerModule: ViewProps['peerModule']): Promise<Api> {
  const here = peerModule('tasks', undefined)
  if (here === undefined) throw new TasksUnavailable('Tasks is not running on this host')
  const where = await here.get<WhereView>('where')
  if (where.mode === 'board') return here
  const there = peerModule('tasks', where.host)
  if (there === undefined) throw new TasksUnavailable(`the board lives on ${where.host}, which this app cannot reach`)
  return there
}

export async function sendToTasks(peerModule: ViewProps['peerModule'], body: NewTaskBody): Promise<SentCard> {
  const board = await boardApi(peerModule)
  const card = await board.post<{ readonly id: string }>('tasks', body)
  return { id: card.id, board }
}

export async function removeCard(card: SentCard): Promise<void> {
  await card.board.post(`tasks/${encodeURIComponent(card.id)}/remove`)
}
