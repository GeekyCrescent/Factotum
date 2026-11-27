/**
 * The fakes of `motion.test.ts` (requirements §0.13), out of it so the test stays under 400 lines:
 * `matchMedia`, `CSS.supports`, `getComputedStyle`, `document` and `requestAnimationFrame` on
 * `globalThis`, and an element whose `animate` is a spy. Only tests import this file.
 */

export type Keyframe = Record<string, unknown>
export interface Call {
  readonly keyframes: readonly Keyframe[]
  readonly options: { readonly duration?: number; readonly delay?: number; readonly easing?: string; readonly fill?: string }
}
export interface Rect {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

export const OUT = 'cubic-bezier(0.23, 1, 0.32, 1)'
export const SPRING = 'linear(0, 0.35 12%, 0.78 28%, 1.04 45%, 1.06 55%, 1.01 72%, 1)'
export const ARC = 'cubic-bezier(0.4, 0, 0.6, 1)'
export const REST = '0 1px 2px oklch(0.2 0.01 265 / 0.06)'
export const LIFT = '0 8px 24px oklch(0.2 0.01 265 / 0.14)'
export const TOKENS: Readonly<Record<string, string>> = {
  '--ease-out': ` ${OUT}`, '--ease-spring': SPRING, '--ease-arc': ARC, '--shadow': ` ${REST}`, '--shadow-lift': LIFT,
}

export const g = globalThis as Record<string, unknown>
export const FAKED = ['matchMedia', 'CSS', 'getComputedStyle', 'document', 'requestAnimationFrame'] as const
/** What `body.append` received in this case; emptied before each. */
export const appended: FakeElement[] = []
/** The frames asked for and not yet run, oldest first (`runFrame`). */
const frames: ((now: number) => void)[] = []

export class FakeElement {
  readonly calls: Call[] = []
  readonly classes = new Set<string>()
  readonly style: Record<string, string> = {}
  readonly classList = { add: (...names: string[]) => names.forEach((n) => this.classes.add(n)) }
  attributes = new Map<string, string>()
  children: FakeElement[] = []
  parent: FakeElement | undefined
  className = ''
  textContent = ''
  /** `hold`: its animations never finish on their own, and a `cancel` rejects them, as the WAAPI does. */
  hold = false
  canceled = 0
  readonly rect: Rect
  constructor(rect: Rect = { left: 0, top: 0, width: 300, height: 80 }) {
    this.rect = rect
  }
  animate(keyframes: Keyframe[], options: Call['options']) {
    this.calls.push({ keyframes, options })
    let reject: (cause: Error) => void = () => undefined
    const finished = this.hold ? new Promise<void>((_, no) => (reject = no)) : Promise.resolve()
    return {
      finished,
      cancel: () => {
        this.canceled++
        reject(new Error('AbortError'))
      },
    }
  }
  getBoundingClientRect(): Rect {
    return this.rect
  }
  /** Deep, as `cloneNode(true)`: the attributes and the children come along. */
  cloneNode(): FakeElement {
    const copy = new FakeElement(this.rect)
    copy.attributes = new Map(this.attributes)
    copy.append(...this.children.map((child) => child.cloneNode()))
    return copy
  }
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value)
  }
  removeAttribute(name: string): void {
    this.attributes.delete(name)
  }
  /** Every descendant: the selector is not parsed, so a test asserts on the attributes, not the query. */
  querySelectorAll(_selector: string): readonly FakeElement[] {
    return this.children.flatMap((child) => [child, ...child.querySelectorAll(_selector)])
  }
  get childNodes(): readonly FakeElement[] {
    return this.children
  }
  /** As the DOM: a node appended elsewhere leaves its old parent. */
  append(...els: FakeElement[]): void {
    for (const el of els) {
      if (el.parent !== undefined) el.parent.children = el.parent.children.filter((c) => c !== el)
      el.parent = this
      this.children.push(el)
    }
  }
}

export function fake(world: { readonly reduce: boolean; readonly linear: boolean }): void {
  g.matchMedia = (query: string) => ({ matches: world.reduce && query.includes('reduce') })
  g.CSS = { supports: (_property: string, value: string) => world.linear || !value.startsWith('linear(') }
  g.getComputedStyle = () => ({ getPropertyValue: (name: string) => TOKENS[name] ?? '' })
  g.document = {
    documentElement: {},
    body: { append: (el: FakeElement) => appended.push(el) },
    createElement: () => new FakeElement(),
  }
  frames.length = 0
  g.requestAnimationFrame = (run: (now: number) => void) => frames.push(run)
}

/** Runs the frames asked for so far at the time `now`; a frame they ask for waits for the next call. */
export function runFrame(now: number): void {
  for (const run of frames.splice(0)) run(now)
}

export function framesWaiting(): number {
  return frames.length
}

export function unfake(): void {
  for (const name of FAKED) delete g[name]
  appended.length = 0
}
