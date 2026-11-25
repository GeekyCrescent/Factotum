/**
 * The pile's state: the marks from the daemon, the owner's decisions on them, Undo, and the toast.
 *
 * OPTIMISTIC, AND HONEST ABOUT IT. A decision shows at once — the card's motion starts on the press,
 * not on the answer — and is written behind it. A write that fails puts the mail back and says so in
 * the toast; nothing pretends to have been saved.
 *
 * UNDO IS A STACK of what this screen did since it opened. It clears the marks it set, and a card sent
 * to Tasks is removed from the board again.
 */

import { useCallback, useEffect, useRef, useState } from 'preact/hooks'
import type { DigestEntry, Marks } from '../types.ts'
import type { Api, ViewProps } from './contract.ts'
import {
  draftOf,
  indexOf,
  laterDefault,
  markKey,
  taskFor,
  untilText,
  withMarks,
  withoutMarks,
  type BatchState,
  type Decision,
  type MarkIndex,
} from './pile-model.ts'
import { splitFrom } from './model.ts'
import { removeCard, sendToTasks, type SentCard } from './to-tasks.ts'

export interface Toast {
  readonly seq: number
  readonly text: string
  readonly canUndo: boolean
}

export type Undone = { readonly key: string; readonly kind: Decision; readonly seq: number }

type Step =
  | { readonly type: 'decide'; readonly key: string; readonly kind: Decision; readonly card?: SentCard }
  | { readonly type: 'batch'; readonly keys: readonly string[] }

export interface Pile {
  /** `undefined` until `GET marks` first answers. */
  readonly index: MarkIndex | undefined
  readonly loadError: string | undefined
  readonly toast: Toast | undefined
  /** The last card Undo brought back, so the pile can play its return. */
  readonly undone: Undone | undefined
  readonly canUndo: boolean
  readonly decide: (entry: DigestEntry, kind: Decision, until?: Date) => void
  readonly batch: (keys: readonly string[], state: BatchState, label: string) => Promise<boolean>
  readonly undo: () => void
  readonly saveDraft: (entry: DigestEntry, text: string) => void
  readonly say: (text: string) => void
  readonly hideToast: () => void
}

export function usePile(api: Api, peerModule: ViewProps['peerModule']): Pile {
  const [index, setIndex] = useState<MarkIndex | undefined>(undefined)
  const [loadError, setLoadError] = useState<string | undefined>(undefined)
  const [toast, setToast] = useState<Toast | undefined>(undefined)
  const [undone, setUndone] = useState<Undone | undefined>(undefined)
  // A ref, popped synchronously: two presses of Z before a render must not undo the same step twice.
  const steps = useRef<readonly Step[]>([])
  const [depth, setDepth] = useState(0)
  const seq = useRef(0)

  const push = useCallback((step: Step) => {
    steps.current = [...steps.current, step]
    setDepth(steps.current.length)
  }, [])

  useEffect(() => {
    let live = true
    api
      .get<Marks>('marks')
      .then((marks) => {
        if (live) setIndex(indexOf(marks))
      })
      .catch((cause: unknown) => {
        if (live) setLoadError(messageOf(cause))
      })
    return () => {
      live = false
    }
  }, [api])

  const show = useCallback((text: string, canUndo: boolean) => {
    seq.current += 1
    setToast({ seq: seq.current, text, canUndo })
  }, [])

  const decide = useCallback(
    (entry: DigestEntry, kind: Decision, until?: Date) => {
      const key = markKey(entry)
      const at = new Date().toISOString()
      const later = until ?? laterDefault(new Date()).until
      setIndex((was) =>
        was === undefined ? was : withMarks(was, [key], kind === 'later' ? { state: 'later', at, until: later.toISOString() } : { state: kind, at }),
      )
      const fail = (cause: unknown): void => {
        setIndex((was) => (was === undefined ? was : withoutMarks(was, [key])))
        show(`Not saved: ${messageOf(cause)}`, false)
      }
      const write = async (): Promise<void> => {
        if (kind === 'tasks') {
          const card = await sendToTasks(peerModule, taskFor(entry, index === undefined ? entry.draft : draftOf(entry, index)))
          try {
            await api.post<Marks>('marks', { keys: [key], state: 'tasks', taskId: card.id })
          } catch (cause) {
            // The mail goes back on the pile, so its card must not stay on the board: a retry would make two.
            await removeCard(card).catch(() => undefined)
            throw cause
          }
          push({ type: 'decide', key, kind, card })
          show('Sent to Tasks · Backlog', true)
          return
        }
        await api.post<Marks>('marks', kind === 'later' ? { keys: [key], state: 'later', until: later.toISOString() } : { keys: [key], state: kind })
        push({ type: 'decide', key, kind })
        show(kind === 'done' ? `Done · ${senderName(entry)}` : `Later · until ${untilText(later.toISOString())}`, true)
      }
      write().catch(fail)
    },
    [api, peerModule, index, push, show],
  )

  const batch = useCallback(
    async (keys: readonly string[], state: BatchState, label: string): Promise<boolean> => {
      try {
        await api.post<Marks>('marks', { keys, state })
      } catch (cause) {
        show(`Not saved: ${messageOf(cause)}`, false)
        return false
      }
      const at = new Date().toISOString()
      setIndex((was) => (was === undefined ? was : withMarks(was, keys, { state, at })))
      push({ type: 'batch', keys })
      show(label, true)
      return true
    },
    [api, push, show],
  )

  const undo = useCallback(() => {
    const last = steps.current.at(-1)
    if (last === undefined) return
    steps.current = steps.current.slice(0, -1)
    setDepth(steps.current.length)
    setToast(undefined)
    const keys = last.type === 'batch' ? last.keys : [last.key]
    setIndex((was) => (was === undefined ? was : withoutMarks(was, keys)))
    if (last.type === 'decide') {
      seq.current += 1
      setUndone({ key: last.key, kind: last.kind, seq: seq.current })
    }
    const write = async (): Promise<void> => {
      await api.post<Marks>('marks/clear', { keys })
      if (last.type === 'decide' && last.card !== undefined) {
        try {
          await removeCard(last.card)
        } catch {
          show('Back in the inbox; the card stays in Tasks', false)
        }
      }
    }
    write().catch((cause: unknown) => show(`Undo not saved: ${messageOf(cause)}`, false))
  }, [api, show])

  const saveDraft = useCallback(
    (entry: DigestEntry, text: string) => {
      const key = markKey(entry)
      // The model's draft unchanged is not an edit: it is forgotten, so a better one later shows.
      const body = { key, text: text === entry.draft ? '' : text }
      // Kept on screen at once: the textarea is the truth while the owner types.
      setIndex((was) => {
        if (was === undefined) return was
        const drafts = new Map(was.drafts)
        if (body.text === '') drafts.delete(key)
        else drafts.set(key, body.text)
        return { ...was, drafts }
      })
      api
        .post<Marks>('drafts', body)
        .catch((cause: unknown) => show(`Draft not saved: ${messageOf(cause)}`, false))
    },
    [api, show],
  )

  const say = useCallback((text: string) => show(text, false), [show])
  const hideToast = useCallback(() => setToast(undefined), [])

  return { index, loadError, toast, undone, canUndo: depth > 0, decide, batch, undo, saveDraft, say, hideToast }
}

function senderName(entry: DigestEntry): string {
  const { name, address } = splitFrom(entry.from)
  return name || address
}

export function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}
