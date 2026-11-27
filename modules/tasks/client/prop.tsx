/** One row of the task view's properties: the label on the left, the control on the right, the whole row its target. */

import type { ComponentChildren } from 'preact'

export function Prop({ label, children, late = false }: { readonly label: string; readonly children: ComponentChildren; readonly late?: boolean }) {
  return (
    <label class={late ? 't-prop t-prop-late' : 't-prop'}>
      <span class="t-prop-k">{label}</span>
      <span class="t-prop-v">{children}</span>
    </label>
  )
}
